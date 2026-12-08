import { isApiMode } from '../config/dataSource';
import { normalizeResultConfig } from '../data/resultRules';
import {
  AAMS_STORAGE_KEYS,
  getCollection,
  getStorageItem,
  initializeSeedData,
  removeStorageItem,
  setCollection,
  setStorageItem,
  simulatedDelay,
} from '../data/store';
import type {
  AdmitCard,
  Applicant,
  Application,
  ExamMarks,
  MeritList,
  Program,
  Result,
  User,
} from '../data/types';
import { ApiError, apiRequest } from '../lib/apiClient';
import { assertAdminAccess } from './ownership';

export type MarksEntryStatus = 'ENTERED' | 'ABSENT' | 'MISSING';

export interface MarksEntryRow {
  applicationId: string;
  applicantId: string;
  applicationNo: string;
  rollNumber: string;
  applicantName: string;
  applicationStatus: Application['status'];
  sectionScores: Record<string, number>;
  totalMarks: number;
  isAbsent: boolean;
  entryStatus: MarksEntryStatus;
  updatedAt?: string;
}

export interface MarksEntrySummary {
  programId: string;
  eligible: number;
  entered: number;
  absent: number;
  missing: number;
  isPublished: boolean;
}

export interface MarksEntryFilters {
  search?: string;
  status?: 'ALL' | MarksEntryStatus;
}

export interface BulkMarksImportRow {
  rowNumber?: number;
  rollNumber: string;
  isAbsent?: boolean;
  sectionMarks: Record<string, unknown>;
}

export interface MarksImportError {
  rowNumber: number;
  rollNumber: string;
  message: string;
}

export interface BulkMarksImportResult {
  success: boolean;
  importedCount: number;
  errors: MarksImportError[];
}

function roundTwoDecimals(value: number): number {
  return Math.round(value * 100) / 100;
}

function isMarksEligibleStatus(status: Application['status']): boolean {
  return status === 'SEAT_ASSIGNED' || status === 'RESULT_PUBLISHED';
}

function commitMarksAtomically(
  writes: Array<{ key: string; value: unknown[] }>
): void {
  const snapshots = writes.map(({ key }) => ({
    key,
    prevRaw: getStorageItem(key),
  }));
  try {
    writes.forEach(({ key, value }) => setCollection(key, value));
  } catch (err) {
    snapshots.forEach(({ key, prevRaw }) => {
      if (prevRaw !== null) setStorageItem(key, prevRaw);
      else removeStorageItem(key);
    });
    throw err;
  }
}

function validateAndParseSectionScores(
  rawScores: Record<string, unknown>,
  program: Program
): { valid: boolean; scores: Record<string, number>; total: number; error?: string } {
  const config = normalizeResultConfig(program.resultConfig);
  const scores: Record<string, number> = {};
  let total = 0;

  for (const sec of config.marksDistribution.sections) {
    const rawVal = rawScores[sec.name];
    if (rawVal === undefined || rawVal === null || String(rawVal).trim() === '') {
      return {
        valid: false,
        scores: {},
        total: 0,
        error: `Missing numeric score for "${sec.name}".`,
      };
    }
    const num = typeof rawVal === 'number' ? rawVal : Number(String(rawVal).trim());
    if (!Number.isFinite(num)) {
      return {
        valid: false,
        scores: {},
        total: 0,
        error: `Non-numeric score for "${sec.name}".`,
      };
    }
    if (num < 0) {
      return {
        valid: false,
        scores: {},
        total: 0,
        error: `Negative score (${num}) is not allowed for "${sec.name}".`,
      };
    }
    if (num > sec.maxMarks) {
      return {
        valid: false,
        scores: {},
        total: 0,
        error: `Score ${num} for "${sec.name}" exceeds section maximum ${sec.maxMarks}.`,
      };
    }
    const rounded = roundTwoDecimals(num);
    scores[sec.name] = rounded;
    total += rounded;
  }

  return {
    valid: true,
    scores,
    total: roundTwoDecimals(total),
  };
}

