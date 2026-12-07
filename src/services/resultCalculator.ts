import type { ResultConfig, TieBreakerKey } from '../data/types';
import {
  normalizeResultConfig,
  normalizeTieBreakerKey,
  parseSectionTieBreakerName,
} from '../data/resultRules';

/*
 * Unit-test-style usage examples for evaluate/calculateResults & rankWithTieBreakers:
 *
 * 1) Basic ranking & pass/fail:
 *    calculateResults(
 *      [{ applicationId: 'a1', applicantId: 'p1', rollNumber: 'A00001', sscGpa: 5, hscGpa: 5 },
 *       { applicationId: 'a2', applicantId: 'p2', rollNumber: 'A00002', sscGpa: 4.5, hscGpa: 4.5 }],
 *      [{ applicationId: 'a1', isAbsent: false, sectionScores: { 'Sec 1': 30, 'Sec 2': 10 } },
 *       { applicationId: 'a2', isAbsent: false, sectionScores: { 'Sec 1': 45, 'Sec 2': 40 } }],
 *      configWithPass40
 *    )
 *    -> a2 gets totalMarks=85, passStatus='PASS', meritPosition=1
 *    -> a1 gets totalMarks=40, passStatus='PASS', meritPosition=2
 *
 * 2) Tie-breaking & unresolved tie flag (rollNumber is NEVER used):
 *    If two PASS applicants have identical TOTAL_MARKS, HSC_GPA, and SSC_GPA,
 *    both get meritPosition=null, tieStatus='MANUAL_REVIEW_REQUIRED', and shared tieGroupId.
 *
 * 3) Marks-only mode (empty gradingScale or enableGpaScale=false):
 *    grade and gpa are undefined on all result rows.
 *
 * 4) Absent applicants:
 *    passStatus='ABSENT', meritPosition=null, excluded from PASS ranking count.
 */

export interface CalculableApplicant {
  applicationId: string;
  applicantId: string;
  rollNumber: string;
  sscGpa: number;
  hscGpa: number;
}

export interface CalculableMark {
  applicationId: string;
  isAbsent: boolean;
  sectionScores: Record<string, number>;
}

export interface RankablePassEntry {
  applicationId: string;
  applicantId: string;
  rollNumber: string;
  totalMarks: number;
  sectionScores: Record<string, number>;
  sscGpa: number;
  hscGpa: number;
}

export interface RankedPassEntry {
  applicationId: string;
  meritPosition: number | null;
  tieStatus: 'NONE' | 'MANUAL_REVIEW_REQUIRED' | 'RESOLVED_BY_ADMIN';
  tieGroupId: string | null;
}

export interface CalculatedResultRow {
  applicationId: string;
  applicantId: string;
  rollNumber: string;
  totalMarks: number;
  percentage: number;
  grade?: string;
  gpa?: number;
  passStatus: 'PASS' | 'FAIL' | 'ABSENT';
  meritPosition: number | null;
  tieStatus: 'NONE' | 'MANUAL_REVIEW_REQUIRED' | 'RESOLVED_BY_ADMIN';
  tieGroupId: string | null;
}

export interface TieGroupSummary {
  groupId: string;
  applicationIds: string[];
  totalMarks: number;
  hscGpa: number;
  sscGpa: number;
  resolved: boolean;
}

export interface CalculationOutput {
  rows: CalculatedResultRow[];
  tieGroups: TieGroupSummary[];
  rankedPassCount: number;
  unresolvedTieCount: number;
}

function roundTwoDecimals(value: number): number {
  return Math.round(value * 100) / 100;
}

function getSectionScore(
  sectionScores: Record<string, number>,
  sectionName: string
): number {
  if (Object.prototype.hasOwnProperty.call(sectionScores, sectionName)) {
    return Number(sectionScores[sectionName] ?? 0);
  }
  const lower = sectionName.trim().toLowerCase();
  for (const [k, v] of Object.entries(sectionScores)) {
    if (k.trim().toLowerCase() === lower) {
      return Number(v ?? 0);
    }
  }
  return 0;
}

