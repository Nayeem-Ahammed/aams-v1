import type { GradeScaleEntry, ResultConfig, TieBreakerKey } from './types';

export const MIN_RESULT_CONFIG_REASON_LENGTH = 10;
export const MIN_TIE_RESOLUTION_REASON_LENGTH = 10;
export const MIN_RESULT_UNPUBLISH_REASON_LENGTH = 10;
export const MIN_MARKS_CORRECTION_REASON_LENGTH = 10;
export const MIN_ACCOUNT_STATUS_REASON_LENGTH = 10;
export const MIN_PROGRAM_EDIT_REASON_LENGTH = 10;

export const RESULT_PROTOTYPE_NOTE = 'Simulated prototype document';

export const BASE_TIE_BREAKER_OPTIONS: ReadonlyArray<{
  key: 'TOTAL_MARKS' | 'HSC_GPA' | 'SSC_GPA';
  label: string;
}> = [
  { key: 'TOTAL_MARKS', label: 'Total Marks' },
  { key: 'HSC_GPA', label: 'HSC GPA' },
  { key: 'SSC_GPA', label: 'SSC GPA' },
];

export function makeSectionTieBreaker(sectionName: string): TieBreakerKey {
  return `SECTION_MARKS(${sectionName.trim()})`;
}

export function isSectionTieBreaker(key: TieBreakerKey | string): boolean {
  return /^SECTION_MARKS\(.+\)$/.test(String(key));
}

export function parseSectionTieBreakerName(key: TieBreakerKey | string): string | null {
  const match = /^SECTION_MARKS\((.+)\)$/.exec(String(key).trim());
  return match ? match[1].trim() : null;
}

export function normalizeTieBreakerKey(key: TieBreakerKey | string): TieBreakerKey {
  const raw = String(key).trim();
  if (raw === 'totalMarks' || raw === 'TOTAL_MARKS') return 'TOTAL_MARKS';
  if (raw === 'hscGpa' || raw === 'HSC_GPA') return 'HSC_GPA';
  if (raw === 'sscGpa' || raw === 'SSC_GPA') return 'SSC_GPA';
  return raw as TieBreakerKey;
}

export function formatTieBreakerLabel(key: TieBreakerKey | string): string {
  const normalized = normalizeTieBreakerKey(key);
  if (normalized === 'TOTAL_MARKS') return 'Total Marks';
  if (normalized === 'HSC_GPA') return 'HSC GPA';
  if (normalized === 'SSC_GPA') return 'SSC GPA';
  const section = parseSectionTieBreakerName(normalized);
  if (section) return `Section Marks (${section})`;
  return String(normalized);
}

export const DEFAULT_GRADING_SCALE_100: GradeScaleEntry[] = [
  { minMarks: 80, maxMarks: 100, grade: 'A+', gpa: 4.0 },
  { minMarks: 75, maxMarks: 79, grade: 'A', gpa: 3.75 },
  { minMarks: 70, maxMarks: 74, grade: 'A-', gpa: 3.5 },
  { minMarks: 65, maxMarks: 69, grade: 'B+', gpa: 3.25 },
  { minMarks: 60, maxMarks: 64, grade: 'B', gpa: 3.0 },
  { minMarks: 50, maxMarks: 59, grade: 'C', gpa: 2.5 },
  { minMarks: 40, maxMarks: 49, grade: 'D', gpa: 2.0 },
  { minMarks: 0, maxMarks: 39, grade: 'F', gpa: 0.0 },
];

