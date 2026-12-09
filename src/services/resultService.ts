import { isApiMode } from '../config/dataSource';
import {
  MIN_MARKS_CORRECTION_REASON_LENGTH,
  MIN_RESULT_UNPUBLISH_REASON_LENGTH,
  MIN_TIE_RESOLUTION_REASON_LENGTH,
  RESULT_PROTOTYPE_NOTE,
  computeConfigSignature,
  normalizeResultConfig,
} from '../data/resultRules';
import {
  AAMS_STORAGE_KEYS,
  commitCollectionsAtomically,
  getCollection,
  initializeSeedData,
  simulatedDelay,
} from '../data/store';
import type {
  AcademicRecord,
  AdmitCard,
  Applicant,
  Application,
  AuditLog,
  ExamMarks,
  MeritList,
  Notification,
  Program,
  PublicProgram,
  ResolvedTieGroupDecision,
  Result,
  User,
} from '../data/types';
import { apiRequest } from '../lib/apiClient';
import { assertAdminAccess, assertApplicantOwnership } from './ownership';
import { calculateResults, type TieGroupSummary } from './resultCalculator';

export interface AdminResultRow {
  resultId: string;
  applicationId: string;
  applicantId: string;
  applicationNo: string;
  rollNumber: string;
  applicantName: string;
  sscGpa: number;
  hscGpa: number;
  sectionScores: Record<string, number>;
  totalMarks: number;
  percentage: number;
  grade?: string;
  gpa?: number;
  passStatus: 'PASS' | 'FAIL' | 'ABSENT';
  meritPosition: number | null;
  tieStatus: 'NONE' | 'MANUAL_REVIEW_REQUIRED' | 'RESOLVED_BY_ADMIN';
  tieGroupId: string | null;
  isPublished: boolean;
  publishedAt?: string;
}

export interface TieGroupDetail {
  groupId: string;
  totalMarks: number;
  hscGpa: number;
  sscGpa: number;
  resolved: boolean;
  candidates: Array<{
    applicationId: string;
    rollNumber: string;
    applicantName: string;
    applicationNo: string;
    sscGpa: number;
    hscGpa: number;
    totalMarks: number;
    meritPosition: number | null;
  }>;
}

export interface ProgramResultStatus {
  programId: string;
  eligibleCount: number;
  enteredCount: number;
  absentCount: number;
  missingCount: number;
  missingRolls: string[];
  calculatedCount: number;
  isCalculated: boolean;
  isOutdated: boolean;
  unresolvedTieCount: number;
  tieGroups: TieGroupDetail[];
  isPublished: boolean;
  isUpdatedAfterPublish: boolean;
  meritList: MeritList | null;
  canCalculate: boolean;
  calculationBlockedReasons: string[];
  canPublish: boolean;
  publishBlockedReasons: string[];
}

export interface ResultListFilters {
  search?: string;
  passStatus?: 'ALL' | 'PASS' | 'FAIL' | 'ABSENT';
  tieOnly?: boolean;
}

export interface ApplicantResultView {
  state: 'LOCKED' | 'NOT_PUBLISHED' | 'PUBLISHED';
  application: Application | null;
  program: (PublicProgram & Partial<Pick<Program, 'resultConfig'>>) | null;
  admitCard: AdmitCard | null;
  examDate: string | null;
  result: {
    rollNumber: string;
    unitCode: string;
    programName: string;
    sectionMarks: Array<{ name: string; score: number; maxMarks: number }>;
    totalMarks: number;
    maxTotalMarks: number;
    percentage: number;
    grade?: string;
    gpa?: number;
    showGradeScale: boolean;
    passStatus: 'PASS' | 'FAIL' | 'ABSENT';
    meritPosition: number | null;
    totalRankedCount: number | null;
    tiePendingReview: boolean;
    publishedAt: string;
    prototypeNote: string;
  } | null;
}

function roundTwoDecimals(value: number): number {
  return Math.round(value * 100) / 100;
}

function isResultEligibleStatus(status: Application['status']): boolean {
  return status === 'SEAT_ASSIGNED' || status === 'RESULT_PUBLISHED';
}