function getCriterionValue(
  entry: RankablePassEntry,
  criterion: TieBreakerKey
): number {
  const normalized = normalizeTieBreakerKey(criterion);
  if (normalized === 'TOTAL_MARKS') return entry.totalMarks;
  if (normalized === 'HSC_GPA') return entry.hscGpa;
  if (normalized === 'SSC_GPA') return entry.sscGpa;

  const secName = parseSectionTieBreakerName(normalized);
  if (secName) {
    return getSectionScore(entry.sectionScores, secName);
  }
  return 0;
}

function isSameTieVector(
  a: RankablePassEntry,
  b: RankablePassEntry,
  tieBreakers: TieBreakerKey[]
): boolean {
  for (const criterion of tieBreakers) {
    if (getCriterionValue(a, criterion) !== getCriterionValue(b, criterion)) {
      return false;
    }
  }
  return true;
}

function mapGradeAndGpa(
  totalMarks: number,
  config: ResultConfig
): { grade?: string; gpa?: number } {
  if (!config.enableGpaScale || config.gradingScale.length === 0) {
    return {};
  }

  const sortedDesc = [...config.gradingScale].sort((a, b) => b.minMarks - a.minMarks);

  // Exact band check first
  for (const band of sortedDesc) {
    if (totalMarks >= band.minMarks && totalMarks <= band.maxMarks) {
      return { grade: band.grade, gpa: band.gpa };
    }
  }

  // Handle fractional scores between adjacent integer bands (e.g., 79.5 between 75-79 and 80-100)
  for (let i = 0; i < sortedDesc.length; i += 1) {
    const band = sortedDesc[i];
    const upperBand = i > 0 ? sortedDesc[i - 1] : null;
    if (
      upperBand &&
      upperBand.minMarks - band.maxMarks <= 1 &&
      totalMarks >= band.minMarks &&
      totalMarks < upperBand.minMarks
    ) {
      return { grade: band.grade, gpa: band.gpa };
    }
  }

  return {};
}

export function buildTieGroupSignature(applicationIds: string[]): string {
  return [...applicationIds].sort().join('|');
}

/**
 * Pure tie-breaker ranking among PASS applicants only.
 * rollNumber is NEVER used as a ranking or tie-breaking criterion.
 */
export function rankWithTieBreakers(
  passEntries: RankablePassEntry[],
  tieBreakers: TieBreakerKey[],
  resolvedTieGroups?: Record<string, string[]>
): { ranked: RankedPassEntry[]; tieGroups: TieGroupSummary[] } {
  if (passEntries.length === 0) {
    return { ranked: [], tieGroups: [] };
  }

  const normalizedCriteria = tieBreakers.map(normalizeTieBreakerKey);
  const sorted = [...passEntries].sort((a, b) => {
    for (const criterion of normalizedCriteria) {
      const diff = getCriterionValue(b, criterion) - getCriterionValue(a, criterion);
      if (diff !== 0) return diff;
    }
    // Stable deterministic order within tied group before grouping (never affects meritPosition)
    return a.applicationId.localeCompare(b.applicationId);
  });

  // Group contiguous entries that share exact tie vectors
  const buckets: RankablePassEntry[][] = [];
  for (const entry of sorted) {
    const lastBucket = buckets[buckets.length - 1];
    if (lastBucket && isSameTieVector(lastBucket[0], entry, normalizedCriteria)) {
      lastBucket.push(entry);
    } else {
      buckets.push([entry]);
    }
  }

  const ranked: RankedPassEntry[] = [];
  const tieGroups: TieGroupSummary[] = [];
  let cursor = 1;

  for (const bucket of buckets) {
    if (bucket.length === 1) {
      ranked.push({
        applicationId: bucket[0].applicationId,
        meritPosition: cursor,
        tieStatus: 'NONE',
        tieGroupId: null,
      });
      cursor += 1;
      continue;
    }

    const bucketIds = bucket.map((b) => b.applicationId);
    const signature = buildTieGroupSignature(bucketIds);
    const savedOrder = resolvedTieGroups?.[signature];

    const hasExactResolvedOrder = Boolean(
      savedOrder &&
        savedOrder.length === bucketIds.length &&
        new Set(savedOrder).size === bucketIds.length &&
        bucketIds.every((id) => savedOrder.includes(id))
    );

    if (hasExactResolvedOrder && savedOrder) {
      savedOrder.forEach((appId, offset) => {
        ranked.push({
          applicationId: appId,
          meritPosition: cursor + offset,
          tieStatus: 'RESOLVED_BY_ADMIN',
          tieGroupId: signature,
        });
      });
      tieGroups.push({
        groupId: signature,
        applicationIds: [...savedOrder],
        totalMarks: bucket[0].totalMarks,
        hscGpa: bucket[0].hscGpa,
        sscGpa: bucket[0].sscGpa,
        resolved: true,
      });
    } else {
      bucket.forEach((entry) => {
        ranked.push({
          applicationId: entry.applicationId,
          meritPosition: null,
          tieStatus: 'MANUAL_REVIEW_REQUIRED',
          tieGroupId: signature,
        });
      });
      tieGroups.push({
        groupId: signature,
        applicationIds: [...bucketIds],
        totalMarks: bucket[0].totalMarks,
        hscGpa: bucket[0].hscGpa,
        sscGpa: bucket[0].sscGpa,
        resolved: false,
      });
    }

    cursor += bucket.length;
  }

  return { ranked, tieGroups };
}