export function makeDefaultResultConfig(unitCode: string): ResultConfig {
  const sectionsByUnit: Record<
    string,
    Array<{ id: string; name: string; maxMarks: number }>
  > = {
    A: [
      { id: 'sec_1', name: 'Physics & Chemistry', maxMarks: 40 },
      { id: 'sec_2', name: 'Mathematics & Biology', maxMarks: 40 },
      { id: 'sec_3', name: 'English & Analytical', maxMarks: 20 },
    ],
    B: [
      { id: 'sec_1', name: 'Bangla & Literature', maxMarks: 35 },
      { id: 'sec_2', name: 'English Comprehension', maxMarks: 35 },
      { id: 'sec_3', name: 'General Knowledge & Humanities', maxMarks: 30 },
    ],
    C: [
      { id: 'sec_1', name: 'Accounting & Finance', maxMarks: 35 },
      { id: 'sec_2', name: 'Business Organization & Management', maxMarks: 35 },
      { id: 'sec_3', name: 'Business English & Quantitative', maxMarks: 30 },
    ],
  };

  const sections = (sectionsByUnit[unitCode.toUpperCase()] ?? sectionsByUnit.A).map(
    (s) => ({ ...s })
  );
  const totalMaxMarks = sections.reduce((sum, s) => sum + s.maxMarks, 0);

  return {
    marksDistribution: {
      sections,
      totalMaxMarks,
    },
    passMark: 40,
    enableGpaScale: true,
    gradingScale: DEFAULT_GRADING_SCALE_100.map((row) => ({ ...row })),
    tieBreakers: ['TOTAL_MARKS', 'HSC_GPA', 'SSC_GPA'],
    unresolvedTiePolicy: 'Tie - Manual Review Required',
  };
}

// admin route needed (B9): public /api/programs omits resultConfig, so fall back safely if undefined in api mode
export function normalizeResultConfig(
  config?: Partial<ResultConfig> | null
): ResultConfig {
  if (!config) {
    return makeDefaultResultConfig('A');
  }

  const sections = (config.marksDistribution?.sections ?? []).map((s, idx) => ({
    id: s.id || `sec_${idx + 1}`,
    name: s.name,
    maxMarks: Number(s.maxMarks),
  }));
  const totalMaxMarks = sections.reduce(
    (sum, s) => sum + (Number.isFinite(s.maxMarks) ? s.maxMarks : 0),
    0
  );

  // Convert legacy minPercent entries (if loaded from pre-M5 store) into minMarks/maxMarks
  const rawScale = config.gradingScale ?? [];
  const hasLegacyOnly =
    rawScale.length > 0 &&
    rawScale.every(
      (entry) =>
        typeof entry.minMarks !== 'number' && typeof entry.minPercent === 'number'
    );

  let gradingScale: GradeScaleEntry[];
  if (hasLegacyOnly) {
    const sorted = [...rawScale].sort(
      (a, b) => (b.minPercent ?? 0) - (a.minPercent ?? 0)
    );
    let upperBound = totalMaxMarks;
    gradingScale = sorted.map((entry) => {
      const minMarks = Math.round(((entry.minPercent ?? 0) / 100) * totalMaxMarks);
      const maxMarks = Math.max(minMarks, upperBound);
      upperBound = Math.max(0, minMarks - 1);
      return {
        minMarks,
        maxMarks,
        grade: entry.grade,
        gpa: entry.gpa,
      };
    });
  } else {
    gradingScale = rawScale.map((entry) => ({
      minMarks: Number(entry.minMarks ?? 0),
      maxMarks: Number(entry.maxMarks ?? totalMaxMarks),
      grade: entry.grade,
      gpa: Number(entry.gpa ?? 0),
    }));
  }

  return {
    marksDistribution: {
      sections,
      totalMaxMarks,
    },
    passMark: Number(config.passMark ?? 0),
    enableGpaScale: Boolean(config.enableGpaScale),
    gradingScale,
    tieBreakers: (config.tieBreakers ?? []).map(normalizeTieBreakerKey),
    unresolvedTiePolicy: 'Tie - Manual Review Required',
  };
}

export function computeConfigSignature(
  config?: Partial<ResultConfig> | null
): string {
  const normalized = normalizeResultConfig(config);
  return JSON.stringify({
    sections: normalized.marksDistribution.sections.map((s) => ({
      name: s.name.trim().toLowerCase(),
      maxMarks: s.maxMarks,
    })),
    totalMaxMarks: normalized.marksDistribution.totalMaxMarks,
    passMark: normalized.passMark,
    enableGpaScale: normalized.enableGpaScale,
    gradingScale: normalized.enableGpaScale
      ? [...normalized.gradingScale]
          .sort((a, b) => b.minMarks - a.minMarks)
          .map((g) => ({
            minMarks: g.minMarks,
            maxMarks: g.maxMarks,
            grade: g.grade.trim(),
            gpa: g.gpa,
          }))
      : [],
    tieBreakers: normalized.tieBreakers,
  });
}
