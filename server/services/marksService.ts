import crypto from 'node:crypto';
import { normalizeResultConfig } from '../../src/data/resultRules.ts';
import type {
  Application,
  ExamMarks,
  Program,
} from '../../src/data/types.ts';
import type {
  BulkMarksImportResult,
  BulkMarksImportRow,
  MarksEntryFilters,
  MarksEntryRow,
  MarksEntryStatus,
  MarksEntrySummary,
  MarksImportError,
} from '../../src/services/marksService.ts';
import type { ServerRepositories } from '../repositories/index.ts';
import { badRequest, conflict, notFound } from '../utils/AppError.ts';
import { withTransactionLock } from '../utils/mutex.ts';

export interface ServerMarksListFilters extends MarksEntryFilters {
  page?: number;
  limit?: number;
}

function roundTwoDecimals(value: number): number {
  return Math.round(value * 100) / 100;
}

function isMarksEligibleStatus(status: Application['status']): boolean {
  return status === 'SEAT_ASSIGNED' || status === 'RESULT_PUBLISHED';
}

function validateAndParseSectionScores(
  rawScores: Record<string, unknown>,
  program: Program
): { valid: boolean; scores: Record<string, number>; total: number; error?: string } {
  const config = normalizeResultConfig(program.resultConfig);
  const scores: Record<string, number> = {};
  let total = 0;

  for (const sec of config.marksDistribution.sections) {
    const rawVal = rawScores?.[sec.name];
    if (
      rawVal === undefined ||
      rawVal === null ||
      typeof rawVal === 'boolean' ||
      String(rawVal).trim() === ''
    ) {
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

export const serverMarksService = {
  async listEntryRows(
    repos: ServerRepositories,
    programId: string,
    filters: ServerMarksListFilters = {}
  ): Promise<{
    rows: MarksEntryRow[];
    total: number;
    page: number;
    limit: number;
    summary: MarksEntrySummary;
  }> {
    const program = await repos.programs.getById(programId);
    if (!program) {
      throw notFound('Selected admission unit was not found.');
    }

    const [applications, admitCards, applicants, users, marks, results] =
      await Promise.all([
        repos.applications.find(
          (a) => a.programId === programId && isMarksEligibleStatus(a.status)
        ),
        repos.admitCards.list(),
        repos.applicants.list(),
        repos.users.list(),
        repos.examMarks.find((m) => m.programId === programId),
        repos.results.find((r) => r.programId === programId),
      ]);

    const cardByAppId = new Map(admitCards.map((c) => [c.applicationId, c]));
    const applicantById = new Map(applicants.map((a) => [a.id, a]));
    const userById = new Map(users.map((u) => [u.id, u]));
    const marksByAppId = new Map(marks.map((m) => [m.applicationId, m]));

    const search = (filters.search ?? '').trim().toLowerCase();
    const statusFilter = filters.status ?? 'ALL';

    let entered = 0;
    let absent = 0;
    let missing = 0;
    const allRows: MarksEntryRow[] = [];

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

      if (entryStatus === 'MISSING') missing += 1;
      else if (entryStatus === 'ABSENT') absent += 1;
      else entered += 1;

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

      allRows.push(row);
    }

    allRows.sort((a, b) =>
      a.rollNumber.localeCompare(b.rollNumber, undefined, { numeric: true })
    );

    const page = Math.max(1, filters.page ?? 1);
    const limit = Math.min(100, Math.max(1, filters.limit ?? 50));
    const offset = (page - 1) * limit;

    return {
      rows: allRows.slice(offset, offset + limit),
      total: allRows.length,
      page,
      limit,
      summary: {
        programId,
        eligible: entered + absent + missing,
        entered,
        absent,
        missing,
        isPublished: results.some((r) => r.isPublished),
      },
    };
  },

  async getEntrySummary(
    repos: ServerRepositories,
    programId: string
  ): Promise<MarksEntrySummary> {
    const program = await repos.programs.getById(programId);
    if (!program) {
      throw notFound('Selected admission unit was not found.');
    }

    const [applications, admitCards, marks, results] = await Promise.all([
      repos.applications.find(
        (a) => a.programId === programId && isMarksEligibleStatus(a.status)
      ),
      repos.admitCards.list(),
      repos.examMarks.find((m) => m.programId === programId),
      repos.results.find((r) => r.programId === programId),
    ]);

    const cardAppIds = new Set(admitCards.map((c) => c.applicationId));
    const eligibleApps = applications.filter((a) => cardAppIds.has(a.id));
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

    return {
      programId,
      eligible: eligibleApps.length,
      entered,
      absent,
      missing,
      isPublished: results.some((r) => r.isPublished),
    };
  },

  async saveMarks(
    repos: ServerRepositories,
    programId: string,
    rollNumber: string,
    sectionMarks: Record<string, unknown>,
    adminUserId: string
  ): Promise<ExamMarks> {
    const lockKey = `results:program:${programId}`;

    return withTransactionLock(lockKey, async () => {
      return repos.store.withSnapshotRollback(
        ['examMarks', 'meritLists'],
        async () => {
          const program = await repos.programs.getById(programId);
          if (!program) {
            throw notFound('Selected admission unit was not found.');
          }

          const results = await repos.results.find((r) => r.programId === programId);
          if (results.some((r) => r.isPublished)) {
            throw conflict(
              'Results are already published for this unit. Use Correct Marks on the Results page to modify published marks.'
            );
          }

          const normalizedRoll = rollNumber.trim().toUpperCase();
          if (!normalizedRoll) {
            throw badRequest('Roll number is required.', 'VALIDATION_ERROR');
          }

          const [admitCards, applications, existingMarks, meritLists] =
            await Promise.all([
              repos.admitCards.list(),
              repos.applications.list(),
              repos.examMarks.find((m) => m.programId === programId),
              repos.meritLists.find((ml) => ml.programId === programId),
            ]);

          const appById = new Map(applications.map((a) => [a.id, a]));
          const matchingCard = admitCards.find(
            (c) => c.rollNumber.trim().toUpperCase() === normalizedRoll
          );
          if (!matchingCard) {
            throw badRequest(`Unknown roll number "${rollNumber}".`, 'VALIDATION_ERROR');
          }

          const app = appById.get(matchingCard.applicationId);
          if (!app || app.programId !== programId) {
            throw badRequest(
              `Roll "${rollNumber}" belongs to another unit and cannot be entered here.`,
              'VALIDATION_ERROR'
            );
          }
          if (app.status !== 'SEAT_ASSIGNED') {
            throw badRequest(
              `Roll "${rollNumber}" is not eligible for marks entry yet (application status must be Seat Assigned).`,
              'VALIDATION_ERROR'
            );
          }

          const parsed = validateAndParseSectionScores(sectionMarks, program);
          if (!parsed.valid) {
            throw badRequest(parsed.error ?? 'Invalid section marks.', 'VALIDATION_ERROR');
          }

          const existingEntry = existingMarks.find(
            (m) => m.applicationId === app.id
          );
          const now = new Date().toISOString();

          let saved: ExamMarks;
          if (existingEntry) {
            saved = await repos.examMarks.update(existingEntry.id, {
              rollNumber: matchingCard.rollNumber,
              sectionScores: parsed.scores,
              totalMarks: parsed.total,
              isAbsent: false,
              enteredByAdminId: adminUserId,
              updatedAt: now,
            });
          } else {
            const record: ExamMarks = {
              id: `marks_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`,
              applicationId: app.id,
              applicantId: app.applicantId,
              programId,
              rollNumber: matchingCard.rollNumber,
              sectionScores: parsed.scores,
              totalMarks: parsed.total,
              isAbsent: false,
              enteredByAdminId: adminUserId,
              updatedAt: now,
              ...(app.isDemo ? { isDemo: true } : {}),
            };
            saved = await repos.examMarks.insert(record);
          }

          if (meritLists.length > 0) {
            await repos.meritLists.update(meritLists[0].id, {
              marksUpdatedAt: now,
            });
          }

          return saved;
        }
      );
    });
  },

  async markAbsent(
    repos: ServerRepositories,
    programId: string,
    rollNumber: string,
    adminUserId: string
  ): Promise<ExamMarks> {
    const lockKey = `results:program:${programId}`;

    return withTransactionLock(lockKey, async () => {
      return repos.store.withSnapshotRollback(
        ['examMarks', 'meritLists'],
        async () => {
          const program = await repos.programs.getById(programId);
          if (!program) {
            throw notFound('Selected admission unit was not found.');
          }

          const results = await repos.results.find((r) => r.programId === programId);
          if (results.some((r) => r.isPublished)) {
            throw conflict(
              'Results are already published for this unit. Unpublish results before marking absent.'
            );
          }

          const normalizedRoll = rollNumber.trim().toUpperCase();
          if (!normalizedRoll) {
            throw badRequest('Roll number is required.', 'VALIDATION_ERROR');
          }

          const [admitCards, applications, existingMarks, meritLists] =
            await Promise.all([
              repos.admitCards.list(),
              repos.applications.list(),
              repos.examMarks.find((m) => m.programId === programId),
              repos.meritLists.find((ml) => ml.programId === programId),
            ]);

          const appById = new Map(applications.map((a) => [a.id, a]));
          const matchingCard = admitCards.find(
            (c) => c.rollNumber.trim().toUpperCase() === normalizedRoll
          );
          if (!matchingCard) {
            throw badRequest(`Unknown roll number "${rollNumber}".`, 'VALIDATION_ERROR');
          }

          const app = appById.get(matchingCard.applicationId);
          if (!app || app.programId !== programId) {
            throw badRequest(
              `Roll "${rollNumber}" belongs to another unit.`,
              'VALIDATION_ERROR'
            );
          }
          if (app.status !== 'SEAT_ASSIGNED') {
            throw badRequest(
              `Roll "${rollNumber}" is not in Seat Assigned status.`,
              'VALIDATION_ERROR'
            );
          }

          const existingEntry = existingMarks.find(
            (m) => m.applicationId === app.id
          );
          const now = new Date().toISOString();

          let saved: ExamMarks;
          if (existingEntry) {
            saved = await repos.examMarks.update(existingEntry.id, {
              rollNumber: matchingCard.rollNumber,
              sectionScores: {},
              totalMarks: 0,
              isAbsent: true,
              enteredByAdminId: adminUserId,
              updatedAt: now,
            });
          } else {
            const record: ExamMarks = {
              id: `marks_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`,
              applicationId: app.id,
              applicantId: app.applicantId,
              programId,
              rollNumber: matchingCard.rollNumber,
              sectionScores: {},
              totalMarks: 0,
              isAbsent: true,
              enteredByAdminId: adminUserId,
              updatedAt: now,
              ...(app.isDemo ? { isDemo: true } : {}),
            };
            saved = await repos.examMarks.insert(record);
          }

          if (meritLists.length > 0) {
            await repos.meritLists.update(meritLists[0].id, {
              marksUpdatedAt: now,
            });
          }

          return saved;
        }
      );
    });
  },

  async importMarks(
    repos: ServerRepositories,
    programId: string,
    rows: BulkMarksImportRow[],
    adminUserId: string
  ): Promise<BulkMarksImportResult> {
    const lockKey = `results:program:${programId}`;

    return withTransactionLock(lockKey, async () => {
      return repos.store.withSnapshotRollback(
        ['examMarks', 'meritLists'],
        async () => {
          const program = await repos.programs.getById(programId);
          if (!program) {
            throw notFound('Selected admission unit was not found.');
          }

          const results = await repos.results.find((r) => r.programId === programId);
          if (results.some((r) => r.isPublished)) {
            throw conflict(
              'Results are already published for this unit. Use Correct Marks on the Results page.'
            );
          }

          if (!Array.isArray(rows) || rows.length === 0) {
            throw badRequest('No rows provided for import.', 'VALIDATION_ERROR', undefined, {
              errors: [
                {
                  rowNumber: 0,
                  rollNumber: '—',
                  message: 'No rows provided for import.',
                },
              ] satisfies MarksImportError[],
            });
          }

          const [admitCards, applications, existingMarks, meritLists] =
            await Promise.all([
              repos.admitCards.list(),
              repos.applications.list(),
              repos.examMarks.find((m) => m.programId === programId),
              repos.meritLists.find((ml) => ml.programId === programId),
            ]);

          const appById = new Map(applications.map((a) => [a.id, a]));
          const cardByRoll = new Map(
            admitCards.map((c) => [c.rollNumber.trim().toUpperCase(), c])
          );

          const seenRolls = new Map<string, number>();
          const errors: MarksImportError[] = [];
          const prepared: Array<{
            app: Application;
            card: (typeof admitCards)[number];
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

          // All-valid-or-nothing: return HTTP 400 with full row error report and save nothing
          if (errors.length > 0) {
            throw badRequest(
              `Bulk import rejected: ${errors.length} row error(s) found. No marks were saved.`,
              'VALIDATION_ERROR',
              undefined,
              { errors }
            );
          }

          const existingByAppId = new Map(
            existingMarks.map((m) => [m.applicationId, m])
          );
          const now = new Date().toISOString();

          for (const item of prepared) {
            const prev = existingByAppId.get(item.app.id);
            if (prev) {
              await repos.examMarks.update(prev.id, {
                rollNumber: item.card.rollNumber,
                sectionScores: item.scores,
                totalMarks: item.total,
                isAbsent: item.isAbsent,
                enteredByAdminId: adminUserId,
                updatedAt: now,
              });
            } else {
              const record: ExamMarks = {
                id: `marks_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`,
                applicationId: item.app.id,
                applicantId: item.app.applicantId,
                programId,
                rollNumber: item.card.rollNumber,
                sectionScores: item.scores,
                totalMarks: item.total,
                isAbsent: item.isAbsent,
                enteredByAdminId: adminUserId,
                updatedAt: now,
                ...(item.app.isDemo ? { isDemo: true } : {}),
              };
              await repos.examMarks.insert(record);
            }
          }

          if (meritLists.length > 0) {
            await repos.meritLists.update(meritLists[0].id, {
              marksUpdatedAt: now,
            });
          }

          return {
            success: true,
            importedCount: prepared.length,
            errors: [],
          };
        }
      );
    });
  },
};
