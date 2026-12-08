import { isApiMode } from '../config/dataSource';
import {
  MIN_RESULT_CONFIG_REASON_LENGTH,
  isSectionTieBreaker,
  makeDefaultResultConfig,
  normalizeResultConfig,
  normalizeTieBreakerKey,
  parseSectionTieBreakerName,
} from '../data/resultRules';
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
  AuditLog,
  ExamMarks,
  Program,
  Result,
  ResultConfig,
  User,
} from '../data/types';
import { apiRequest } from '../lib/apiClient';
import { assertAdminAccess } from './ownership';

export interface ResultConfigValidation {
  valid: boolean;
  computedTotal: number;
  errors: Record<string, string>;
  sectionErrors: Record<number, string>;
  gradeErrors: Record<number, string>;
  warnings: string[];
}

export interface ProgramResultConfigState {
  program: Program;
  config: ResultConfig;
  hasMarks: boolean;
  hasPublishedResults: boolean;
  canEdit: boolean;
  requiresReason: boolean;
}

function commitConfigCollectionsAtomically(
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

export const resultConfigService = {
  validateConfig(rawConfig: ResultConfig): ResultConfigValidation {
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
      const trimmed = sec.name.trim();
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

    // Grading scale validation (when enabled and rows exist, or if rows supplied)
    if (config.enableGpaScale && config.gradingScale.length > 0) {
      const scale = config.gradingScale;
      scale.forEach((row, idx) => {
        const rowErrs: string[] = [];
        if (!row.grade.trim()) {
          rowErrs.push('Grade label is required.');
        }
        if (typeof row.gpa !== 'number' || !Number.isFinite(row.gpa) || row.gpa < 0 || row.gpa > 5) {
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

      // Check overlaps between any pair of grading bands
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

      // Gap check warning across 0..computedTotal (integer coverage check)
      if (!errors.gradingScale && Object.keys(gradeErrors).length === 0 && computedTotal > 0) {
        const sortedAsc = [...scale].sort((a, b) => a.minMarks - b.minMarks);
        let hasGap = sortedAsc[0].minMarks > 0 || sortedAsc[sortedAsc.length - 1].maxMarks < computedTotal;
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

    // Tie-breakers validation
    const seenTie = new Set<string>();
    const normalizedSectionNames = new Set(
      sections.map((s) => s.name.trim().toLowerCase()).filter(Boolean)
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
  },

  async getConfig(programId: string): Promise<ProgramResultConfigState> {
    if (isApiMode()) {
      return apiRequest<ProgramResultConfigState>(
        `/api/admin/programs/${encodeURIComponent(programId)}/result-config`
      );
    }

    initializeSeedData();
    await simulatedDelay(70);
    assertAdminAccess();

    const programs = getCollection<Program>(AAMS_STORAGE_KEYS.PROGRAMS);
    const program = programs.find((p) => p.id === programId);
    if (!program) {
      throw new Error('Selected admission unit was not found.');
    }

    const marks = getCollection<ExamMarks>(AAMS_STORAGE_KEYS.EXAM_MARKS).filter(
      (m) => m.programId === programId
    );
    const results = getCollection<Result>(AAMS_STORAGE_KEYS.RESULTS).filter(
      (r) => r.programId === programId
    );

    const hasMarks = marks.length > 0;
    const hasPublishedResults = results.some((r) => r.isPublished);
    const normalized = normalizeResultConfig(program.resultConfig);

    return {
      program,
      config: normalized,
      hasMarks,
      hasPublishedResults,
      canEdit: !hasPublishedResults,
      requiresReason: !hasPublishedResults && hasMarks,
    };
  },

  async saveConfig(
    programId: string,
    rawConfig: ResultConfig,
    adminUserId: string,
    reason?: string
  ): Promise<Program> {
    if (isApiMode()) {
      const res = await apiRequest<{ program: Program }>(
        `/api/admin/programs/${encodeURIComponent(programId)}/result-config`,
        {
          method: 'PUT',
          body: JSON.stringify({
            config: rawConfig,
            ...(reason !== undefined ? { reason } : {}),
          }),
        }
      );
      return res.program;
    }

    initializeSeedData();
    await simulatedDelay(110);
    assertAdminAccess();

    const users = getCollection<User>(AAMS_STORAGE_KEYS.USERS);
    const adminUser = users.find((u) => u.id === adminUserId && u.role === 'ADMIN');
    if (!adminUser) {
      throw new Error('Valid Admin user account is required to update result configuration.');
    }

    const programs = getCollection<Program>(AAMS_STORAGE_KEYS.PROGRAMS);
    const existing = programs.find((p) => p.id === programId);
    if (!existing) {
      throw new Error('Selected admission unit was not found.');
    }

    const results = getCollection<Result>(AAMS_STORAGE_KEYS.RESULTS).filter(
      (r) => r.programId === programId
    );
    if (results.some((r) => r.isPublished)) {
      throw new Error(
        'Result configuration is locked after publication. Unpublish results first.'
      );
    }

    const normalized = normalizeResultConfig(rawConfig);
    const validation = this.validateConfig(normalized);
    if (!validation.valid) {
      const firstErr =
        Object.values(validation.errors)[0] ??
        Object.values(validation.sectionErrors)[0] ??
        Object.values(validation.gradeErrors)[0] ??
        'Result configuration is invalid.';
      throw new Error(firstErr);
    }

    const marks = getCollection<ExamMarks>(AAMS_STORAGE_KEYS.EXAM_MARKS).filter(
      (m) => m.programId === programId
    );
    const trimmedReason = (reason ?? '').trim();
    if (marks.length > 0 && trimmedReason.length < MIN_RESULT_CONFIG_REASON_LENGTH) {
      throw new Error(
        `Marks already exist for this unit. A reason of at least ${MIN_RESULT_CONFIG_REASON_LENGTH} characters is required.`
      );
    }

    const updatedProgram: Program = {
      ...existing,
      resultConfig: normalized,
    };

    const nextPrograms = programs.map((p) => (p.id === programId ? updatedProgram : p));
    const writes: Array<{ key: string; value: unknown[] }> = [
      { key: AAMS_STORAGE_KEYS.PROGRAMS, value: nextPrograms },
    ];

    if (marks.length > 0 || trimmedReason.length > 0) {
      const auditLogs = getCollection<AuditLog>(AAMS_STORAGE_KEYS.AUDIT_LOGS);
      const entry: AuditLog = {
        id: `audit_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        actorUserId: adminUser.id,
        entityType: 'RESULT_CONFIG',
        entityId: programId,
        action: 'UPDATE_RESULT_CONFIG',
        reason:
          trimmedReason ||
          `Updated result configuration for Unit ${existing.unitCode}.`,
        beforeSnapshot: JSON.stringify(existing.resultConfig),
        afterSnapshot: JSON.stringify(normalized),
        createdAt: new Date().toISOString(),
      };
      writes.push({
        key: AAMS_STORAGE_KEYS.AUDIT_LOGS,
        value: [entry, ...auditLogs],
      });
    }

    commitConfigCollectionsAtomically(writes);
    return updatedProgram;
  },

  async resetToDefaults(
    programId: string,
    adminUserId: string,
    reason?: string
  ): Promise<Program> {
    if (isApiMode()) {
      const res = await apiRequest<{ program: Program }>(
        `/api/admin/programs/${encodeURIComponent(programId)}/result-config/reset`,
        {
          method: 'POST',
          body: JSON.stringify(reason !== undefined ? { reason } : {}),
        }
      );
      return res.program;
    }

    initializeSeedData();
    await simulatedDelay(90);
    assertAdminAccess();

    const programs = getCollection<Program>(AAMS_STORAGE_KEYS.PROGRAMS);
    const existing = programs.find((p) => p.id === programId);
    if (!existing) {
      throw new Error('Selected admission unit was not found.');
    }

    const defaults = makeDefaultResultConfig(existing.unitCode);
    return this.saveConfig(
      programId,
      defaults,
      adminUserId,
      reason ?? `Reset Unit ${existing.unitCode} result settings to defaults.`
    );
  },
};
