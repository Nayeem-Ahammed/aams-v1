import type { AcademicRecord, Program } from '../data/types';
import {
  AAMS_STORAGE_KEYS,
  getCollection,
  initializeSeedData,
  simulatedDelay,
} from '../data/store';
import { evaluateEligibility } from './eligibilityEngine';
import { assertApplicantOwnership } from './ownership';

export interface UnitEligibilityResult {
  program: Program;
  eligible: boolean;
  reasons: string[];
}

export const eligibilityService = {
  async evaluateAllUnits(
    applicantId: string,
    cycleId: string
  ): Promise<UnitEligibilityResult[]> {
    initializeSeedData();
    await simulatedDelay(100);
    assertApplicantOwnership(applicantId);

    const programs = getCollection<Program>(AAMS_STORAGE_KEYS.PROGRAMS)
      .filter((p) => p.cycleId === cycleId)
      .sort((a, b) => a.unitCode.localeCompare(b.unitCode));

    const records = getCollection<AcademicRecord>(AAMS_STORAGE_KEYS.ACADEMIC_RECORDS);
    const academicRecord = records.find((r) => r.applicantId === applicantId);

    if (!academicRecord) {
      return programs.map((program) => ({
        program,
        eligible: false,
        reasons: ['Academic information has not been saved yet.'],
      }));
    }

    return programs.map((program) => {
      const result = evaluateEligibility(academicRecord, program);
      return {
        program,
        eligible: result.eligible,
        reasons: result.reasons,
      };
    });
  },
};