/**
 * Pure result calculation engine reading all rules solely from Program.resultConfig.
 */
export function calculateResults(
  applicants: CalculableApplicant[],
  marks: CalculableMark[],
  rawConfig: ResultConfig,
  resolvedTieGroups?: Record<string, string[]>
): CalculationOutput {
  const config = normalizeResultConfig(rawConfig);
  const markByAppId = new Map(marks.map((m) => [m.applicationId, m]));

  const passEntries: RankablePassEntry[] = [];
  const baseRows: Array<{
    applicant: CalculableApplicant;
    totalMarks: number;
    percentage: number;
    grade?: string;
    gpa?: number;
    passStatus: 'PASS' | 'FAIL' | 'ABSENT';
  }> = [];

  for (const applicant of applicants) {
    const mark = markByAppId.get(applicant.applicationId);
    if (!mark) {
      throw new Error(`Missing marks for roll ${applicant.rollNumber}.`);
    }

    if (mark.isAbsent) {
      baseRows.push({
        applicant,
        totalMarks: 0,
        percentage: 0,
        passStatus: 'ABSENT',
      });
      continue;
    }

    const totalMarks = roundTwoDecimals(
      config.marksDistribution.sections.reduce(
        (sum, sec) => sum + getSectionScore(mark.sectionScores, sec.name),
        0
      )
    );
    const totalMax = config.marksDistribution.totalMaxMarks;
    const percentage = totalMax > 0 ? roundTwoDecimals((totalMarks / totalMax) * 100) : 0;
    const passStatus = totalMarks >= config.passMark ? 'PASS' : 'FAIL';
    const { grade, gpa } = mapGradeAndGpa(totalMarks, config);

    baseRows.push({
      applicant,
      totalMarks,
      percentage,
      grade,
      gpa,
      passStatus,
    });

    if (passStatus === 'PASS') {
      passEntries.push({
        applicationId: applicant.applicationId,
        applicantId: applicant.applicantId,
        rollNumber: applicant.rollNumber,
        totalMarks,
        sectionScores: mark.sectionScores,
        sscGpa: applicant.sscGpa,
        hscGpa: applicant.hscGpa,
      });
    }
  }

  const { ranked, tieGroups } = rankWithTieBreakers(
    passEntries,
    config.tieBreakers,
    resolvedTieGroups
  );
  const rankMap = new Map(ranked.map((r) => [r.applicationId, r]));

  const rows: CalculatedResultRow[] = baseRows.map((item) => {
    const rankInfo = rankMap.get(item.applicant.applicationId);
    return {
      applicationId: item.applicant.applicationId,
      applicantId: item.applicant.applicantId,
      rollNumber: item.applicant.rollNumber,
      totalMarks: item.totalMarks,
      percentage: item.percentage,
      grade: item.grade,
      gpa: item.gpa,
      passStatus: item.passStatus,
      meritPosition: item.passStatus === 'PASS' ? (rankInfo?.meritPosition ?? null) : null,
      tieStatus: item.passStatus === 'PASS' ? (rankInfo?.tieStatus ?? 'NONE') : 'NONE',
      tieGroupId: item.passStatus === 'PASS' ? (rankInfo?.tieGroupId ?? null) : null,
    };
  });

  return {
    rows,
    tieGroups,
    rankedPassCount: passEntries.length,
    unresolvedTieCount: tieGroups.filter((g) => !g.resolved).length,
  };
}