function escapeCsvCell(value: string | number): string {
  const str = String(value ?? '');
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function buildResultsCsv(rows: AdminResultRow[]): string {
  const headers = [
    'Position',
    'Roll Number',
    'Applicant Name',
    'Application No',
    'Total Marks',
    'Percentage',
    'Grade',
    'GPA',
    'Pass Status',
    'Tie Status',
    'Published',
  ];
  const lines = [headers.map(escapeCsvCell).join(',')];

  for (const r of rows) {
    lines.push(
      [
        r.meritPosition ?? '—',
        r.rollNumber,
        r.applicantName,
        r.applicationNo,
        r.passStatus === 'ABSENT' ? 'ABSENT' : r.totalMarks,
        r.passStatus === 'ABSENT' ? '—' : `${r.percentage}%`,
        r.grade ?? '—',
        r.gpa !== undefined ? r.gpa.toFixed(2) : '—',
        r.passStatus,
        r.tieStatus,
        r.isPublished ? 'Yes' : 'No',
      ]
        .map(escapeCsvCell)
        .join(',')
    );
  }
  return lines.join('\n');
}

function buildResolvedMapFromMeritList(
  meritList: MeritList | undefined
): Record<string, string[]> {
  const map: Record<string, string[]> = {};
  if (!meritList?.resolvedTieGroups) return map;
  for (const [groupId, decision] of Object.entries(meritList.resolvedTieGroups)) {
    map[groupId] = decision.orderedApplicationIds;
  }
  return map;
}

function evaluateProgramStatus(program: Program): ProgramResultStatus {
  const applications = getCollection<Application>(AAMS_STORAGE_KEYS.APPLICATIONS).filter(
    (a) => a.programId === program.id && isResultEligibleStatus(a.status)
  );
  const admitCards = getCollection<AdmitCard>(AAMS_STORAGE_KEYS.ADMIT_CARDS);
  const cardByAppId = new Map(admitCards.map((c) => [c.applicationId, c]));
  const eligibleApps = applications.filter((a) => cardByAppId.has(a.id));

  const marks = getCollection<ExamMarks>(AAMS_STORAGE_KEYS.EXAM_MARKS).filter(
    (m) => m.programId === program.id
  );
  const markByAppId = new Map(marks.map((m) => [m.applicationId, m]));

  let enteredCount = 0;
  let absentCount = 0;
  const missingRolls: string[] = [];

  for (const app of eligibleApps) {
    const m = markByAppId.get(app.id);
    if (!m) {
      const roll = cardByAppId.get(app.id)?.rollNumber ?? app.applicationNo;
      missingRolls.push(roll);
    } else if (m.isAbsent) {
      absentCount += 1;
    } else {
      enteredCount += 1;
    }
  }
  missingRolls.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

  const results = getCollection<Result>(AAMS_STORAGE_KEYS.RESULTS).filter(
    (r) => r.programId === program.id
  );
  const meritList =
    getCollection<MeritList>(AAMS_STORAGE_KEYS.MERIT_LISTS).find(
      (ml) => ml.programId === program.id
    ) ?? null;

  const isCalculated = results.length > 0 && meritList !== null;
  const currentConfigSig = computeConfigSignature(program.resultConfig);
  const configMismatch = Boolean(
    isCalculated && meritList?.configSignature && meritList.configSignature !== currentConfigSig
  );
  const marksChangedSinceCalc = Boolean(
    isCalculated &&
      meritList?.marksUpdatedAt &&
      meritList.generatedAt &&
      meritList.marksUpdatedAt >= meritList.generatedAt
  );
  const countMismatch = Boolean(isCalculated && results.length !== eligibleApps.length);
  const isOutdated = configMismatch || marksChangedSinceCalc || countMismatch;

  const applicants = getCollection<Applicant>(AAMS_STORAGE_KEYS.APPLICANTS);
  const users = getCollection<User>(AAMS_STORAGE_KEYS.USERS);
  const records = getCollection<AcademicRecord>(AAMS_STORAGE_KEYS.ACADEMIC_RECORDS);

  const applicantById = new Map(applicants.map((a) => [a.id, a]));
  const userById = new Map(users.map((u) => [u.id, u]));
  const recordByApplicantId = new Map(records.map((r) => [r.applicantId, r]));
  const appById = new Map(eligibleApps.map((a) => [a.id, a]));

  const groupMap = new Map<string, Result[]>();
  for (const r of results) {
    if (r.tieGroupId) {
      const list = groupMap.get(r.tieGroupId) ?? [];
      list.push(r);
      groupMap.set(r.tieGroupId, list);
    }
  }

  const tieGroups: TieGroupDetail[] = [];
  for (const [groupId, items] of groupMap.entries()) {
    const resolved = items.every((r) => r.tieStatus === 'RESOLVED_BY_ADMIN');
    const firstRecord = recordByApplicantId.get(items[0].applicantId);
    const candidates = items
      .map((item) => {
        const app = appById.get(item.applicationId);
        const applicant = applicantById.get(item.applicantId);
        const user = applicant ? userById.get(applicant.userId) : undefined;
        const card = cardByAppId.get(item.applicationId);
        const acad = recordByApplicantId.get(item.applicantId);
        return {
          applicationId: item.applicationId,
          rollNumber: card?.rollNumber ?? '—',
          applicantName: user?.fullName ?? 'Applicant',
          applicationNo: app?.applicationNo ?? '—',
          sscGpa: acad?.sscGpa ?? 0,
          hscGpa: acad?.hscGpa ?? 0,
          totalMarks: item.totalMarks,
          meritPosition: item.meritPosition,
        };
      })
      .sort((a, b) => {
        if (a.meritPosition !== null && b.meritPosition !== null) {
          return a.meritPosition - b.meritPosition;
        }
        return a.rollNumber.localeCompare(b.rollNumber, undefined, { numeric: true });
      });

    tieGroups.push({
      groupId,
      totalMarks: items[0].totalMarks,
      hscGpa: firstRecord?.hscGpa ?? 0,
      sscGpa: firstRecord?.sscGpa ?? 0,
      resolved,
      candidates,
    });
  }

  const unresolvedTieCount = tieGroups.filter((g) => !g.resolved).length;
  const isPublished = results.length > 0 && results.every((r) => r.isPublished);

  const calculationBlockedReasons: string[] = [];
  if (isPublished) {
    calculationBlockedReasons.push('Results are already published. Unpublish results first.');
  }
  if (eligibleApps.length === 0) {
    calculationBlockedReasons.push(
      'No Seat Assigned applicants found in this unit. Publish seat plan first.'
    );
  }
  if (missingRolls.length > 0) {
    calculationBlockedReasons.push(
      `${missingRolls.length} applicant(s) still have Missing marks (${missingRolls
        .slice(0, 5)
        .join(', ')}${missingRolls.length > 5 ? ', ...' : ''}).`
    );
  }

  const publishBlockedReasons: string[] = [];
  if (isPublished) {
    publishBlockedReasons.push('Results are already published.');
  }
  if (!isCalculated) {
    publishBlockedReasons.push('Results have not been calculated yet.');
  }
  if (missingRolls.length > 0) {
    publishBlockedReasons.push(
      `${missingRolls.length} eligible applicant(s) are missing marks.`
    );
  }
  if (isOutdated) {
    publishBlockedReasons.push(
      'Results are outdated due to updated configuration or marks. Recalculate results first.'
    );
  }
  if (unresolvedTieCount > 0) {
    publishBlockedReasons.push(
      `${unresolvedTieCount} unresolved tie group(s) require Admin manual tie resolution.`
    );
  }

  return {
    programId: program.id,
    eligibleCount: eligibleApps.length,
    enteredCount,
    absentCount,
    missingCount: missingRolls.length,
    missingRolls,
    calculatedCount: results.length,
    isCalculated,
    isOutdated,
    unresolvedTieCount,
    tieGroups,
    isPublished,
    isUpdatedAfterPublish: Boolean(meritList?.isUpdatedAfterPublish),
    meritList,
    canCalculate: calculationBlockedReasons.length === 0,
    calculationBlockedReasons,
    canPublish: publishBlockedReasons.length === 0,
    publishBlockedReasons,
  };
}

export const resultService = {
  async getResultStatus(programId: string): Promise<ProgramResultStatus> {
    if (isApiMode()) {
      return apiRequest<ProgramResultStatus>(
        `/api/admin/programs/${encodeURIComponent(programId)}/results/status`
      );
    }

    initializeSeedData();
    await simulatedDelay(60);
    assertAdminAccess();

    const programs = getCollection<Program>(AAMS_STORAGE_KEYS.PROGRAMS);
    const program = programs.find((p) => p.id === programId);
    if (!program) {
      throw new Error('Selected admission unit was not found.');
    }

    return evaluateProgramStatus(program);
  },

  async calculateResults(
    programId: string,
    adminUserId: string
  ): Promise<{
    programId: string;
    resultsCount: number;
    rankedPassCount: number;
    unresolvedTieCount: number;
  }> {
    if (isApiMode()) {
      return apiRequest<{
        programId: string;
        resultsCount: number;
        rankedPassCount: number;
        unresolvedTieCount: number;
      }>(`/api/admin/programs/${encodeURIComponent(programId)}/results/calculate`, {
        method: 'POST',
        body: JSON.stringify({}),
      });
    }

    initializeSeedData();
    await simulatedDelay(120);
    assertAdminAccess();

    const users = getCollection<User>(AAMS_STORAGE_KEYS.USERS);
    const adminUser = users.find((u) => u.id === adminUserId && u.role === 'ADMIN');
    if (!adminUser) {
      throw new Error('Valid Admin user account is required to calculate results.');
    }

    const programs = getCollection<Program>(AAMS_STORAGE_KEYS.PROGRAMS);
    const program = programs.find((p) => p.id === programId);
    if (!program) {
      throw new Error('Selected admission unit was not found.');
    }

    const status = evaluateProgramStatus(program);
    if (status.isPublished) {
      throw new Error('Results are already published. Unpublish results first.');
    }
    if (status.eligibleCount === 0) {
      throw new Error('No Seat Assigned applicants found in this unit.');
    }
    if (status.missingCount > 0) {
      throw new Error(
        `Cannot calculate results: missing marks for roll(s) ${status.missingRolls.join(', ')}.`
      );
    }

    const applications = getCollection<Application>(AAMS_STORAGE_KEYS.APPLICATIONS).filter(
      (a) => a.programId === programId && isResultEligibleStatus(a.status)
    );
    const admitCards = getCollection<AdmitCard>(AAMS_STORAGE_KEYS.ADMIT_CARDS);
    const records = getCollection<AcademicRecord>(AAMS_STORAGE_KEYS.ACADEMIC_RECORDS);
    const marks = getCollection<ExamMarks>(AAMS_STORAGE_KEYS.EXAM_MARKS).filter(
      (m) => m.programId === programId
    );
    const existingMeritLists = getCollection<MeritList>(AAMS_STORAGE_KEYS.MERIT_LISTS);
    const existingResults = getCollection<Result>(AAMS_STORAGE_KEYS.RESULTS);
    const auditLogs = getCollection<AuditLog>(AAMS_STORAGE_KEYS.AUDIT_LOGS);

    const cardByAppId = new Map(admitCards.map((c) => [c.applicationId, c]));
    const recordByApplicantId = new Map(records.map((r) => [r.applicantId, r]));
    const markByAppId = new Map(marks.map((m) => [m.applicationId, m]));
    const existingMl = existingMeritLists.find((ml) => ml.programId === programId);

    const calculableApplicants = applications.map((app) => {
      const card = cardByAppId.get(app.id);
      const acad = recordByApplicantId.get(app.applicantId);
      return {
        applicationId: app.id,
        applicantId: app.applicantId,
        rollNumber: card?.rollNumber ?? app.applicationNo,
        sscGpa: acad?.sscGpa ?? 0,
        hscGpa: acad?.hscGpa ?? 0,
      };
    });

    const calculableMarks = marks.map((m) => ({
      applicationId: m.applicationId,
      isAbsent: Boolean(m.isAbsent),
      sectionScores: m.sectionScores,
    }));

    const resolvedMap = buildResolvedMapFromMeritList(existingMl);
    const calcOutput = calculateResults(
      calculableApplicants,
      calculableMarks,
      program.resultConfig,
      resolvedMap
    );

    const now = new Date().toISOString();
    const isDemoProgram = applications.every((a) => a.isDemo);

    const newProgramResults: Result[] = calcOutput.rows.map((row, idx) => {
      const mark = markByAppId.get(row.applicationId)!;
      const app = applications.find((a) => a.id === row.applicationId);
      return {
        id: `res_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 6)}`,
        applicantId: row.applicantId,
        applicationId: row.applicationId,
        programId,
        examMarksId: mark.id,
        totalMarks: row.totalMarks,
        percentage: row.percentage,
        ...(row.grade !== undefined ? { grade: row.grade } : {}),
        ...(row.gpa !== undefined ? { gpa: row.gpa } : {}),
        passStatus: row.passStatus,
        meritPosition: row.meritPosition,
        tieStatus: row.tieStatus,
        tieGroupId: row.tieGroupId,
        isPublished: false,
        ...(app?.isDemo ? { isDemo: true } : {}),
      };
    });

    // Keep only resolved tie decisions whose exact tied group still exists
    const activeTieGroupIds = new Set(
      calcOutput.tieGroups.map((g: TieGroupSummary) => g.groupId)
    );
    const preservedTieGroups: Record<string, ResolvedTieGroupDecision> = {};
    if (existingMl?.resolvedTieGroups) {
      for (const [gid, decision] of Object.entries(existingMl.resolvedTieGroups)) {
        if (activeTieGroupIds.has(gid)) {
          preservedTieGroups[gid] = decision;
        }
      }
    }

    const updatedMeritList: MeritList = {
      id:
        existingMl?.id ??
        `ml_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      cycleId: program.cycleId,
      programId,
      generatedAt: now,
      isPublished: false,
      entriesCount: calcOutput.rankedPassCount,
      configSignature: computeConfigSignature(program.resultConfig),
      marksUpdatedAt: undefined,
      isUpdatedAfterPublish: false,
      resolvedTieGroups: preservedTieGroups,
      ...(isDemoProgram ? { isDemo: true } : {}),
    };

    const nextResults = [
      ...existingResults.filter((r) => r.programId !== programId),
      ...newProgramResults,
    ];
    const nextMeritLists = existingMl
      ? existingMeritLists.map((ml) =>
          ml.programId === programId ? updatedMeritList : ml
        )
      : [...existingMeritLists, updatedMeritList];

    const auditEntry: AuditLog = {
      id: `audit_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      actorUserId: adminUser.id,
      entityType: 'RESULT',
      entityId: programId,
      action: 'CALCULATE_RESULTS',
      reason: `Calculated results for Unit ${program.unitCode} (${newProgramResults.length} applicants, ${calcOutput.rankedPassCount} PASS, ${calcOutput.unresolvedTieCount} unresolved ties).`,
      beforeSnapshot: JSON.stringify({
        existingCount: existingResults.filter((r) => r.programId === programId).length,
      }),
      afterSnapshot: JSON.stringify({
        calculatedCount: newProgramResults.length,
        rankedPassCount: calcOutput.rankedPassCount,
        unresolvedTieCount: calcOutput.unresolvedTieCount,
      }),
      createdAt: now,
    };

    await commitCollectionsAtomically([
      { key: AAMS_STORAGE_KEYS.RESULTS, value: nextResults },
      { key: AAMS_STORAGE_KEYS.MERIT_LISTS, value: nextMeritLists },
      { key: AAMS_STORAGE_KEYS.AUDIT_LOGS, value: [auditEntry, ...auditLogs] },
    ]);

    return {
      programId,
      resultsCount: newProgramResults.length,
      rankedPassCount: calcOutput.rankedPassCount,
      unresolvedTieCount: calcOutput.unresolvedTieCount,
    };
  },

  async listResults(
    programId: string,
    filters: ResultListFilters = {}
  ): Promise<AdminResultRow[]> {
    if (isApiMode()) {
      const allRows: AdminResultRow[] = [];
      let page = 1;
      let total = 0;

      do {
        const params = new URLSearchParams();
        if (filters.search) params.set('search', filters.search);
        if (filters.passStatus && filters.passStatus !== 'ALL') {
          params.set('passStatus', filters.passStatus);
        }
        if (filters.tieOnly) params.set('tieOnly', 'true');
        params.set('page', String(page));
        params.set('limit', '100');

        const res = await apiRequest<{
          results?: AdminResultRow[];
          rows?: AdminResultRow[];
          total: number;
        }>(`/api/admin/programs/${encodeURIComponent(programId)}/results?${params.toString()}`);

        const chunk = res.rows ?? res.results ?? [];
        allRows.push(...chunk);
        total = res.total;
        page += 1;
        if (chunk.length === 0) break;
      } while (allRows.length < total);

      return allRows;
    }

    initializeSeedData();
    await simulatedDelay(70);
    assertAdminAccess();

    const results = getCollection<Result>(AAMS_STORAGE_KEYS.RESULTS).filter(
      (r) => r.programId === programId
    );
    const applications = getCollection<Application>(AAMS_STORAGE_KEYS.APPLICATIONS);
    const applicants = getCollection<Applicant>(AAMS_STORAGE_KEYS.APPLICANTS);
    const users = getCollection<User>(AAMS_STORAGE_KEYS.USERS);
    const admitCards = getCollection<AdmitCard>(AAMS_STORAGE_KEYS.ADMIT_CARDS);
    const marks = getCollection<ExamMarks>(AAMS_STORAGE_KEYS.EXAM_MARKS);
    const records = getCollection<AcademicRecord>(AAMS_STORAGE_KEYS.ACADEMIC_RECORDS);

    const appById = new Map(applications.map((a) => [a.id, a]));
    const applicantById = new Map(applicants.map((a) => [a.id, a]));
    const userById = new Map(users.map((u) => [u.id, u]));
    const cardByAppId = new Map(admitCards.map((c) => [c.applicationId, c]));
    const markByAppId = new Map(marks.map((m) => [m.applicationId, m]));
    const acadByApplicantId = new Map(records.map((r) => [r.applicantId, r]));

    const search = (filters.search ?? '').trim().toLowerCase();
    const passFilter = filters.passStatus ?? 'ALL';
    const tieOnly = Boolean(filters.tieOnly);

    const rows: AdminResultRow[] = [];
    for (const res of results) {
      if (passFilter !== 'ALL' && res.passStatus !== passFilter) continue;
      if (tieOnly && res.tieStatus === 'NONE') continue;

      const app = appById.get(res.applicationId);
      const applicant = applicantById.get(res.applicantId);
      const user = applicant ? userById.get(applicant.userId) : undefined;
      const card = cardByAppId.get(res.applicationId);
      const mark = markByAppId.get(res.applicationId);
      const acad = acadByApplicantId.get(res.applicantId);

      const row: AdminResultRow = {
        resultId: res.id,
        applicationId: res.applicationId,
        applicantId: res.applicantId,
        applicationNo: app?.applicationNo ?? '—',
        rollNumber: card?.rollNumber ?? mark?.rollNumber ?? '—',
        applicantName: user?.fullName ?? 'Applicant',
        sscGpa: acad?.sscGpa ?? 0,
        hscGpa: acad?.hscGpa ?? 0,
        sectionScores: mark?.sectionScores ?? {},
        totalMarks: res.totalMarks,
        percentage: res.percentage,
        grade: res.grade,
        gpa: res.gpa,
        passStatus: res.passStatus,
        meritPosition: res.meritPosition,
        tieStatus: res.tieStatus,
        tieGroupId: res.tieGroupId ?? null,
        isPublished: res.isPublished,
        publishedAt: res.publishedAt,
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

    return rows.sort((a, b) => {
      if (a.meritPosition !== null && b.meritPosition !== null) {
        return a.meritPosition - b.meritPosition;
      }
      if (a.meritPosition !== null) return -1;
      if (b.meritPosition !== null) return 1;
      const markCmp = b.totalMarks - a.totalMarks;
      if (markCmp !== 0) return markCmp;
      return a.rollNumber.localeCompare(b.rollNumber, undefined, { numeric: true });
    });
  },

  async getMeritList(programId: string): Promise<{
    meritList: MeritList | null;
    entries: AdminResultRow[];
  }> {
    if (isApiMode()) {
      return apiRequest<{
        meritList: MeritList | null;
        entries: AdminResultRow[];
      }>(`/api/admin/programs/${encodeURIComponent(programId)}/results/merit-list`);
    }

    initializeSeedData();
    await simulatedDelay(60);
    assertAdminAccess();

    const meritList =
      getCollection<MeritList>(AAMS_STORAGE_KEYS.MERIT_LISTS).find(
        (ml) => ml.programId === programId
      ) ?? null;

    const allRows = await this.listResults(programId, { passStatus: 'PASS' });
    return { meritList, entries: allRows };
  },

  async resolveTie(
    programId: string,
    groupId: string,
    orderedApplicationIds: string[],
    reason: string,
    adminUserId: string
  ): Promise<void> {
    if (isApiMode()) {
      await apiRequest<{ resolved: boolean }>(
        `/api/admin/programs/${encodeURIComponent(programId)}/results/resolve-tie`,
        {
          method: 'POST',
          body: JSON.stringify({ groupId, orderedApplicationIds, reason }),
        }
      );
      return;
    }

    initializeSeedData();
    await simulatedDelay(110);
    assertAdminAccess();

    const users = getCollection<User>(AAMS_STORAGE_KEYS.USERS);
    const adminUser = users.find((u) => u.id === adminUserId && u.role === 'ADMIN');
    if (!adminUser) {
      throw new Error('Valid Admin user account is required to resolve ties.');
    }

    const trimmedReason = reason.trim();
    if (trimmedReason.length < MIN_TIE_RESOLUTION_REASON_LENGTH) {
      throw new Error(
        `Reason must be at least ${MIN_TIE_RESOLUTION_REASON_LENGTH} characters.`
      );
    }

    const programs = getCollection<Program>(AAMS_STORAGE_KEYS.PROGRAMS);
    const program = programs.find((p) => p.id === programId);
    if (!program) {
      throw new Error('Selected admission unit was not found.');
    }

    const results = getCollection<Result>(AAMS_STORAGE_KEYS.RESULTS);
    const programResults = results.filter((r) => r.programId === programId);
    if (programResults.some((r) => r.isPublished)) {
      throw new Error('Cannot resolve ties after results are published. Unpublish first.');
    }

    const targetGroupResults = programResults.filter((r) => r.tieGroupId === groupId);
    if (targetGroupResults.length < 2) {
      throw new Error('Tie group not found in calculated results.');
    }

    const expectedIds = targetGroupResults.map((r) => r.applicationId);
    const uniqueOrdered = Array.from(new Set(orderedApplicationIds));
    if (
      uniqueOrdered.length !== expectedIds.length ||
      !expectedIds.every((id) => uniqueOrdered.includes(id))
    ) {
      throw new Error(
        'Ordered applicant list must include each tied applicant in the group exactly once.'
      );
    }

    const meritLists = getCollection<MeritList>(AAMS_STORAGE_KEYS.MERIT_LISTS);
    const existingMl = meritLists.find((ml) => ml.programId === programId);
    if (!existingMl) {
      throw new Error('Merit list has not been generated yet.');
    }

    const now = new Date().toISOString();
    const nextResolvedGroups: Record<string, ResolvedTieGroupDecision> = {
      ...(existingMl.resolvedTieGroups ?? {}),
      [groupId]: {
        orderedApplicationIds: uniqueOrdered,
        reason: trimmedReason,
        resolvedByAdminId: adminUser.id,
        resolvedAt: now,
      },
    };

    const resolvedMap: Record<string, string[]> = {};
    for (const [gid, dec] of Object.entries(nextResolvedGroups)) {
      resolvedMap[gid] = dec.orderedApplicationIds;
    }

    const applications = getCollection<Application>(AAMS_STORAGE_KEYS.APPLICATIONS).filter(
      (a) => a.programId === programId && isResultEligibleStatus(a.status)
    );
    const admitCards = getCollection<AdmitCard>(AAMS_STORAGE_KEYS.ADMIT_CARDS);
    const records = getCollection<AcademicRecord>(AAMS_STORAGE_KEYS.ACADEMIC_RECORDS);
    const marks = getCollection<ExamMarks>(AAMS_STORAGE_KEYS.EXAM_MARKS).filter(
      (m) => m.programId === programId
    );
    const auditLogs = getCollection<AuditLog>(AAMS_STORAGE_KEYS.AUDIT_LOGS);

    const cardByAppId = new Map(admitCards.map((c) => [c.applicationId, c]));
    const recordByApplicantId = new Map(records.map((r) => [r.applicantId, r]));
    const markByAppId = new Map(marks.map((m) => [m.applicationId, m]));

    const calcOutput = calculateResults(
      applications.map((app) => {
        const card = cardByAppId.get(app.id);
        const acad = recordByApplicantId.get(app.applicantId);
        return {
          applicationId: app.id,
          applicantId: app.applicantId,
          rollNumber: card?.rollNumber ?? app.applicationNo,
          sscGpa: acad?.sscGpa ?? 0,
          hscGpa: acad?.hscGpa ?? 0,
        };
      }),
      marks.map((m) => ({
        applicationId: m.applicationId,
        isAbsent: Boolean(m.isAbsent),
        sectionScores: m.sectionScores,
      })),
      program.resultConfig,
      resolvedMap
    );

    const existingResultByAppId = new Map(
      programResults.map((r) => [r.applicationId, r])
    );
    const updatedProgramResults: Result[] = calcOutput.rows.map((row, idx) => {
      const prev = existingResultByAppId.get(row.applicationId);
      const mark = markByAppId.get(row.applicationId)!;
      return {
        id: prev?.id ?? `res_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 6)}`,
        applicantId: row.applicantId,
        applicationId: row.applicationId,
        programId,
        examMarksId: prev?.examMarksId ?? mark.id,
        totalMarks: row.totalMarks,
        percentage: row.percentage,
        ...(row.grade !== undefined ? { grade: row.grade } : {}),
        ...(row.gpa !== undefined ? { gpa: row.gpa } : {}),
        passStatus: row.passStatus,
        meritPosition: row.meritPosition,
        tieStatus: row.tieStatus,
        tieGroupId: row.tieGroupId,
        isPublished: false,
        ...(prev?.isDemo ? { isDemo: true } : {}),
      };
    });

    const nextResults = [
      ...results.filter((r) => r.programId !== programId),
      ...updatedProgramResults,
    ];
    const nextMeritLists = meritLists.map((ml) =>
      ml.programId === programId
        ? { ...ml, resolvedTieGroups: nextResolvedGroups }
        : ml
    );

    const auditEntry: AuditLog = {
      id: `audit_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      actorUserId: adminUser.id,
      entityType: 'RESULT',
      entityId: `${programId}:${groupId}`,
      action: 'RESOLVE_TIE',
      reason: trimmedReason,
      beforeSnapshot: JSON.stringify(
        targetGroupResults.map((r) => ({
          applicationId: r.applicationId,
          meritPosition: r.meritPosition,
          tieStatus: r.tieStatus,
        }))
      ),
      afterSnapshot: JSON.stringify({ orderedApplicationIds: uniqueOrdered }),
      createdAt: now,
    };

    await commitCollectionsAtomically([
      { key: AAMS_STORAGE_KEYS.RESULTS, value: nextResults },
      { key: AAMS_STORAGE_KEYS.MERIT_LISTS, value: nextMeritLists },
      { key: AAMS_STORAGE_KEYS.AUDIT_LOGS, value: [auditEntry, ...auditLogs] },
    ]);
  },

  async publishResults(
    programId: string,
    adminUserId: string
  ): Promise<{ programId: string; publishedCount: number }> {
    if (isApiMode()) {
      return apiRequest<{ programId: string; publishedCount: number }>(
        `/api/admin/programs/${encodeURIComponent(programId)}/results/publish`,
        {
          method: 'POST',
          body: JSON.stringify({}),
        }
      );
    }

    initializeSeedData();
    await simulatedDelay(120);
    assertAdminAccess();

    const users = getCollection<User>(AAMS_STORAGE_KEYS.USERS);
    const adminUser = users.find((u) => u.id === adminUserId && u.role === 'ADMIN');
    if (!adminUser) {
      throw new Error('Valid Admin user account is required to publish results.');
    }

    const programs = getCollection<Program>(AAMS_STORAGE_KEYS.PROGRAMS);
    const program = programs.find((p) => p.id === programId);
    if (!program) {
      throw new Error('Selected admission unit was not found.');
    }

    const status = evaluateProgramStatus(program);
    if (!status.canPublish) {
      throw new Error(
        status.publishBlockedReasons[0] ?? 'Results are not ready to publish.'
      );
    }

    const results = getCollection<Result>(AAMS_STORAGE_KEYS.RESULTS);
    const programResults = results.filter((r) => r.programId === programId);
    const includedAppIds = new Set(programResults.map((r) => r.applicationId));

    const applications = getCollection<Application>(AAMS_STORAGE_KEYS.APPLICATIONS);
    const applicants = getCollection<Applicant>(AAMS_STORAGE_KEYS.APPLICANTS);
    const meritLists = getCollection<MeritList>(AAMS_STORAGE_KEYS.MERIT_LISTS);
    const notifications = getCollection<Notification>(AAMS_STORAGE_KEYS.NOTIFICATIONS);
    const auditLogs = getCollection<AuditLog>(AAMS_STORAGE_KEYS.AUDIT_LOGS);

    const applicantById = new Map(applicants.map((a) => [a.id, a]));
    const now = new Date().toISOString();

    const nextResults = results.map((r) =>
      r.programId === programId ? { ...r, isPublished: true, publishedAt: now } : r
    );
    const nextMeritLists = meritLists.map((ml) =>
      ml.programId === programId ? { ...ml, isPublished: true } : ml
    );
    const nextApplications = applications.map((app) =>
      includedAppIds.has(app.id)
        ? { ...app, status: 'RESULT_PUBLISHED' as const, updatedAt: now }
        : app
    );

    const newNotifications: Notification[] = [];
    programResults.forEach((res, idx) => {
      const applicant = applicantById.get(res.applicantId);
      if (!applicant) return;
      newNotifications.push({
        id: `notif_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 6)}`,
        userId: applicant.userId,
        title: 'Your result is published',
        message: `Official admission test results for ${program.name} (Unit ${program.unitCode}) are now published. Visit the Result page to view your score and status.`,
        isRead: false,
        createdAt: now,
      });
    });

    const auditEntry: AuditLog = {
      id: `audit_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      actorUserId: adminUser.id,
      entityType: 'RESULT',
      entityId: programId,
      action: 'PUBLISH_RESULTS',
      reason: `Published results for Unit ${program.unitCode} (${programResults.length} applicants).`,
      beforeSnapshot: JSON.stringify({ isPublished: false }),
      afterSnapshot: JSON.stringify({
        isPublished: true,
        publishedCount: programResults.length,
        publishedAt: now,
      }),
      createdAt: now,
    };

    await commitCollectionsAtomically([
      { key: AAMS_STORAGE_KEYS.RESULTS, value: nextResults },
      { key: AAMS_STORAGE_KEYS.MERIT_LISTS, value: nextMeritLists },
      { key: AAMS_STORAGE_KEYS.APPLICATIONS, value: nextApplications },
      {
        key: AAMS_STORAGE_KEYS.NOTIFICATIONS,
        value: [...newNotifications, ...notifications],
      },
      { key: AAMS_STORAGE_KEYS.AUDIT_LOGS, value: [auditEntry, ...auditLogs] },
    ]);

    return {
      programId,
      publishedCount: programResults.length,
    };
  },

  async unpublishResults(
    programId: string,
    adminUserId: string,
    reason: string
  ): Promise<{ programId: string; unpublishedCount: number }> {
    if (isApiMode()) {
      return apiRequest<{ programId: string; unpublishedCount: number }>(
        `/api/admin/programs/${encodeURIComponent(programId)}/results/unpublish`,
        {
          method: 'POST',
          body: JSON.stringify({ reason }),
        }
      );
    }

    initializeSeedData();
    await simulatedDelay(120);
    assertAdminAccess();

    const users = getCollection<User>(AAMS_STORAGE_KEYS.USERS);
    const adminUser = users.find((u) => u.id === adminUserId && u.role === 'ADMIN');
    if (!adminUser) {
      throw new Error('Valid Admin user account is required to unpublish results.');
    }

    const trimmedReason = reason.trim();
    if (trimmedReason.length < MIN_RESULT_UNPUBLISH_REASON_LENGTH) {
      throw new Error(
        `Reason must be at least ${MIN_RESULT_UNPUBLISH_REASON_LENGTH} characters.`
      );
    }

    const programs = getCollection<Program>(AAMS_STORAGE_KEYS.PROGRAMS);
    const program = programs.find((p) => p.id === programId);
    if (!program) {
      throw new Error('Selected admission unit was not found.');
    }

    const results = getCollection<Result>(AAMS_STORAGE_KEYS.RESULTS);
    const programResults = results.filter((r) => r.programId === programId);
    if (programResults.length === 0 || !programResults.some((r) => r.isPublished)) {
      throw new Error('No published results found for this unit.');
    }

    const applications = getCollection<Application>(AAMS_STORAGE_KEYS.APPLICATIONS);
    const meritLists = getCollection<MeritList>(AAMS_STORAGE_KEYS.MERIT_LISTS);
    const auditLogs = getCollection<AuditLog>(AAMS_STORAGE_KEYS.AUDIT_LOGS);

    const includedAppIds = new Set(programResults.map((r) => r.applicationId));
    const now = new Date().toISOString();

    const nextResults = results.map((r) => {
      if (r.programId !== programId) return r;
      const copy = { ...r, isPublished: false };
      delete copy.publishedAt;
      return copy;
    });
    const nextMeritLists = meritLists.map((ml) =>
      ml.programId === programId ? { ...ml, isPublished: false } : ml
    );
    const nextApplications = applications.map((app) =>
      includedAppIds.has(app.id) && app.status === 'RESULT_PUBLISHED'
        ? { ...app, status: 'SEAT_ASSIGNED' as const, updatedAt: now }
        : app
    );

    const auditEntry: AuditLog = {
      id: `audit_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      actorUserId: adminUser.id,
      entityType: 'RESULT',
      entityId: programId,
      action: 'UNPUBLISH_RESULTS',
      reason: trimmedReason,
      beforeSnapshot: JSON.stringify({
        isPublished: true,
        resultsCount: programResults.length,
      }),
      afterSnapshot: JSON.stringify({ isPublished: false }),
      createdAt: now,
    };

    await commitCollectionsAtomically([
      { key: AAMS_STORAGE_KEYS.RESULTS, value: nextResults },
      { key: AAMS_STORAGE_KEYS.MERIT_LISTS, value: nextMeritLists },
      { key: AAMS_STORAGE_KEYS.APPLICATIONS, value: nextApplications },
      { key: AAMS_STORAGE_KEYS.AUDIT_LOGS, value: [auditEntry, ...auditLogs] },
    ]);

    return {
      programId,
      unpublishedCount: programResults.length,
    };
  },

  async correctMarks(
    programId: string,
    rollNumber: string,
    sectionScoresInput: Record<string, number>,
    reason: string,
    adminUserId: string
  ): Promise<{
    correctedRoll: string;
    affectedApplicantsCount: number;
    unresolvedTieCount: number;
  }> {
    if (isApiMode()) {
      return apiRequest<{
        correctedRoll: string;
        affectedApplicantsCount: number;
        unresolvedTieCount: number;
      }>(`/api/admin/programs/${encodeURIComponent(programId)}/results/correct`, {
        method: 'POST',
        body: JSON.stringify({
          rollNumber,
          sectionScores: sectionScoresInput,
          reason,
        }),
      });
    }

    initializeSeedData();
    await simulatedDelay(120);
    assertAdminAccess();

    const users = getCollection<User>(AAMS_STORAGE_KEYS.USERS);
    const adminUser = users.find((u) => u.id === adminUserId && u.role === 'ADMIN');
    if (!adminUser) {
      throw new Error('Valid Admin user account is required to correct published marks.');
    }

    const trimmedReason = reason.trim();
    if (trimmedReason.length < MIN_MARKS_CORRECTION_REASON_LENGTH) {
      throw new Error(
        `Reason must be at least ${MIN_MARKS_CORRECTION_REASON_LENGTH} characters.`
      );
    }

    const programs = getCollection<Program>(AAMS_STORAGE_KEYS.PROGRAMS);
    const program = programs.find((p) => p.id === programId);
    if (!program) {
      throw new Error('Selected admission unit was not found.');
    }

    const results = getCollection<Result>(AAMS_STORAGE_KEYS.RESULTS);
    const programResults = results.filter((r) => r.programId === programId);
    if (programResults.length === 0 || !programResults.some((r) => r.isPublished)) {
      throw new Error(
        'Correct Marks is only for published results. Edit marks directly on Marks Entry before publishing.'
      );
    }

    const normRoll = rollNumber.trim().toUpperCase();
    const admitCards = getCollection<AdmitCard>(AAMS_STORAGE_KEYS.ADMIT_CARDS);
    const card = admitCards.find(
      (c) => c.rollNumber.trim().toUpperCase() === normRoll
    );
    if (!card) {
      throw new Error(`Unknown roll number "${rollNumber}".`);
    }

    const applications = getCollection<Application>(AAMS_STORAGE_KEYS.APPLICATIONS);
    const app = applications.find(
      (a) => a.id === card.applicationId && a.programId === programId
    );
    if (!app) {
      throw new Error(`Roll "${rollNumber}" does not belong to Unit ${program.unitCode}.`);
    }

    const existingResult = programResults.find((r) => r.applicationId === app.id);
    if (!existingResult) {
      throw new Error(`No published result found for roll "${rollNumber}".`);
    }

    const config = normalizeResultConfig(program.resultConfig);
    const parsedScores: Record<string, number> = {};
    let newTotal = 0;

    for (const sec of config.marksDistribution.sections) {
      const rawVal = sectionScoresInput[sec.name];
      const num = typeof rawVal === 'number' ? rawVal : Number(rawVal);
      if (!Number.isFinite(num) || num < 0 || num > sec.maxMarks) {
        throw new Error(
          `Marks for "${sec.name}" must be between 0 and ${sec.maxMarks}.`
        );
      }
      const rounded = roundTwoDecimals(num);
      parsedScores[sec.name] = rounded;
      newTotal += rounded;
    }
    newTotal = roundTwoDecimals(newTotal);

    const marks = getCollection<ExamMarks>(AAMS_STORAGE_KEYS.EXAM_MARKS);
    const oldMark = marks.find((m) => m.applicationId === app.id);
    const now = new Date().toISOString();

    const updatedMark: ExamMarks = {
      id:
        oldMark?.id ??
        `marks_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      applicationId: app.id,
      applicantId: app.applicantId,
      programId,
      rollNumber: card.rollNumber,
      sectionScores: parsedScores,
      totalMarks: newTotal,
      isAbsent: false,
      enteredByAdminId: adminUser.id,
      updatedAt: now,
      ...(app.isDemo ? { isDemo: true } : {}),
    };

    const nextMarks = oldMark
      ? marks.map((m) => (m.id === oldMark.id ? updatedMark : m))
      : [...marks, updatedMark];

    const programApps = applications.filter(
      (a) => a.programId === programId && isResultEligibleStatus(a.status)
    );
    const cardByAppId = new Map(admitCards.map((c) => [c.applicationId, c]));
    const records = getCollection<AcademicRecord>(AAMS_STORAGE_KEYS.ACADEMIC_RECORDS);
    const recordByApplicantId = new Map(records.map((r) => [r.applicantId, r]));
    const programMarks = nextMarks.filter((m) => m.programId === programId);
    const markByAppId = new Map(programMarks.map((m) => [m.applicationId, m]));

    const meritLists = getCollection<MeritList>(AAMS_STORAGE_KEYS.MERIT_LISTS);
    const existingMl = meritLists.find((ml) => ml.programId === programId);
    const resolvedMap = buildResolvedMapFromMeritList(existingMl);

    const calcOutput = calculateResults(
      programApps.map((a) => ({
        applicationId: a.id,
        applicantId: a.applicantId,
        rollNumber: cardByAppId.get(a.id)?.rollNumber ?? a.applicationNo,
        sscGpa: recordByApplicantId.get(a.applicantId)?.sscGpa ?? 0,
        hscGpa: recordByApplicantId.get(a.applicantId)?.hscGpa ?? 0,
      })),
      programMarks.map((m) => ({
        applicationId: m.applicationId,
        isAbsent: Boolean(m.isAbsent),
        sectionScores: m.sectionScores,
      })),
      program.resultConfig,
      resolvedMap
    );

    const prevResultByAppId = new Map(programResults.map((r) => [r.applicationId, r]));
    const publishedTimestamp = existingResult.publishedAt ?? now;

    const recalculatedProgramResults: Result[] = calcOutput.rows.map((row, idx) => {
      const prev = prevResultByAppId.get(row.applicationId);
      const mark = markByAppId.get(row.applicationId)!;
      return {
        id: prev?.id ?? `res_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 6)}`,
        applicantId: row.applicantId,
        applicationId: row.applicationId,
        programId,
        examMarksId: mark.id,
        totalMarks: row.totalMarks,
        percentage: row.percentage,
        ...(row.grade !== undefined ? { grade: row.grade } : {}),
        ...(row.gpa !== undefined ? { gpa: row.gpa } : {}),
        passStatus: row.passStatus,
        meritPosition: row.meritPosition,
        tieStatus: row.tieStatus,
        tieGroupId: row.tieGroupId,
        isPublished: true,
        publishedAt: prev?.publishedAt ?? publishedTimestamp,
        ...(prev?.isDemo ? { isDemo: true } : {}),
      };
    });

    // Notify every applicant whose result changed (marks, passStatus, grade, gpa, or meritPosition)
    const applicants = getCollection<Applicant>(AAMS_STORAGE_KEYS.APPLICANTS);
    const applicantById = new Map(applicants.map((a) => [a.id, a]));
    const notifications = getCollection<Notification>(AAMS_STORAGE_KEYS.NOTIFICATIONS);
    const changeNotifs: Notification[] = [];

    recalculatedProgramResults.forEach((nextRes, idx) => {
      const prevRes = prevResultByAppId.get(nextRes.applicationId);
      const changed =
        !prevRes ||
        prevRes.totalMarks !== nextRes.totalMarks ||
        prevRes.passStatus !== nextRes.passStatus ||
        prevRes.grade !== nextRes.grade ||
        prevRes.gpa !== nextRes.gpa ||
        prevRes.meritPosition !== nextRes.meritPosition ||
        prevRes.tieStatus !== nextRes.tieStatus;

      if (!changed) return;

      const applicant = applicantById.get(nextRes.applicantId);
      if (!applicant) return;

      changeNotifs.push({
        id: `notif_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 6)}`,
        userId: applicant.userId,
        title: 'Result updated after marks correction',
        message: `Your published result for ${program.name} (Unit ${program.unitCode}) has been updated following an official marks correction.`,
        isRead: false,
        createdAt: now,
      });
    });

    const nextResults = [
      ...results.filter((r) => r.programId !== programId),
      ...recalculatedProgramResults,
    ];

    const nextMeritLists = meritLists.map((ml) =>
      ml.programId === programId
        ? {
            ...ml,
            entriesCount: calcOutput.rankedPassCount,
            isUpdatedAfterPublish: true,
          }
        : ml
    );

    const newTargetResult = recalculatedProgramResults.find(
      (r) => r.applicationId === app.id
    );

    const auditLogs = getCollection<AuditLog>(AAMS_STORAGE_KEYS.AUDIT_LOGS);
    const auditEntry: AuditLog = {
      id: `audit_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      actorUserId: adminUser.id,
      entityType: 'RESULT',
      entityId: `${programId}:${card.rollNumber}`,
      action: 'CORRECT_MARKS',
      reason: trimmedReason,
      beforeSnapshot: JSON.stringify({
        rollNumber: card.rollNumber,
        marks: oldMark
          ? {
              sectionScores: oldMark.sectionScores,
              totalMarks: oldMark.totalMarks,
              isAbsent: Boolean(oldMark.isAbsent),
            }
          : null,
        result: {
          totalMarks: existingResult.totalMarks,
          passStatus: existingResult.passStatus,
          meritPosition: existingResult.meritPosition,
          grade: existingResult.grade,
          gpa: existingResult.gpa,
        },
      }),
      afterSnapshot: JSON.stringify({
        rollNumber: card.rollNumber,
        marks: {
          sectionScores: updatedMark.sectionScores,
          totalMarks: updatedMark.totalMarks,
          isAbsent: false,
        },
        result: newTargetResult
          ? {
              totalMarks: newTargetResult.totalMarks,
              passStatus: newTargetResult.passStatus,
              meritPosition: newTargetResult.meritPosition,
              grade: newTargetResult.grade,
              gpa: newTargetResult.gpa,
            }
          : null,
        affectedApplicantsCount: changeNotifs.length,
      }),
      createdAt: now,
    };

    await commitCollectionsAtomically([
      { key: AAMS_STORAGE_KEYS.EXAM_MARKS, value: nextMarks },
      { key: AAMS_STORAGE_KEYS.RESULTS, value: nextResults },
      { key: AAMS_STORAGE_KEYS.MERIT_LISTS, value: nextMeritLists },
      {
        key: AAMS_STORAGE_KEYS.NOTIFICATIONS,
        value: [...changeNotifs, ...notifications],
      },
      { key: AAMS_STORAGE_KEYS.AUDIT_LOGS, value: [auditEntry, ...auditLogs] },
    ]);

    return {
      correctedRoll: card.rollNumber,
      affectedApplicantsCount: changeNotifs.length,
      unresolvedTieCount: calcOutput.unresolvedTieCount,
    };
  },

  async listCorrectionAuditLogs(programId: string): Promise<AuditLog[]> {
    if (isApiMode()) {
      const res = await apiRequest<{ logs: AuditLog[] }>(
        `/api/admin/programs/${encodeURIComponent(programId)}/results/audit-logs`
      );
      return res.logs;
    }

    initializeSeedData();
    await simulatedDelay(50);
    assertAdminAccess();

    const logs = getCollection<AuditLog>(AAMS_STORAGE_KEYS.AUDIT_LOGS);
    return logs.filter(
      (l) =>
        (l.entityId === programId || l.entityId.startsWith(`${programId}:`)) &&
        (l.entityType === 'RESULT' || l.entityType === 'RESULT_CONFIG')
    );
  },

  async exportResultsCsv(
    programId: string,
    filters: ResultListFilters & { meritOnly?: boolean } = {},
    localRowsFallback?: AdminResultRow[]
  ): Promise<string> {
    if (isApiMode()) {
      const params = new URLSearchParams();
      if (filters.search) params.set('search', filters.search);
      if (filters.passStatus && filters.passStatus !== 'ALL') {
        params.set('passStatus', filters.passStatus);
      }
      if (filters.tieOnly) params.set('tieOnly', 'true');
      if (filters.meritOnly) params.set('meritOnly', 'true');
      const qs = params.toString();
      const res = await fetch(
        `/api/admin/programs/${encodeURIComponent(programId)}/results/export.csv${
          qs ? `?${qs}` : ''
        }`,
        { credentials: 'include' }
      );
      if (!res.ok) {
        throw new Error('Unable to export results CSV.');
      }
      return res.text();
    }

    if (localRowsFallback) {
      return buildResultsCsv(localRowsFallback);
    }
    const rows = filters.meritOnly
      ? (await this.getMeritList(programId)).entries
      : await this.listResults(programId, filters);
    return buildResultsCsv(rows);
  },

  async getMyResult(
    applicantId: string,
    applicationId?: string
  ): Promise<ApplicantResultView> {
    if (isApiMode()) {
      const qs = applicationId ? `?applicationId=${encodeURIComponent(applicationId)}` : '';
      return apiRequest<ApplicantResultView>(`/api/applicant/result${qs}`);
    }

    initializeSeedData();
    await simulatedDelay(70);
    assertApplicantOwnership(applicantId);

    const applications = getCollection<Application>(AAMS_STORAGE_KEYS.APPLICATIONS).filter(
      (a) => a.applicantId === applicantId
    );
    if (applications.length === 0) {
      return {
        state: 'LOCKED',
        application: null,
        program: null,
        admitCard: null,
        examDate: null,
        result: null,
      };
    }

    const admitCards = getCollection<AdmitCard>(AAMS_STORAGE_KEYS.ADMIT_CARDS);
    const results = getCollection<Result>(AAMS_STORAGE_KEYS.RESULTS);
    const application = applicationId
      ? applications.find((a) => a.id === applicationId) ?? null
      : applications.find(
          (a) =>
            a.status === 'RESULT_PUBLISHED' &&
            results.some((r) => r.applicationId === a.id && r.isPublished)
        ) ??
        applications.find((a) => admitCards.some((c) => c.applicationId === a.id)) ??
        applications[0];

    if (!application) {
      return {
        state: 'LOCKED',
        application: null,
        program: null,
        admitCard: null,
        examDate: null,
        result: null,
      };
    }

    const programs = getCollection<Program>(AAMS_STORAGE_KEYS.PROGRAMS);
    const program = programs.find((p) => p.id === application.programId) ?? null;
    const admitCard =
      admitCards.find((c) => c.applicationId === application.id) ?? null;

    const myResult = results.find((r) => r.applicationId === application.id);

    if (
      !myResult ||
      !myResult.isPublished ||
      application.status !== 'RESULT_PUBLISHED'
    ) {
      return {
        state: admitCard ? 'NOT_PUBLISHED' : 'LOCKED',
        application,
        program,
        admitCard,
        examDate: admitCard?.examDate ?? program?.examDate ?? null,
        result: null,
      };
    }

    if (!program) {
      throw new Error('Selected admission unit was not found.');
    }

    const config = normalizeResultConfig(program.resultConfig);
    const marks = getCollection<ExamMarks>(AAMS_STORAGE_KEYS.EXAM_MARKS);
    const myMarks = marks.find((m) => m.applicationId === application.id);

    const sectionMarks = config.marksDistribution.sections.map((sec) => ({
      name: sec.name,
      score:
        myResult.passStatus === 'ABSENT'
          ? 0
          : Number(myMarks?.sectionScores?.[sec.name] ?? 0),
      maxMarks: sec.maxMarks,
    }));

    const totalRankedCount = results.filter(
      (r) => r.programId === program.id && r.isPublished && r.passStatus === 'PASS'
    ).length;

    const showGradeScale =
      config.enableGpaScale && config.gradingScale.length > 0;
    const tiePendingReview = myResult.tieStatus === 'MANUAL_REVIEW_REQUIRED';

    return {
      state: 'PUBLISHED',
      application,
      program,
      admitCard,
      examDate: admitCard?.examDate ?? program.examDate,
      result: {
        rollNumber: admitCard?.rollNumber ?? myMarks?.rollNumber ?? '—',
        unitCode: program.unitCode,
        programName: program.name,
        sectionMarks,
        totalMarks: myResult.totalMarks,
        maxTotalMarks: config.marksDistribution.totalMaxMarks,
        percentage: myResult.percentage,
        ...(showGradeScale && myResult.grade !== undefined
          ? { grade: myResult.grade }
          : {}),
        ...(showGradeScale && myResult.gpa !== undefined
          ? { gpa: myResult.gpa }
          : {}),
        showGradeScale,
        passStatus: myResult.passStatus,
        meritPosition:
          myResult.passStatus === 'PASS' && !tiePendingReview
            ? myResult.meritPosition
            : null,
        totalRankedCount: myResult.passStatus === 'PASS' ? totalRankedCount : null,
        tiePendingReview,
        publishedAt: myResult.publishedAt ?? '',
        prototypeNote: RESULT_PROTOTYPE_NOTE,
      },
    };
  },

  async getMyResults(applicantId: string): Promise<ApplicantResultView[]> {
    if (isApiMode()) {
      const res = await apiRequest<{ results: ApplicantResultView[] }>(
        '/api/applicant/results'
      );
      return res.results;
    }

    initializeSeedData();
    await simulatedDelay(70);
    assertApplicantOwnership(applicantId);

    const applications = getCollection<Application>(AAMS_STORAGE_KEYS.APPLICATIONS).filter(
      (a) => a.applicantId === applicantId
    );
    return Promise.all(applications.map((app) => this.getMyResult(applicantId, app.id)));
  },
};
