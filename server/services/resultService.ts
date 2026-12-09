import crypto from 'node:crypto';
import {
  MIN_MARKS_CORRECTION_REASON_LENGTH,
  MIN_RESULT_UNPUBLISH_REASON_LENGTH,
  MIN_TIE_RESOLUTION_REASON_LENGTH,
  RESULT_PROTOTYPE_NOTE,
  computeConfigSignature,
  normalizeResultConfig,
} from '../../src/data/resultRules.ts';
import type {
  AdmitCard,
  Application,
  AuditLog,
  MeritList,
  Notification,
  Program,
  PublicProgram,
  ResolvedTieGroupDecision,
  Result,
} from '../../src/data/types.ts';
import {
  calculateResults,
  type TieGroupSummary,
} from '../../src/services/resultCalculator.ts';
import type {
  AdminResultRow,
  ApplicantResultView,
  ProgramResultStatus,
  ResultListFilters,
  TieGroupDetail,
} from '../../src/services/resultService.ts';
import type { ServerRepositories } from '../repositories/index.ts';
import { badRequest, conflict, notFound } from '../utils/AppError.ts';
import { withTransactionLock } from '../utils/mutex.ts';
import { toPublicProgram } from './programService.ts';

export interface ServerResultListFilters extends ResultListFilters {
  page?: number;
  limit?: number;
}

export interface ServerApplicantResultResponse {
  published: boolean;
  state: ApplicantResultView['state'];
  application: Application | null;
  program: PublicProgram | null;
  admitCard: AdmitCard | null;
  examDate: string | null;
  result: ApplicantResultView['result'];
}

function roundTwoDecimals(value: number): number {
  return Math.round(value * 100) / 100;
}

function isResultEligibleStatus(status: Application['status']): boolean {
  return status === 'SEAT_ASSIGNED' || status === 'RESULT_PUBLISHED';
}

