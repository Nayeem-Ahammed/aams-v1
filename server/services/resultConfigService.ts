import crypto from 'node:crypto';
import {
  MIN_RESULT_CONFIG_REASON_LENGTH,
  isSectionTieBreaker,
  makeDefaultResultConfig,
  normalizeResultConfig,
  normalizeTieBreakerKey,
  parseSectionTieBreakerName,
} from '../../src/data/resultRules.ts';
import type { AuditLog, Program, ResultConfig } from '../../src/data/types.ts';
import type {
  ProgramResultConfigState,
  ResultConfigValidation,
} from '../../src/services/resultConfigService.ts';
import type { ServerRepositories } from '../repositories/index.ts';
import { badRequest, conflict, notFound } from '../utils/AppError.ts';
import { withTransactionLock } from '../utils/mutex.ts';

export function validateResultConfigServer(
  rawConfig: ResultConfig
): ResultConfigValidation {
  const config = normalizeResultConfig(rawConfig);
  const errors: Record<string, string> = {};
  const sectionErrors: Record<number, string> = {};
  const gradeErrors: Record<number, string> = {};
  const warnings: string[] = [];

  const sections = config.marksDistribution.sections;
  if (sections.length === 0) {
    errors.sections = 'At least one marks distribution section is required.';
  }

  const seenSectionNames = new Set<string>();
  let computedTotal = 0;

  sections.forEach((sec, idx) => {
    const trimmed = String(sec.name ?? '').trim();
    const lower = trimmed.toLowerCase();
    const errs: string[] = [];

    if (!trimmed) {
      errs.push('Section name is required.');
    } else if (seenSectionNames.has(lower)) {
      errs.push(`Duplicate section name "${trimmed}".`);
    } else {
      seenSectionNames.add(lower);
    }

    if (
      typeof sec.maxMarks !== 'number' ||
      !Number.isFinite(sec.maxMarks) ||
      !Number.isInteger(sec.maxMarks) ||
      sec.maxMarks <= 0
    ) {
      errs.push('Max marks must be a positive integer.');
    } else {
      computedTotal += sec.maxMarks;
    }

    if (errs.length > 0) {
      sectionErrors[idx] = errs.join(' ');
    }
  });

  if (
    typeof config.passMark !== 'number' ||
    !Number.isFinite(config.passMark) ||
    config.passMark < 0 ||
    config.passMark > computedTotal
  ) {
    errors.passMark = `Pass mark must be between 0 and ${computedTotal}.`;
  }

  if (config.enableGpaScale && config.gradingScale.length > 0) {
    const scale = config.gradingScale;
    scale.forEach((row, idx) => {
      const rowErrs: string[] = [];
      if (!String(row.grade ?? '').trim()) {
        rowErrs.push('Grade label is required.');
      }
      if (
        typeof row.gpa !== 'number' ||
        !Number.isFinite(row.gpa) ||
        row.gpa < 0 ||
        row.gpa > 5
      ) {
        rowErrs.push('GPA must be between 0.00 and 5.00.');
      }
      if (
        typeof row.minMarks !== 'number' ||
        !Number.isFinite(row.minMarks) ||
        typeof row.maxMarks !== 'number' ||
        !Number.isFinite(row.maxMarks) ||
        row.minMarks < 0 ||
        row.maxMarks > computedTotal ||
        row.minMarks > row.maxMarks
      ) {
        rowErrs.push(`Marks range must be within 0..${computedTotal} with min <= max.`);
      }
      if (rowErrs.length > 0) {
        gradeErrors[idx] = rowErrs.join(' ');
      }
    });

    for (let i = 0; i < scale.length; i += 1) {
      for (let j = i + 1; j < scale.length; j += 1) {
        const a = scale[i];
        const b = scale[j];
        const overlaps = a.minMarks <= b.maxMarks && b.minMarks <= a.maxMarks;
        if (overlaps) {
          const msg = `Overlaps with row ${j + 1} (${b.minMarks}–${b.maxMarks}).`;
          gradeErrors[i] = gradeErrors[i] ? `${gradeErrors[i]} ${msg}` : msg;
          const msgOther = `Overlaps with row ${i + 1} (${a.minMarks}–${a.maxMarks}).`;
          gradeErrors[j] = gradeErrors[j] ? `${gradeErrors[j]} ${msgOther}` : msgOther;
          errors.gradingScale = 'Grading scale rows must not overlap.';
        }
      }
    }

    if (
      !errors.gradingScale &&
      Object.keys(gradeErrors).length === 0 &&
      computedTotal > 0
    ) {
      const sortedAsc = [...scale].sort((a, b) => a.minMarks - b.minMarks);
      let hasGap =
        sortedAsc[0].minMarks > 0 || sortedAsc[sortedAsc.length - 1].maxMarks < computedTotal;
      for (let i = 1; i < sortedAsc.length; i += 1) {
        if (sortedAsc[i].minMarks - sortedAsc[i - 1].maxMarks > 1) {
          hasGap = true;
          break;
        }
      }
      if (hasGap) {
        warnings.push(
          `Grading scale does not cover the full 0–${computedTotal} marks range without gaps; unmapped scores will show marks without a letter grade.`
        );
      }
    }
  }

  const seenTie = new Set<string>();
  const normalizedSectionNames = new Set(
    sections.map((s) => String(s.name ?? '').trim().toLowerCase()).filter(Boolean)
  );

  if (config.tieBreakers.length === 0) {
    errors.tieBreakers = 'Select at least one tie-breaking criterion (e.g. Total Marks).';
  } else {
    for (const rawKey of config.tieBreakers) {
      const key = normalizeTieBreakerKey(rawKey);
      const rawLower = String(key).trim().toLowerCase();
      if (rawLower === 'rollnumber' || rawLower === 'roll_number') {
        errors.tieBreakers = 'Roll number can never be used as a ranking criterion.';
        break;
      }
      if (seenTie.has(rawLower)) {
        errors.tieBreakers = 'Tie-breaking order must not contain duplicate criteria.';
        break;
      }
      seenTie.add(rawLower);

      if (key !== 'TOTAL_MARKS' && key !== 'HSC_GPA' && key !== 'SSC_GPA') {
        if (isSectionTieBreaker(key)) {
          const secName = parseSectionTieBreakerName(key);
          if (!secName || !normalizedSectionNames.has(secName.toLowerCase())) {
            errors.tieBreakers = `Tie-breaker references unknown section "${secName ?? key}".`;
            break;
          }
        } else {
          errors.tieBreakers = `Invalid tie-breaker criterion "${String(key)}".`;
          break;
        }
      }
    }
  }

  const valid =
    Object.keys(errors).length === 0 &&
    Object.keys(sectionErrors).length === 0 &&
    Object.keys(gradeErrors).length === 0;

  return {
    valid,
    computedTotal,
    errors,
    sectionErrors,
    gradeErrors,
    warnings,
  };
}