export const marksService = {
  async listEntryRows(
    programId: string,
    filters: MarksEntryFilters = {}
  ): Promise<MarksEntryRow[]> {
    if (isApiMode()) {
      const allRows: MarksEntryRow[] = [];
      let page = 1;
      let total = 0;

      do {
        const params = new URLSearchParams();
        if (filters.search) params.set('search', filters.search);
        if (filters.status && filters.status !== 'ALL') params.set('status', filters.status);
        params.set('page', String(page));
        params.set('limit', '100');

        const res = await apiRequest<{
          rows: MarksEntryRow[];
          total: number;
          page: number;
          limit: number;
        }>(`/api/admin/programs/${encodeURIComponent(programId)}/marks?${params.toString()}`);

        allRows.push(...res.rows);
        total = res.total;
        page += 1;
        if (res.rows.length === 0) break;
      } while (allRows.length < total);

      return allRows;
    }

    initializeSeedData();
    await simulatedDelay(70);
    assertAdminAccess();

    const programs = getCollection<Program>(AAMS_STORAGE_KEYS.PROGRAMS);
    const program = programs.find((p) => p.id === programId);
    if (!program) {
      throw new Error('Selected admission unit was not found.');
    }

    const applications = getCollection<Application>(AAMS_STORAGE_KEYS.APPLICATIONS).filter(
      (a) => a.programId === programId && isMarksEligibleStatus(a.status)
    );
    const admitCards = getCollection<AdmitCard>(AAMS_STORAGE_KEYS.ADMIT_CARDS);
    const applicants = getCollection<Applicant>(AAMS_STORAGE_KEYS.APPLICANTS);
    const users = getCollection<User>(AAMS_STORAGE_KEYS.USERS);
    const marks = getCollection<ExamMarks>(AAMS_STORAGE_KEYS.EXAM_MARKS).filter(
      (m) => m.programId === programId
    );

    const cardByAppId = new Map(admitCards.map((c) => [c.applicationId, c]));
    const applicantById = new Map(applicants.map((a) => [a.id, a]));
    const userById = new Map(users.map((u) => [u.id, u]));
    const marksByAppId = new Map(marks.map((m) => [m.applicationId, m]));

    const search = (filters.search ?? '').trim().toLowerCase();
    const statusFilter = filters.status ?? 'ALL';

    const rows: MarksEntryRow[] = [];
    for (const app of applications) {
      const card = cardByAppId.get(app.id);
      if (!card) continue;
      const applicant = applicantById.get(app.applicantId);
      const user = applicant ? userById.get(applicant.userId) : undefined;
      const mark = marksByAppId.get(app.id);

      const entryStatus: MarksEntryStatus = !mark
        ? 'MISSING'
        : mark.isAbsent
          ? 'ABSENT'
          : 'ENTERED';

      if (statusFilter !== 'ALL' && entryStatus !== statusFilter) continue;

      const row: MarksEntryRow = {
        applicationId: app.id,
        applicantId: app.applicantId,
        applicationNo: app.applicationNo,
        rollNumber: card.rollNumber,
        applicantName: user?.fullName ?? 'Applicant',
        applicationStatus: app.status,
        sectionScores: mark?.sectionScores ?? {},
        totalMarks: mark?.totalMarks ?? 0,
        isAbsent: Boolean(mark?.isAbsent),
        entryStatus,
        updatedAt: mark?.updatedAt,
      };

      if (search) {
        const hit =
          row.rollNumber.toLowerCase().includes(search) ||
          row.applicantName.toLowerCase().includes(search) ||
          row.applicationNo.toLowerCase().includes(search);
        if (!hit) continue;
      }

      rows.push(row);
    }

    return rows.sort((a, b) =>
      a.rollNumber.localeCompare(b.rollNumber, undefined, { numeric: true })
    );
  },

  async getEntrySummary(programId: string): Promise<MarksEntrySummary> {
    if (isApiMode()) {
      return apiRequest<MarksEntrySummary>(
        `/api/admin/programs/${encodeURIComponent(programId)}/marks/summary`
      );
    }

    initializeSeedData();
    await simulatedDelay(50);
    assertAdminAccess();

    const applications = getCollection<Application>(AAMS_STORAGE_KEYS.APPLICATIONS).filter(
      (a) => a.programId === programId && isMarksEligibleStatus(a.status)
    );
    const admitCards = getCollection<AdmitCard>(AAMS_STORAGE_KEYS.ADMIT_CARDS);
    const cardAppIds = new Set(admitCards.map((c) => c.applicationId));
    const eligibleApps = applications.filter((a) => cardAppIds.has(a.id));

    const marks = getCollection<ExamMarks>(AAMS_STORAGE_KEYS.EXAM_MARKS).filter(
      (m) => m.programId === programId
    );
    const markByAppId = new Map(marks.map((m) => [m.applicationId, m]));

    let entered = 0;
    let absent = 0;
    let missing = 0;
    for (const app of eligibleApps) {
      const m = markByAppId.get(app.id);
      if (!m) missing += 1;
      else if (m.isAbsent) absent += 1;
      else entered += 1;
    }

    const results = getCollection<Result>(AAMS_STORAGE_KEYS.RESULTS).filter(
      (r) => r.programId === programId
    );
    const isPublished = results.some((r) => r.isPublished);

    return {
      programId,
      eligible: eligibleApps.length,
      entered,
      absent,
      missing,
      isPublished,
    };
  },

  async saveMarks(
    programId: string,
    rollNumber: string,
    sectionMarks: Record<string, unknown>,
    adminUserId: string
  ): Promise<ExamMarks> {
    if (isApiMode()) {
      const res = await apiRequest<{ marks: ExamMarks }>(
        `/api/admin/programs/${encodeURIComponent(programId)}/marks/${encodeURIComponent(rollNumber.trim())}`,
        {
          method: 'PUT',
          body: JSON.stringify({ sectionMarks }),
        }
      );
      return res.marks;
    }

    initializeSeedData();
    await simulatedDelay(80);
    assertAdminAccess();

    const users = getCollection<User>(AAMS_STORAGE_KEYS.USERS);
    const adminUser = users.find((u) => u.id === adminUserId && u.role === 'ADMIN');
    if (!adminUser) {
      throw new Error('Valid Admin user account is required to save marks.');
    }

    const programs = getCollection<Program>(AAMS_STORAGE_KEYS.PROGRAMS);
    const program = programs.find((p) => p.id === programId);
    if (!program) {
      throw new Error('Selected admission unit was not found.');
    }

    const results = getCollection<Result>(AAMS_STORAGE_KEYS.RESULTS).filter(
      (r) => r.programId === programId
    );
    if (results.some((r) => r.isPublished)) {
      throw new Error(
        'Results are already published for this unit. Use Correct Marks on the Results page to modify published marks.'
      );
    }

    const normalizedRoll = rollNumber.trim().toUpperCase();
    const admitCards = getCollection<AdmitCard>(AAMS_STORAGE_KEYS.ADMIT_CARDS);
    const applications = getCollection<Application>(AAMS_STORAGE_KEYS.APPLICATIONS);
    const appById = new Map(applications.map((a) => [a.id, a]));

    const matchingCard = admitCards.find(
      (c) => c.rollNumber.trim().toUpperCase() === normalizedRoll
    );
    if (!matchingCard) {
      throw new Error(`Unknown roll number "${rollNumber}".`);
    }

    const app = appById.get(matchingCard.applicationId);
    if (!app || app.programId !== programId) {
      throw new Error(`Roll "${rollNumber}" belongs to another unit and cannot be entered here.`);
    }
    if (app.status !== 'SEAT_ASSIGNED') {
      throw new Error(
        `Roll "${rollNumber}" is not eligible for marks entry yet (application status must be Seat Assigned).`
      );
    }

    const parsed = validateAndParseSectionScores(sectionMarks, program);
    if (!parsed.valid) {
      throw new Error(parsed.error ?? 'Invalid section marks.');
    }

    const existingMarks = getCollection<ExamMarks>(AAMS_STORAGE_KEYS.EXAM_MARKS);
    const existingEntry = existingMarks.find((m) => m.applicationId === app.id);
    const now = new Date().toISOString();

    const saved: ExamMarks = {
      id:
        existingEntry?.id ??
        `marks_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      applicationId: app.id,
      applicantId: app.applicantId,
      programId,
      rollNumber: matchingCard.rollNumber,
      sectionScores: parsed.scores,
      totalMarks: parsed.total,
      isAbsent: false,
      enteredByAdminId: adminUser.id,
      updatedAt: now,
      ...(app.isDemo ? { isDemo: true } : {}),
    };

    const nextMarks = existingEntry
      ? existingMarks.map((m) => (m.id === existingEntry.id ? saved : m))
      : [...existingMarks, saved];

    const meritLists = getCollection<MeritList>(AAMS_STORAGE_KEYS.MERIT_LISTS);
    const nextMeritLists = meritLists.map((ml) =>
      ml.programId === programId ? { ...ml, marksUpdatedAt: now } : ml
    );

    commitMarksAtomically([
      { key: AAMS_STORAGE_KEYS.EXAM_MARKS, value: nextMarks },
      { key: AAMS_STORAGE_KEYS.MERIT_LISTS, value: nextMeritLists },
    ]);
    return saved;
  },

  async markAbsent(
    programId: string,
    rollNumber: string,
    adminUserId: string
  ): Promise<ExamMarks> {
    if (isApiMode()) {
      const res = await apiRequest<{ marks: ExamMarks }>(
        `/api/admin/programs/${encodeURIComponent(programId)}/marks/${encodeURIComponent(rollNumber.trim())}/absent`,
        {
          method: 'POST',
          body: JSON.stringify({}),
        }
      );
      return res.marks;
    }

    initializeSeedData();
    await simulatedDelay(80);
    assertAdminAccess();

    const users = getCollection<User>(AAMS_STORAGE_KEYS.USERS);
    const adminUser = users.find((u) => u.id === adminUserId && u.role === 'ADMIN');
    if (!adminUser) {
      throw new Error('Valid Admin user account is required to mark applicant absent.');
    }

    const results = getCollection<Result>(AAMS_STORAGE_KEYS.RESULTS).filter(
      (r) => r.programId === programId
    );
    if (results.some((r) => r.isPublished)) {
      throw new Error(
        'Results are already published for this unit. Unpublish results before marking absent.'
      );
    }

    const normalizedRoll = rollNumber.trim().toUpperCase();
    const admitCards = getCollection<AdmitCard>(AAMS_STORAGE_KEYS.ADMIT_CARDS);
    const applications = getCollection<Application>(AAMS_STORAGE_KEYS.APPLICATIONS);
    const appById = new Map(applications.map((a) => [a.id, a]));

    const matchingCard = admitCards.find(
      (c) => c.rollNumber.trim().toUpperCase() === normalizedRoll
    );
    if (!matchingCard) {
      throw new Error(`Unknown roll number "${rollNumber}".`);
    }

    const app = appById.get(matchingCard.applicationId);
    if (!app || app.programId !== programId) {
      throw new Error(`Roll "${rollNumber}" belongs to another unit.`);
    }
    if (app.status !== 'SEAT_ASSIGNED') {
      throw new Error(`Roll "${rollNumber}" is not in Seat Assigned status.`);
    }

    const existingMarks = getCollection<ExamMarks>(AAMS_STORAGE_KEYS.EXAM_MARKS);
    const existingEntry = existingMarks.find((m) => m.applicationId === app.id);
    const now = new Date().toISOString();

    const saved: ExamMarks = {
      id:
        existingEntry?.id ??
        `marks_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      applicationId: app.id,
      applicantId: app.applicantId,
      programId,
      rollNumber: matchingCard.rollNumber,
      sectionScores: {},
      totalMarks: 0,
      isAbsent: true,
      enteredByAdminId: adminUser.id,
      updatedAt: now,
      ...(app.isDemo ? { isDemo: true } : {}),
    };

    const nextMarks = existingEntry
      ? existingMarks.map((m) => (m.id === existingEntry.id ? saved : m))
      : [...existingMarks, saved];

    const meritLists = getCollection<MeritList>(AAMS_STORAGE_KEYS.MERIT_LISTS);
    const nextMeritLists = meritLists.map((ml) =>
      ml.programId === programId ? { ...ml, marksUpdatedAt: now } : ml
    );

    commitMarksAtomically([
      { key: AAMS_STORAGE_KEYS.EXAM_MARKS, value: nextMarks },
      { key: AAMS_STORAGE_KEYS.MERIT_LISTS, value: nextMeritLists },
    ]);
    return saved;
  },

  async importMarks(
    programId: string,
    rows: BulkMarksImportRow[],
    adminUserId: string
  ): Promise<BulkMarksImportResult> {
    if (isApiMode()) {
      try {
        return await apiRequest<BulkMarksImportResult>(
          `/api/admin/programs/${encodeURIComponent(programId)}/marks/import`,
          {
            method: 'POST',
            body: JSON.stringify({ rows }),
          }
        );
      } catch (err) {
        if (
          err instanceof ApiError &&
          err.status === 400 &&
          Array.isArray(err.details?.errors)
        ) {
          return {
            success: false,
            importedCount: 0,
            errors: err.details.errors as MarksImportError[],
          };
        }
        throw err;
      }
    }

    initializeSeedData();
    await simulatedDelay(120);
    assertAdminAccess();

    const users = getCollection<User>(AAMS_STORAGE_KEYS.USERS);
    const adminUser = users.find((u) => u.id === adminUserId && u.role === 'ADMIN');
    if (!adminUser) {
      throw new Error('Valid Admin user account is required to import marks.');
    }

    const programs = getCollection<Program>(AAMS_STORAGE_KEYS.PROGRAMS);
    const program = programs.find((p) => p.id === programId);
    if (!program) {
      throw new Error('Selected admission unit was not found.');
    }

    const results = getCollection<Result>(AAMS_STORAGE_KEYS.RESULTS).filter(
      (r) => r.programId === programId
    );
    if (results.some((r) => r.isPublished)) {
      throw new Error(
        'Results are already published for this unit. Use Correct Marks on the Results page.'
      );
    }

    if (rows.length === 0) {
      return {
        success: false,
        importedCount: 0,
        errors: [{ rowNumber: 0, rollNumber: '—', message: 'No rows provided for import.' }],
      };
    }

    const admitCards = getCollection<AdmitCard>(AAMS_STORAGE_KEYS.ADMIT_CARDS);
    const applications = getCollection<Application>(AAMS_STORAGE_KEYS.APPLICATIONS);
    const appById = new Map(applications.map((a) => [a.id, a]));
    const cardByRoll = new Map(
      admitCards.map((c) => [c.rollNumber.trim().toUpperCase(), c])
    );

    const seenRolls = new Map<string, number>();
    const errors: MarksImportError[] = [];
    const prepared: Array<{
      app: Application;
      card: AdmitCard;
      isAbsent: boolean;
      scores: Record<string, number>;
      total: number;
    }> = [];

    rows.forEach((row, idx) => {
      const rowNum = row.rowNumber ?? idx + 1;
      const rawRoll = (row.rollNumber ?? '').trim();
      const normRoll = rawRoll.toUpperCase();

      if (!normRoll) {
        errors.push({
          rowNumber: rowNum,
          rollNumber: rawRoll || '—',
          message: 'Roll number is required.',
        });
        return;
      }

      if (seenRolls.has(normRoll)) {
        errors.push({
          rowNumber: rowNum,
          rollNumber: rawRoll,
          message: `Duplicate roll number "${rawRoll}" (first seen at row ${seenRolls.get(normRoll)}).`,
        });
        return;
      }
      seenRolls.set(normRoll, rowNum);

      const card = cardByRoll.get(normRoll);
      if (!card) {
        errors.push({
          rowNumber: rowNum,
          rollNumber: rawRoll,
          message: `Unknown roll number "${rawRoll}".`,
        });
        return;
      }

      const app = appById.get(card.applicationId);
      if (!app || app.programId !== programId) {
        errors.push({
          rowNumber: rowNum,
          rollNumber: rawRoll,
          message: `Roll "${rawRoll}" belongs to another unit.`,
        });
        return;
      }

      if (app.status !== 'SEAT_ASSIGNED') {
        errors.push({
          rowNumber: rowNum,
          rollNumber: rawRoll,
          message: `Application for "${rawRoll}" is not in Seat Assigned status.`,
        });
        return;
      }

      if (row.isAbsent) {
        prepared.push({
          app,
          card,
          isAbsent: true,
          scores: {},
          total: 0,
        });
        return;
      }

      const parsed = validateAndParseSectionScores(row.sectionMarks ?? {}, program);
      if (!parsed.valid) {
        errors.push({
          rowNumber: rowNum,
          rollNumber: rawRoll,
          message: parsed.error ?? 'Invalid marks.',
        });
        return;
      }

      prepared.push({
        app,
        card,
        isAbsent: false,
        scores: parsed.scores,
        total: parsed.total,
      });
    });

    // All-valid-or-nothing
    if (errors.length > 0) {
      return {
        success: false,
        importedCount: 0,
        errors,
      };
    }

    const existingMarks = getCollection<ExamMarks>(AAMS_STORAGE_KEYS.EXAM_MARKS);
    const byAppId = new Map(existingMarks.map((m) => [m.applicationId, m]));
    const now = new Date().toISOString();

    prepared.forEach((item, idx) => {
      const prev = byAppId.get(item.app.id);
      byAppId.set(item.app.id, {
        id: prev?.id ?? `marks_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 6)}`,
        applicationId: item.app.id,
        applicantId: item.app.applicantId,
        programId,
        rollNumber: item.card.rollNumber,
        sectionScores: item.scores,
        totalMarks: item.total,
        isAbsent: item.isAbsent,
        enteredByAdminId: adminUser.id,
        updatedAt: now,
        ...(item.app.isDemo ? { isDemo: true } : {}),
      });
    });

    const meritLists = getCollection<MeritList>(AAMS_STORAGE_KEYS.MERIT_LISTS);
    const nextMeritLists = meritLists.map((ml) =>
      ml.programId === programId ? { ...ml, marksUpdatedAt: now } : ml
    );

    commitMarksAtomically([
      { key: AAMS_STORAGE_KEYS.EXAM_MARKS, value: Array.from(byAppId.values()) },
      { key: AAMS_STORAGE_KEYS.MERIT_LISTS, value: nextMeritLists },
    ]);

    return {
      success: true,
      importedCount: prepared.length,
      errors: [],
    };
  },
};