function escapeCsvCellSafe(value: string | number): string {
  let str = String(value ?? '');
  // Neutralize spreadsheet formula prefixes (=, +, -, @, tab, CR) on non-numeric strings
  if (typeof value !== 'number' && /^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\n\r']/.test(str) && str.startsWith("'")) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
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

async function evaluateProgramStatus(
  repos: ServerRepositories,
  program: Program
): Promise<ProgramResultStatus> {
  const [
    applications,
    admitCards,
    marks,
    results,
    meritLists,
    applicants,
    users,
    records,
  ] = await Promise.all([
    repos.applications.find(
      (a) => a.programId === program.id && isResultEligibleStatus(a.status)
    ),
    repos.admitCards.list(),
    repos.examMarks.find((m) => m.programId === program.id),
    repos.results.find((r) => r.programId === program.id),
    repos.meritLists.find((ml) => ml.programId === program.id),
    repos.applicants.list(),
    repos.users.list(),
    repos.academicRecords.list(),
  ]);

  const cardByAppId = new Map(admitCards.map((c) => [c.applicationId, c]));
  const eligibleApps = applications.filter((a) => cardByAppId.has(a.id));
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

  const meritList = meritLists[0] ?? null;
  const isCalculated = results.length > 0 && meritList !== null;
  const currentConfigSig = computeConfigSignature(program.resultConfig);
  const configMismatch = Boolean(
    isCalculated &&
      meritList?.configSignature &&
      meritList.configSignature !== currentConfigSig
  );
  const marksChangedSinceCalc = Boolean(
    isCalculated &&
      meritList?.marksUpdatedAt &&
      meritList.generatedAt &&
      meritList.marksUpdatedAt >= meritList.generatedAt
  );
  const countMismatch = Boolean(isCalculated && results.length !== eligibleApps.length);
  const isOutdated = configMismatch || marksChangedSinceCalc || countMismatch;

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
    calculationBlockedReasons.push(
      'Results are already published. Unpublish results first.'
    );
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

async function queryAdminResultRows(
  repos: ServerRepositories,
  programId: string,
  filters: ResultListFilters = {}
): Promise<AdminResultRow[]> {
  const program = await repos.programs.getById(programId);
  if (!program) {
    throw notFound('Selected admission unit was not found.');
  }

  const [results, applications, applicants, users, admitCards, marks, records] =
    await Promise.all([
      repos.results.find((r) => r.programId === programId),
      repos.applications.list(),
      repos.applicants.list(),
      repos.users.list(),
      repos.admitCards.list(),
      repos.examMarks.find((m) => m.programId === programId),
      repos.academicRecords.list(),
    ]);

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
}

export const serverResultService = {
  async getResultStatus(
    repos: ServerRepositories,
    programId: string
  ): Promise<ProgramResultStatus> {
    const program = await repos.programs.getById(programId);
    if (!program) {
      throw notFound('Selected admission unit was not found.');
    }
    return evaluateProgramStatus(repos, program);
  },

  async calculateResults(
    repos: ServerRepositories,
    programId: string,
    adminUserId: string
  ): Promise<{
    programId: string;
    resultsCount: number;
    rankedPassCount: number;
    unresolvedTieCount: number;
  }> {
    const lockKey = `results:program:${programId}`;

    return withTransactionLock(lockKey, async () => {
      return repos.store.withSnapshotRollback(
        ['results', 'meritLists', 'auditLogs'],
        async () => {
          const program = await repos.programs.getById(programId);
          if (!program) {
            throw notFound('Selected admission unit was not found.');
          }

          const status = await evaluateProgramStatus(repos, program);
          if (status.isPublished) {
            throw conflict(
              'Results are already published. Unpublish results first.'
            );
          }
          if (status.eligibleCount === 0) {
            throw badRequest(
              'No Seat Assigned applicants found in this unit.',
              'VALIDATION_ERROR'
            );
          }
          if (status.missingCount > 0) {
            throw badRequest(
              `Cannot calculate results: missing marks for roll(s) ${status.missingRolls.join(', ')}.`,
              'MISSING_MARKS',
              undefined,
              { missingRolls: status.missingRolls }
            );
          }

          const [applications, admitCards, records, marks, existingMeritLists, existingResults] =
            await Promise.all([
              repos.applications.find(
                (a) => a.programId === programId && isResultEligibleStatus(a.status)
              ),
              repos.admitCards.list(),
              repos.academicRecords.list(),
              repos.examMarks.find((m) => m.programId === programId),
              repos.meritLists.find((ml) => ml.programId === programId),
              repos.results.find((r) => r.programId === programId),
            ]);

          const cardByAppId = new Map(admitCards.map((c) => [c.applicationId, c]));
          const recordByApplicantId = new Map(records.map((r) => [r.applicantId, r]));
          const markByAppId = new Map(marks.map((m) => [m.applicationId, m]));
          const existingMl = existingMeritLists[0];
          const appById = new Map(applications.map((a) => [a.id, a]));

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
          const isDemoProgram =
            applications.length > 0 && applications.every((a) => a.isDemo);

          const existingByAppId = new Map(
            existingResults.map((r) => [r.applicationId, r])
          );
          const nextAppIds = new Set(calcOutput.rows.map((r) => r.applicationId));

          for (const stale of existingResults) {
            if (!nextAppIds.has(stale.applicationId)) {
              await repos.results.remove(stale.id);
            }
          }

          for (const row of calcOutput.rows) {
            const prev = existingByAppId.get(row.applicationId);
            const mark = markByAppId.get(row.applicationId)!;
            const app = appById.get(row.applicationId);

            if (prev) {
              await repos.results.update(prev.id, (curr) => {
                const updated: Result = {
                  ...curr,
                  applicantId: row.applicantId,
                  applicationId: row.applicationId,
                  programId,
                  examMarksId: mark.id,
                  totalMarks: row.totalMarks,
                  percentage: row.percentage,
                  passStatus: row.passStatus,
                  meritPosition: row.meritPosition,
                  tieStatus: row.tieStatus,
                  tieGroupId: row.tieGroupId,
                  isPublished: false,
                };
                if (row.grade !== undefined) updated.grade = row.grade;
                else delete updated.grade;
                if (row.gpa !== undefined) updated.gpa = row.gpa;
                else delete updated.gpa;
                delete updated.publishedAt;
                return updated;
              });
            } else {
              const record: Result = {
                id: `res_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`,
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
              await repos.results.insert(record);
            }
          }

          // Keep only resolved tie decisions whose exact tied group membership still exists
          const activeTieGroupIds = new Set(
            calcOutput.tieGroups.map((g: TieGroupSummary) => g.groupId)
          );
          const preservedTieGroups: Record<string, ResolvedTieGroupDecision> = {};
          if (existingMl?.resolvedTieGroups) {
            for (const [gid, decision] of Object.entries(
              existingMl.resolvedTieGroups
            )) {
              if (activeTieGroupIds.has(gid)) {
                preservedTieGroups[gid] = decision;
              }
            }
          }

          const configSignature = computeConfigSignature(program.resultConfig);

          if (existingMl) {
            await repos.meritLists.update(existingMl.id, (curr) => {
              const updated: MeritList = {
                ...curr,
                generatedAt: now,
                isPublished: false,
                entriesCount: calcOutput.rankedPassCount,
                configSignature,
                isUpdatedAfterPublish: false,
                resolvedTieGroups: preservedTieGroups,
              };
              delete updated.marksUpdatedAt;
              return updated;
            });
          } else {
            const newMl: MeritList = {
              id: `ml_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`,
              cycleId: program.cycleId,
              programId,
              generatedAt: now,
              isPublished: false,
              entriesCount: calcOutput.rankedPassCount,
              configSignature,
              isUpdatedAfterPublish: false,
              resolvedTieGroups: preservedTieGroups,
              ...(isDemoProgram ? { isDemo: true } : {}),
            };
            await repos.meritLists.insert(newMl);
          }

          const auditEntry: AuditLog = {
            id: `audit_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`,
            actorUserId: adminUserId,
            entityType: 'RESULT',
            entityId: programId,
            action: 'CALCULATE_RESULTS',
            reason: `Calculated results for Unit ${program.unitCode} (${calcOutput.rows.length} applicants, ${calcOutput.rankedPassCount} PASS, ${calcOutput.unresolvedTieCount} unresolved ties).`,
            beforeSnapshot: JSON.stringify({
              existingCount: existingResults.length,
            }),
            afterSnapshot: JSON.stringify({
              calculatedCount: calcOutput.rows.length,
              rankedPassCount: calcOutput.rankedPassCount,
              unresolvedTieCount: calcOutput.unresolvedTieCount,
            }),
            createdAt: now,
          };
          await repos.auditLogs.insert(auditEntry);

          return {
            programId,
            resultsCount: calcOutput.rows.length,
            rankedPassCount: calcOutput.rankedPassCount,
            unresolvedTieCount: calcOutput.unresolvedTieCount,
          };
        }
      );
    });
  },

  async listResults(
    repos: ServerRepositories,
    programId: string,
    filters: ServerResultListFilters = {}
  ): Promise<{
    results: AdminResultRow[];
    rows: AdminResultRow[];
    total: number;
    page: number;
    limit: number;
  }> {
    const allRows = await queryAdminResultRows(repos, programId, filters);
    const page = Math.max(1, filters.page ?? 1);
    const limit = Math.min(100, Math.max(1, filters.limit ?? 50));
    const offset = (page - 1) * limit;
    const paged = allRows.slice(offset, offset + limit);

    return {
      results: paged,
      rows: paged,
      total: allRows.length,
      page,
      limit,
    };
  },

  async getMeritList(
    repos: ServerRepositories,
    programId: string
  ): Promise<{ meritList: MeritList | null; entries: AdminResultRow[] }> {
    const program = await repos.programs.getById(programId);
    if (!program) {
      throw notFound('Selected admission unit was not found.');
    }

    const [meritLists, passRows] = await Promise.all([
      repos.meritLists.find((ml) => ml.programId === programId),
      queryAdminResultRows(repos, programId, { passStatus: 'PASS' }),
    ]);

    return {
      meritList: meritLists[0] ?? null,
      entries: passRows,
    };
  },

  async resolveTie(
    repos: ServerRepositories,
    programId: string,
    groupId: string,
    orderedApplicationIds: string[],
    reason: string,
    adminUserId: string
  ): Promise<void> {
    const trimmedReason = reason.trim();
    if (trimmedReason.length < MIN_TIE_RESOLUTION_REASON_LENGTH) {
      throw badRequest(
        `Reason must be at least ${MIN_TIE_RESOLUTION_REASON_LENGTH} characters.`,
        'VALIDATION_ERROR',
        {
          reason: `Reason must be at least ${MIN_TIE_RESOLUTION_REASON_LENGTH} characters.`,
        }
      );
    }

    const lockKey = `results:program:${programId}`;

    return withTransactionLock(lockKey, async () => {
      return repos.store.withSnapshotRollback(
        ['results', 'meritLists', 'auditLogs'],
        async () => {
          const program = await repos.programs.getById(programId);
          if (!program) {
            throw notFound('Selected admission unit was not found.');
          }

          const programResults = await repos.results.find(
            (r) => r.programId === programId
          );
          if (programResults.some((r) => r.isPublished)) {
            throw conflict(
              'Cannot resolve ties after results are published. Unpublish first.'
            );
          }

          const targetGroupResults = programResults.filter(
            (r) => r.tieGroupId === groupId
          );
          if (targetGroupResults.length < 2) {
            throw notFound('Tie group not found in calculated results.');
          }

          const expectedIds = targetGroupResults.map((r) => r.applicationId);
          const uniqueOrdered = Array.from(new Set(orderedApplicationIds));
          if (
            uniqueOrdered.length !== orderedApplicationIds.length ||
            uniqueOrdered.length !== expectedIds.length ||
            !expectedIds.every((id) => uniqueOrdered.includes(id))
          ) {
            throw badRequest(
              'Ordered applicant list must include each tied applicant in the group exactly once.',
              'VALIDATION_ERROR'
            );
          }

          const meritLists = await repos.meritLists.find(
            (ml) => ml.programId === programId
          );
          const existingMl = meritLists[0];
          if (!existingMl) {
            throw badRequest('Merit list has not been generated yet.', 'VALIDATION_ERROR');
          }

          const now = new Date().toISOString();
          const nextResolvedGroups: Record<string, ResolvedTieGroupDecision> = {
            ...(existingMl.resolvedTieGroups ?? {}),
            [groupId]: {
              orderedApplicationIds: uniqueOrdered,
              reason: trimmedReason,
              resolvedByAdminId: adminUserId,
              resolvedAt: now,
            },
          };

          const resolvedMap: Record<string, string[]> = {};
          for (const [gid, dec] of Object.entries(nextResolvedGroups)) {
            resolvedMap[gid] = dec.orderedApplicationIds;
          }

          const [applications, admitCards, records, marks] = await Promise.all([
            repos.applications.find(
              (a) => a.programId === programId && isResultEligibleStatus(a.status)
            ),
            repos.admitCards.list(),
            repos.academicRecords.list(),
            repos.examMarks.find((m) => m.programId === programId),
          ]);

          const cardByAppId = new Map(admitCards.map((c) => [c.applicationId, c]));
          const recordByApplicantId = new Map(records.map((r) => [r.applicantId, r]));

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

          const existingByAppId = new Map(
            programResults.map((r) => [r.applicationId, r])
          );
          for (const row of calcOutput.rows) {
            const prev = existingByAppId.get(row.applicationId);
            if (!prev) continue;
            await repos.results.update(prev.id, (curr) => ({
              ...curr,
              totalMarks: row.totalMarks,
              percentage: row.percentage,
              ...(row.grade !== undefined ? { grade: row.grade } : {}),
              ...(row.gpa !== undefined ? { gpa: row.gpa } : {}),
              passStatus: row.passStatus,
              meritPosition: row.meritPosition,
              tieStatus: row.tieStatus,
              tieGroupId: row.tieGroupId,
            }));
          }

          await repos.meritLists.update(existingMl.id, {
            resolvedTieGroups: nextResolvedGroups,
          });

          const auditEntry: AuditLog = {
            id: `audit_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`,
            actorUserId: adminUserId,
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
          await repos.auditLogs.insert(auditEntry);
        }
      );
    });
  },

  async publishResults(
    repos: ServerRepositories,
    programId: string,
    adminUserId: string
  ): Promise<{ programId: string; publishedCount: number }> {
    const lockKey = `results:program:${programId}`;

    return withTransactionLock(lockKey, async () => {
      return repos.store.withSnapshotRollback(
        ['results', 'meritLists', 'applications', 'notifications', 'auditLogs'],
        async () => {
          const program = await repos.programs.getById(programId);
          if (!program) {
            throw notFound('Selected admission unit was not found.');
          }

          const status = await evaluateProgramStatus(repos, program);
          if (status.isPublished) {
            throw conflict('Results are already published.');
          }
          if (!status.canPublish) {
            throw badRequest(
              status.publishBlockedReasons[0] ?? 'Results are not ready to publish.',
              'PUBLISH_BLOCKED',
              undefined,
              { reasons: status.publishBlockedReasons }
            );
          }

          const [programResults, applications, applicants, meritLists] =
            await Promise.all([
              repos.results.find((r) => r.programId === programId),
              repos.applications.find((a) => a.programId === programId),
              repos.applicants.list(),
              repos.meritLists.find((ml) => ml.programId === programId),
            ]);

          const applicantById = new Map(applicants.map((a) => [a.id, a]));
          const appById = new Map(applications.map((a) => [a.id, a]));
          const now = new Date().toISOString();

          for (const res of programResults) {
            await repos.results.update(res.id, {
              isPublished: true,
              publishedAt: now,
            });

            const app = appById.get(res.applicationId);
            if (app && app.status !== 'RESULT_PUBLISHED') {
              await repos.applications.update(app.id, {
                status: 'RESULT_PUBLISHED',
                updatedAt: now,
              });
            }

            const applicant = applicantById.get(res.applicantId);
            if (applicant) {
              const notif: Notification = {
                id: `notif_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`,
                userId: applicant.userId,
                title: 'Your result is published',
                message: `Official admission test results for ${program.name} (Unit ${program.unitCode}) are now published. Visit the Result page to view your score and status.`,
                isRead: false,
                createdAt: now,
              };
              await repos.notifications.insert(notif);
            }
          }

          for (const ml of meritLists) {
            await repos.meritLists.update(ml.id, { isPublished: true });
          }

          const auditEntry: AuditLog = {
            id: `audit_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`,
            actorUserId: adminUserId,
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
          await repos.auditLogs.insert(auditEntry);

          return {
            programId,
            publishedCount: programResults.length,
          };
        }
      );
    });
  },

  async unpublishResults(
    repos: ServerRepositories,
    programId: string,
    adminUserId: string,
    reason: string
  ): Promise<{ programId: string; unpublishedCount: number }> {
    const trimmedReason = reason.trim();
    if (trimmedReason.length < MIN_RESULT_UNPUBLISH_REASON_LENGTH) {
      throw badRequest(
        `Reason must be at least ${MIN_RESULT_UNPUBLISH_REASON_LENGTH} characters.`,
        'VALIDATION_ERROR',
        {
          reason: `Reason must be at least ${MIN_RESULT_UNPUBLISH_REASON_LENGTH} characters.`,
        }
      );
    }

    const lockKey = `results:program:${programId}`;

    return withTransactionLock(lockKey, async () => {
      return repos.store.withSnapshotRollback(
        ['results', 'meritLists', 'applications', 'auditLogs'],
        async () => {
          const program = await repos.programs.getById(programId);
          if (!program) {
            throw notFound('Selected admission unit was not found.');
          }

          const [programResults, applications, meritLists] = await Promise.all([
            repos.results.find((r) => r.programId === programId),
            repos.applications.find((a) => a.programId === programId),
            repos.meritLists.find((ml) => ml.programId === programId),
          ]);

          if (
            programResults.length === 0 ||
            !programResults.some((r) => r.isPublished)
          ) {
            throw conflict('No published results found for this unit.');
          }

          const appById = new Map(applications.map((a) => [a.id, a]));
          const now = new Date().toISOString();

          for (const res of programResults) {
            await repos.results.update(res.id, (curr) => {
              const copy = { ...curr, isPublished: false };
              delete copy.publishedAt;
              return copy;
            });

            const app = appById.get(res.applicationId);
            if (app && app.status === 'RESULT_PUBLISHED') {
              await repos.applications.update(app.id, {
                status: 'SEAT_ASSIGNED',
                updatedAt: now,
              });
            }
          }

          for (const ml of meritLists) {
            await repos.meritLists.update(ml.id, { isPublished: false });
          }

          const auditEntry: AuditLog = {
            id: `audit_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`,
            actorUserId: adminUserId,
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
          await repos.auditLogs.insert(auditEntry);

          return {
            programId,
            unpublishedCount: programResults.length,
          };
        }
      );
    });
  },

  async correctMarks(
    repos: ServerRepositories,
    programId: string,
    rollNumber: string,
    sectionScoresInput: Record<string, unknown>,
    reason: string,
    adminUserId: string
  ): Promise<{
    correctedRoll: string;
    affectedApplicantsCount: number;
    unresolvedTieCount: number;
  }> {
    const trimmedReason = reason.trim();
    if (trimmedReason.length < MIN_MARKS_CORRECTION_REASON_LENGTH) {
      throw badRequest(
        `Reason must be at least ${MIN_MARKS_CORRECTION_REASON_LENGTH} characters.`,
        'VALIDATION_ERROR',
        {
          reason: `Reason must be at least ${MIN_MARKS_CORRECTION_REASON_LENGTH} characters.`,
        }
      );
    }

    const lockKey = `results:program:${programId}`;

    return withTransactionLock(lockKey, async () => {
      return repos.store.withSnapshotRollback(
        ['examMarks', 'results', 'meritLists', 'notifications', 'auditLogs'],
        async () => {
          const program = await repos.programs.getById(programId);
          if (!program) {
            throw notFound('Selected admission unit was not found.');
          }

          const [
            programResults,
            admitCards,
            applications,
            programMarks,
            records,
            meritLists,
            applicants,
          ] = await Promise.all([
            repos.results.find((r) => r.programId === programId),
            repos.admitCards.list(),
            repos.applications.find((a) => a.programId === programId),
            repos.examMarks.find((m) => m.programId === programId),
            repos.academicRecords.list(),
            repos.meritLists.find((ml) => ml.programId === programId),
            repos.applicants.list(),
          ]);

          if (
            programResults.length === 0 ||
            !programResults.some((r) => r.isPublished)
          ) {
            throw conflict(
              'Correct Marks is only for published results. Edit marks directly on Marks Entry before publishing.'
            );
          }

          const normRoll = rollNumber.trim().toUpperCase();
          const card = admitCards.find(
            (c) => c.rollNumber.trim().toUpperCase() === normRoll
          );
          if (!card) {
            throw badRequest(`Unknown roll number "${rollNumber}".`, 'VALIDATION_ERROR');
          }

          const app = applications.find((a) => a.id === card.applicationId);
          if (!app) {
            throw badRequest(
              `Roll "${rollNumber}" does not belong to Unit ${program.unitCode}.`,
              'VALIDATION_ERROR'
            );
          }

          const existingResult = programResults.find(
            (r) => r.applicationId === app.id
          );
          if (!existingResult) {
            throw badRequest(
              `No published result found for roll "${rollNumber}".`,
              'VALIDATION_ERROR'
            );
          }

          const config = normalizeResultConfig(program.resultConfig);
          const parsedScores: Record<string, number> = {};
          let newTotal = 0;

          for (const sec of config.marksDistribution.sections) {
            const rawVal = sectionScoresInput?.[sec.name];
            if (
              rawVal === undefined ||
              rawVal === null ||
              typeof rawVal === 'boolean' ||
              String(rawVal).trim() === ''
            ) {
              throw badRequest(
                `Marks for "${sec.name}" must be between 0 and ${sec.maxMarks}.`,
                'VALIDATION_ERROR'
              );
            }
            const num = typeof rawVal === 'number' ? rawVal : Number(String(rawVal).trim());
            if (!Number.isFinite(num) || num < 0 || num > sec.maxMarks) {
              throw badRequest(
                `Marks for "${sec.name}" must be between 0 and ${sec.maxMarks}.`,
                'VALIDATION_ERROR'
              );
            }
            const rounded = roundTwoDecimals(num);
            parsedScores[sec.name] = rounded;
            newTotal += rounded;
          }
          newTotal = roundTwoDecimals(newTotal);

          const oldMark = programMarks.find((m) => m.applicationId === app.id);
          const now = new Date().toISOString();

          let updatedMark;
          if (oldMark) {
            updatedMark = await repos.examMarks.update(oldMark.id, {
              rollNumber: card.rollNumber,
              sectionScores: parsedScores,
              totalMarks: newTotal,
              isAbsent: false,
              enteredByAdminId: adminUserId,
              updatedAt: now,
            });
          } else {
            updatedMark = await repos.examMarks.insert({
              id: `marks_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`,
              applicationId: app.id,
              applicantId: app.applicantId,
              programId,
              rollNumber: card.rollNumber,
              sectionScores: parsedScores,
              totalMarks: newTotal,
              isAbsent: false,
              enteredByAdminId: adminUserId,
              updatedAt: now,
              ...(app.isDemo ? { isDemo: true } : {}),
            });
          }

          const nextProgramMarks = oldMark
            ? programMarks.map((m) => (m.id === oldMark.id ? updatedMark : m))
            : [...programMarks, updatedMark];

          const eligibleApps = applications.filter((a) =>
            isResultEligibleStatus(a.status)
          );
          const cardByAppId = new Map(admitCards.map((c) => [c.applicationId, c]));
          const recordByApplicantId = new Map(
            records.map((r) => [r.applicantId, r])
          );
          const markByAppId = new Map(
            nextProgramMarks.map((m) => [m.applicationId, m])
          );

          const existingMl = meritLists[0];
          const resolvedMap = buildResolvedMapFromMeritList(existingMl);

          const calcOutput = calculateResults(
            eligibleApps.map((a) => ({
              applicationId: a.id,
              applicantId: a.applicantId,
              rollNumber: cardByAppId.get(a.id)?.rollNumber ?? a.applicationNo,
              sscGpa: recordByApplicantId.get(a.applicantId)?.sscGpa ?? 0,
              hscGpa: recordByApplicantId.get(a.applicantId)?.hscGpa ?? 0,
            })),
            nextProgramMarks.map((m) => ({
              applicationId: m.applicationId,
              isAbsent: Boolean(m.isAbsent),
              sectionScores: m.sectionScores,
            })),
            program.resultConfig,
            resolvedMap
          );

          const prevResultByAppId = new Map(
            programResults.map((r) => [r.applicationId, r])
          );
          const applicantById = new Map(applicants.map((a) => [a.id, a]));
          const publishedTimestamp = existingResult.publishedAt ?? now;

          let affectedApplicantsCount = 0;
          let newTargetResult: Result | null = null;

          for (const row of calcOutput.rows) {
            const prevRes = prevResultByAppId.get(row.applicationId);
            const mark = markByAppId.get(row.applicationId)!;

            const changed =
              !prevRes ||
              prevRes.totalMarks !== row.totalMarks ||
              prevRes.passStatus !== row.passStatus ||
              prevRes.grade !== row.grade ||
              prevRes.gpa !== row.gpa ||
              prevRes.meritPosition !== row.meritPosition ||
              prevRes.tieStatus !== row.tieStatus;

            let updatedRes: Result;
            if (prevRes) {
              updatedRes = await repos.results.update(prevRes.id, (curr) => {
                const next: Result = {
                  ...curr,
                  examMarksId: mark.id,
                  totalMarks: row.totalMarks,
                  percentage: row.percentage,
                  passStatus: row.passStatus,
                  meritPosition: row.meritPosition,
                  tieStatus: row.tieStatus,
                  tieGroupId: row.tieGroupId,
                  isPublished: true,
                  publishedAt: curr.publishedAt ?? publishedTimestamp,
                };
                if (row.grade !== undefined) next.grade = row.grade;
                else delete next.grade;
                if (row.gpa !== undefined) next.gpa = row.gpa;
                else delete next.gpa;
                return next;
              });
            } else {
              updatedRes = await repos.results.insert({
                id: `res_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`,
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
                publishedAt: publishedTimestamp,
              });
            }

            if (row.applicationId === app.id) {
              newTargetResult = updatedRes;
            }

            if (changed) {
              const applicant = applicantById.get(row.applicantId);
              if (applicant) {
                affectedApplicantsCount += 1;
                await repos.notifications.insert({
                  id: `notif_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`,
                  userId: applicant.userId,
                  title: 'Result updated after marks correction',
                  message: `Your published result for ${program.name} (Unit ${program.unitCode}) has been updated following an official marks correction.`,
                  isRead: false,
                  createdAt: now,
                });
              }
            }
          }

          if (existingMl) {
            await repos.meritLists.update(existingMl.id, {
              entriesCount: calcOutput.rankedPassCount,
              isUpdatedAfterPublish: true,
            });
          }

          const auditEntry: AuditLog = {
            id: `audit_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`,
            actorUserId: adminUserId,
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
              affectedApplicantsCount,
            }),
            createdAt: now,
          };
          await repos.auditLogs.insert(auditEntry);

          return {
            correctedRoll: card.rollNumber,
            affectedApplicantsCount,
            unresolvedTieCount: calcOutput.unresolvedTieCount,
          };
        }
      );
    });
  },

  async listCorrectionAuditLogs(
    repos: ServerRepositories,
    programId: string
  ): Promise<AuditLog[]> {
    const program = await repos.programs.getById(programId);
    if (!program) {
      throw notFound('Selected admission unit was not found.');
    }

    const logs = await repos.auditLogs.find(
      (l) =>
        (l.entityId === programId || l.entityId.startsWith(`${programId}:`)) &&
        (l.entityType === 'RESULT' || l.entityType === 'RESULT_CONFIG')
    );

    return logs.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  },

  async exportResultsCsv(
    repos: ServerRepositories,
    programId: string,
    filters: ResultListFilters & { meritOnly?: boolean } = {}
  ): Promise<string> {
    const effectiveFilters: ResultListFilters = filters.meritOnly
      ? { ...filters, passStatus: 'PASS' }
      : filters;
    const rows = await queryAdminResultRows(repos, programId, effectiveFilters);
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
    const lines = [headers.map(escapeCsvCellSafe).join(',')];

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
          .map(escapeCsvCellSafe)
          .join(',')
      );
    }

    return lines.join('\n');
  },

  async getMyResult(
    repos: ServerRepositories,
    applicantId: string,
    applicationId?: string
  ): Promise<ServerApplicantResultResponse> {
    const applications = await repos.applications.find(
      (a) => a.applicantId === applicantId
    );
    if (applications.length === 0) {
      return {
        published: false,
        state: 'LOCKED',
        application: null,
        program: null,
        admitCard: null,
        examDate: null,
        result: null,
      };
    }

    const [allAdmitCards, allApplicantResults] = await Promise.all([
      repos.admitCards.find((c) => c.applicantId === applicantId),
      repos.results.find((r) => r.applicantId === applicantId),
    ]);

    const application = applicationId
      ? applications.find((a) => a.id === applicationId) ?? null
      : applications.find(
          (a) =>
            a.status === 'RESULT_PUBLISHED' &&
            allApplicantResults.some((r) => r.applicationId === a.id && r.isPublished)
        ) ??
        applications.find((a) => allAdmitCards.some((c) => c.applicationId === a.id)) ??
        applications[0];

    if (!application) {
      return {
        published: false,
        state: 'LOCKED',
        application: null,
        program: null,
        admitCard: null,
        examDate: null,
        result: null,
      };
    }

    const program = await repos.programs.getById(application.programId);
    const publicProgram = program ? toPublicProgram(program) : null;
    const admitCard = allAdmitCards.find((c) => c.applicationId === application.id) ?? null;
    const myResult = allApplicantResults.find((r) => r.applicationId === application.id);

    // Strict privacy: never reveal marks, total, grade, GPA, or rank before publish
    if (
      !myResult ||
      myResult.isPublished !== true ||
      application.status !== 'RESULT_PUBLISHED'
    ) {
      return {
        published: false,
        state: admitCard ? 'NOT_PUBLISHED' : 'LOCKED',
        application,
        program: publicProgram,
        admitCard,
        examDate: admitCard?.examDate ?? program?.examDate ?? null,
        result: null,
      };
    }

    if (!program) {
      throw notFound('Selected admission unit was not found.');
    }

    const [myMarksList, programResults] = await Promise.all([
      repos.examMarks.find((m) => m.applicationId === application.id),
      repos.results.find(
        (r) =>
          r.programId === program.id &&
          r.isPublished === true &&
          r.passStatus === 'PASS'
      ),
    ]);

    const config = normalizeResultConfig(program.resultConfig);
    const myMarks = myMarksList[0];

    const sectionMarks = config.marksDistribution.sections.map((sec) => ({
      name: sec.name,
      score:
        myResult.passStatus === 'ABSENT'
          ? 0
          : Number(myMarks?.sectionScores?.[sec.name] ?? 0),
      maxMarks: sec.maxMarks,
    }));

    const totalRankedCount = programResults.length;
    const showGradeScale =
      config.enableGpaScale && config.gradingScale.length > 0;
    const tiePendingReview = myResult.tieStatus === 'MANUAL_REVIEW_REQUIRED';

    return {
      published: true,
      state: 'PUBLISHED',
      application,
      program: publicProgram,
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
        totalRankedCount:
          myResult.passStatus === 'PASS' ? totalRankedCount : null,
        tiePendingReview,
        publishedAt: myResult.publishedAt ?? '',
        prototypeNote: RESULT_PROTOTYPE_NOTE,
      },
    };
  },

  async getMyResults(
    repos: ServerRepositories,
    applicantId: string
  ): Promise<ServerApplicantResultResponse[]> {
    const applications = await repos.applications.find(
      (a) => a.applicantId === applicantId
    );
    if (applications.length === 0) return [];
    return Promise.all(
      applications.map((app) => this.getMyResult(repos, applicantId, app.id))
    );
  },
};