export const serverResultConfigService = {
  async getConfig(
    repos: ServerRepositories,
    programId: string
  ): Promise<ProgramResultConfigState & { warnings: string[] }> {
    const program = await repos.programs.getById(programId);
    if (!program) {
      throw notFound('Selected admission unit was not found.');
    }

    const [marks, results] = await Promise.all([
      repos.examMarks.find((m) => m.programId === programId),
      repos.results.find((r) => r.programId === programId),
    ]);

    const hasMarks = marks.length > 0;
    const hasPublishedResults = results.some((r) => r.isPublished);
    const normalized = normalizeResultConfig(program.resultConfig);
    const validation = validateResultConfigServer(normalized);

    return {
      program,
      config: normalized,
      hasMarks,
      hasPublishedResults,
      canEdit: !hasPublishedResults,
      requiresReason: !hasPublishedResults && hasMarks,
      warnings: validation.warnings,
    };
  },

  async saveConfig(
    repos: ServerRepositories,
    programId: string,
    rawConfig: ResultConfig,
    adminUserId: string,
    reason?: string
  ): Promise<{ program: Program; config: ResultConfig; warnings: string[] }> {
    const lockKey = `results:program:${programId}`;

    return withTransactionLock(lockKey, async () => {
      return repos.store.withSnapshotRollback(
        ['programs', 'meritLists', 'auditLogs'],
        async () => {
          const existing = await repos.programs.getById(programId);
          if (!existing) {
            throw notFound('Selected admission unit was not found.');
          }

          const results = await repos.results.find((r) => r.programId === programId);
          if (results.some((r) => r.isPublished)) {
            throw conflict(
              'Result configuration is locked after publication. Unpublish results first.'
            );
          }

          const normalized = normalizeResultConfig(rawConfig);
          const validation = validateResultConfigServer(normalized);
          if (!validation.valid) {
            const fieldErrors: Record<string, string> = { ...validation.errors };
            const firstSectionErr = Object.values(validation.sectionErrors)[0];
            if (firstSectionErr && !fieldErrors.sections) {
              fieldErrors.sections = firstSectionErr;
            }
            const firstGradeErr = Object.values(validation.gradeErrors)[0];
            if (firstGradeErr && !fieldErrors.gradingScale) {
              fieldErrors.gradingScale = firstGradeErr;
            }
            const firstMsg =
              Object.values(fieldErrors)[0] ?? 'Result configuration is invalid.';
            throw badRequest(firstMsg, 'VALIDATION_ERROR', fieldErrors);
          }

          const marks = await repos.examMarks.find((m) => m.programId === programId);
          const trimmedReason = (reason ?? '').trim();
          if (marks.length > 0 && trimmedReason.length < MIN_RESULT_CONFIG_REASON_LENGTH) {
            throw badRequest(
              `Marks already exist for this unit. A reason of at least ${MIN_RESULT_CONFIG_REASON_LENGTH} characters is required.`,
              'VALIDATION_ERROR',
              {
                reason: `Reason must be at least ${MIN_RESULT_CONFIG_REASON_LENGTH} characters.`,
              }
            );
          }

          const updatedProgram = await repos.programs.update(programId, {
            resultConfig: normalized,
          });

          const now = new Date().toISOString();

          // Mark any existing calculated MeritList outdated when marks exist and config is saved
          const existingMlList = await repos.meritLists.find(
            (ml) => ml.programId === programId
          );
          if (existingMlList.length > 0) {
            const existingMl = existingMlList[0];
            await repos.meritLists.update(existingMl.id, {
              marksUpdatedAt: marks.length > 0 ? now : existingMl.marksUpdatedAt,
            });
          }

          if (marks.length > 0 || trimmedReason.length > 0) {
            const auditEntry: AuditLog = {
              id: `audit_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`,
              actorUserId: adminUserId,
              entityType: 'RESULT_CONFIG',
              entityId: programId,
              action: 'UPDATE_RESULT_CONFIG',
              reason:
                trimmedReason ||
                `Updated result configuration for Unit ${existing.unitCode}.`,
              beforeSnapshot: JSON.stringify(existing.resultConfig),
              afterSnapshot: JSON.stringify(normalized),
              createdAt: now,
            };
            await repos.auditLogs.insert(auditEntry);
          }

          return {
            program: updatedProgram,
            config: normalized,
            warnings: validation.warnings,
          };
        }
      );
    });
  },

  async resetToDefaults(
    repos: ServerRepositories,
    programId: string,
    adminUserId: string,
    reason?: string
  ): Promise<{ program: Program; config: ResultConfig; warnings: string[] }> {
    const existing = await repos.programs.getById(programId);
    if (!existing) {
      throw notFound('Selected admission unit was not found.');
    }

    const marks = await repos.examMarks.find((m) => m.programId === programId);
    const defaults = makeDefaultResultConfig(existing.unitCode);
    const effectiveReason =
      reason !== undefined
        ? reason
        : marks.length > 0
          ? ''
          : `Reset Unit ${existing.unitCode} result settings to defaults.`;

    return this.saveConfig(repos, programId, defaults, adminUserId, effectiveReason);
  },
};
