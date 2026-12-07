import type { AcademicGroup, AcademicRecord, Program } from '../data/types';

export interface EligibilityEvaluation {
  eligible: boolean;
  reasons: string[];
}

const GROUP_DISPLAY_NAMES: Record<AcademicGroup, string> = {
  SCIENCE: 'Science',
  HUMANITIES: 'Humanities',
  BUSINESS: 'Business Studies',
};

export function formatAcademicGroup(group: AcademicGroup): string {
  return GROUP_DISPLAY_NAMES[group] ?? group;
}

/**
 * Pure eligibility evaluation engine.
 * Reads thresholds strictly from `program` (minSscGpa, minHscGpa, minCombinedGpa, allowedGroups).
 */
export function evaluateEligibility(
  academicRecord: Pick<AcademicRecord, 'sscGpa' | 'hscGpa' | 'hscGroup'>,
  program: Pick<
    Program,
    'unitCode' | 'minSscGpa' | 'minHscGpa' | 'minCombinedGpa' | 'allowedGroups'
  >
): EligibilityEvaluation {
  const reasons: string[] = [];

  if (academicRecord.sscGpa < program.minSscGpa) {
    reasons.push(
      `SSC GPA ${academicRecord.sscGpa.toFixed(2)} is below the required ${program.minSscGpa.toFixed(2)}.`
    );
  }

  if (academicRecord.hscGpa < program.minHscGpa) {
    reasons.push(
      `HSC GPA ${academicRecord.hscGpa.toFixed(2)} is below the required ${program.minHscGpa.toFixed(2)}.`
    );
  }

  const combinedGpa = Number((academicRecord.sscGpa + academicRecord.hscGpa).toFixed(2));
  if (combinedGpa < program.minCombinedGpa) {
    reasons.push(
      `Combined GPA ${combinedGpa.toFixed(2)} is below the required ${program.minCombinedGpa.toFixed(2)}.`
    );
  }

  if (!program.allowedGroups.includes(academicRecord.hscGroup)) {
    const allowedLabels = program.allowedGroups.map(formatAcademicGroup).join(', ');
    reasons.push(
      `HSC group ${formatAcademicGroup(academicRecord.hscGroup)} is not eligible for Unit ${program.unitCode} (allowed: ${allowedLabels}).`
    );
  }

  return {
    eligible: reasons.length === 0,
    reasons,
  };
}

/*
 * Unit-test-style examples:
 *
 * 1. Eligible Science applicant for Unit A (minSscGpa 3.5, minHscGpa 3.5, minCombinedGpa 8.0, allowed ['SCIENCE']):
 *    evaluateEligibility({ sscGpa: 4.5, hscGpa: 4.0, hscGroup: 'SCIENCE' }, unitA)
 *    => { eligible: true, reasons: [] }
 *
 * 2. Below minimum HSC GPA:
 *    evaluateEligibility({ sscGpa: 4.9, hscGpa: 3.2, hscGroup: 'SCIENCE' }, unitA)
 *    => { eligible: false, reasons: ['HSC GPA 3.20 is below the required 3.50.'] }
 *
 * 3. Below combined GPA despite passing individual minimums:
 *    evaluateEligibility({ sscGpa: 3.5, hscGpa: 3.5, hscGroup: 'SCIENCE' }, unitA)
 *    => { eligible: false, reasons: ['Combined GPA 7.00 is below the required 8.00.'] }
 *
 * 4. Disallowed academic group:
 *    evaluateEligibility({ sscGpa: 5.0, hscGpa: 5.0, hscGroup: 'HUMANITIES' }, unitA)
 *    => { eligible: false, reasons: ['HSC group Humanities is not eligible for Unit A (allowed: Science).'] }
 */
