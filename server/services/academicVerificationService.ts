import {
  SUPPORTED_ACADEMIC_BOARDS,
  type AcademicGroup,
  type AcademicRecord,
  type AcademicVerifyInput,
  type AcademicVerifyResponse,
  type ApplicantVerificationRecord,
  type PublicProgram,
} from '../../src/data/types.ts';
import { formatAcademicGroup } from '../../src/services/eligibilityEngine.ts';
import type { AppEnv } from '../config/env.ts';
import type { ServerRepositories } from '../repositories/index.ts';
import { AppError, badRequest, notFound } from '../utils/AppError.ts';
import { academicDataService, makeExamKey, normalizeSupportedBoard } from './academicDataService.ts';
import { serverCycleService } from './cycleService.ts';
import { serverProgramService } from './programService.ts';

export interface VerifiedEligibilityUnitResult {
  program: PublicProgram;
  eligible: boolean;
  reasons: string[];
}

export interface ApplicantEligibilityEvaluationResponse {
  verified: boolean;
  verification: ApplicantVerificationRecord | null;
  cycleId: string | null;
  cycleName: string | null;
  results: VerifiedEligibilityUnitResult[];
}

function sameGpa(a: number, b: number): boolean {
  return Math.round(a * 100) === Math.round(b * 100);
}

function validateVerifyInput(input: AcademicVerifyInput): {
  sscBoard: string;
  sscRoll: string;
  sscGpa: number;
  hscBoard: string;
  hscRoll: string;
  hscGpa: number;
  hscGroup?: AcademicGroup;
} {
  const sscBoard = normalizeSupportedBoard(input.sscBoard);
  if (!sscBoard) {
    throw badRequest(
      `Select a valid SSC board (${SUPPORTED_ACADEMIC_BOARDS.join(', ')}).`,
      'VALIDATION_ERROR',
      { sscBoard: 'Select a valid SSC board.' }
    );
  }

  const sscRoll = typeof input.sscRoll === 'string' ? input.sscRoll.trim() : '';
  if (!sscRoll) {
    throw badRequest('SSC roll number is required.', 'VALIDATION_ERROR', {
      sscRoll: 'SSC roll number is required.',
    });
  }

  if (typeof input.sscGpa !== 'number' || !Number.isFinite(input.sscGpa) || input.sscGpa < 0 || input.sscGpa > 5) {
    throw badRequest('SSC GPA must be between 0.00 and 5.00.', 'VALIDATION_ERROR', {
      sscGpa: 'SSC GPA must be between 0.00 and 5.00.',
    });
  }

  const hscBoard = normalizeSupportedBoard(input.hscBoard);
  if (!hscBoard) {
    throw badRequest(
      `Select a valid HSC board (${SUPPORTED_ACADEMIC_BOARDS.join(', ')}).`,
      'VALIDATION_ERROR',
      { hscBoard: 'Select a valid HSC board.' }
    );
  }

  const hscRoll = typeof input.hscRoll === 'string' ? input.hscRoll.trim() : '';
  if (!hscRoll) {
    throw badRequest('HSC roll number is required.', 'VALIDATION_ERROR', {
      hscRoll: 'HSC roll number is required.',
    });
  }

  if (typeof input.hscGpa !== 'number' || !Number.isFinite(input.hscGpa) || input.hscGpa < 0 || input.hscGpa > 5) {
    throw badRequest('HSC GPA must be between 0.00 and 5.00.', 'VALIDATION_ERROR', {
      hscGpa: 'HSC GPA must be between 0.00 and 5.00.',
    });
  }

  return {
    sscBoard,
    sscRoll,
    sscGpa: Number(input.sscGpa.toFixed(2)),
    hscBoard,
    hscRoll,
    hscGpa: Number(input.hscGpa.toFixed(2)),
    ...(input.hscGroup ? { hscGroup: input.hscGroup } : {}),
  };
}

export function evaluateVerifiedProgramEligibility(
  verifiedRecord: {
    ssc: { gpa: number };
    hsc: { gpa: number };
    hscGroup?: AcademicGroup;
  },
  program: Pick<
    PublicProgram,
    'unitCode' | 'minSscGpa' | 'minHscGpa' | 'minCombinedGpa' | 'allowedGroups'
  >
): { eligible: boolean; reasons: string[] } {
  const reasons: string[] = [];

  if (verifiedRecord.ssc.gpa < program.minSscGpa) {
    reasons.push(
      `SSC GPA ${verifiedRecord.ssc.gpa.toFixed(2)} is below the required ${program.minSscGpa.toFixed(2)}.`
    );
  }

  if (verifiedRecord.hsc.gpa < program.minHscGpa) {
    reasons.push(
      `HSC GPA ${verifiedRecord.hsc.gpa.toFixed(2)} is below the required ${program.minHscGpa.toFixed(2)}.`
    );
  }

  const combinedGpa = Number((verifiedRecord.ssc.gpa + verifiedRecord.hsc.gpa).toFixed(2));
  if (combinedGpa < program.minCombinedGpa) {
    reasons.push(
      `Combined GPA ${combinedGpa.toFixed(2)} is below the required ${program.minCombinedGpa.toFixed(2)}.`
    );
  }

  if (verifiedRecord.hscGroup && program.allowedGroups.length > 0) {
    if (!program.allowedGroups.includes(verifiedRecord.hscGroup)) {
      const allowedLabels = program.allowedGroups.map(formatAcademicGroup).join(', ');
      reasons.push(
        `HSC group ${formatAcademicGroup(verifiedRecord.hscGroup)} is not eligible for Unit ${program.unitCode} (allowed: ${allowedLabels}).`
      );
    }
  }

  return {
    eligible: reasons.length === 0,
    reasons,
  };
}

export const academicVerificationService = {
  async verifyAcademicDetails(
    repos: ServerRepositories,
    appEnv: AppEnv,
    applicantId: string | null,
    input: AcademicVerifyInput
  ): Promise<AcademicVerifyResponse> {
    const clean = validateVerifyInput(input);
    const indexes = await academicDataService.getIndexes(appEnv.DATA_DIR);

    if (indexes.records.length === 0) {
      throw notFound(
        'No official academic records have been uploaded by the admission office yet.',
        'NO_ACADEMIC_DATASET'
      );
    }

    const sscKey = makeExamKey(clean.sscBoard, clean.sscRoll);
    const hscKey = makeExamKey(clean.hscBoard, clean.hscRoll);

    const sscMatch = indexes.bySscKey.get(sscKey) ?? null;
    const hscMatch = indexes.byHscKey.get(hscKey) ?? null;

    if (!sscMatch && !hscMatch) {
      throw new AppError(
        404,
        'ACADEMIC_RECORD_NOT_FOUND',
        'No matching SSC and HSC academic record was found. Please verify your board names and roll numbers.'
      );
    }

    if (!sscMatch && hscMatch) {
      const boardMatches = hscMatch.ssc.board_name.toLowerCase() === clean.sscBoard.toLowerCase();
      const rollMatches = hscMatch.ssc.roll === clean.sscRoll;
      if (!boardMatches && !rollMatches) {
        throw badRequest(
          'Academic verification failed: SSC board and SSC roll number do not match official records.',
          'VERIFICATION_MISMATCH'
        );
      }
      if (!boardMatches) {
        throw badRequest(
          'Academic verification failed: SSC board does not match official records.',
          'VERIFICATION_MISMATCH',
          { sscBoard: 'SSC board does not match official records.' }
        );
      }
      throw badRequest(
        'Academic verification failed: SSC roll number does not match official records.',
        'VERIFICATION_MISMATCH',
        { sscRoll: 'SSC roll number does not match official records.' }
      );
    }

    if (sscMatch && !hscMatch) {
      const boardMatches = sscMatch.hsc.board_name.toLowerCase() === clean.hscBoard.toLowerCase();
      const rollMatches = sscMatch.hsc.roll === clean.hscRoll;
      if (!boardMatches && !rollMatches) {
        throw badRequest(
          'Academic verification failed: HSC board and HSC roll number do not match official records.',
          'VERIFICATION_MISMATCH'
        );
      }
      if (!boardMatches) {
        throw badRequest(
          'Academic verification failed: HSC board does not match official records.',
          'VERIFICATION_MISMATCH',
          { hscBoard: 'HSC board does not match official records.' }
        );
      }
      throw badRequest(
        'Academic verification failed: HSC roll number does not match official records.',
        'VERIFICATION_MISMATCH',
        { hscRoll: 'HSC roll number does not match official records.' }
      );
    }

    if (sscMatch && hscMatch && sscMatch.student_id !== hscMatch.student_id) {
      throw badRequest(
        'Academic verification failed: Submitted SSC and HSC records do not belong to the same student.',
        'VERIFICATION_MISMATCH'
      );
    }

    const matched = sscMatch!;
    const sscGpaOk = sameGpa(matched.ssc.gpa, clean.sscGpa);
    const hscGpaOk = sameGpa(matched.hsc.gpa, clean.hscGpa);

    if (!sscGpaOk && !hscGpaOk) {
      throw badRequest(
        'Academic verification failed: SSC GPA and HSC GPA do not match official records.',
        'GPA_MISMATCH',
        {
          sscGpa: 'SSC GPA does not match official records.',
          hscGpa: 'HSC GPA does not match official records.',
        }
      );
    }
    if (!sscGpaOk) {
      throw badRequest(
        'Academic verification failed: SSC GPA does not match official records.',
        'GPA_MISMATCH',
        { sscGpa: 'SSC GPA does not match official records.' }
      );
    }
    if (!hscGpaOk) {
      throw badRequest(
        'Academic verification failed: HSC GPA does not match official records.',
        'GPA_MISMATCH',
        { hscGpa: 'HSC GPA does not match official records.' }
      );
    }

    const effectiveGroup = matched.hsc_group ?? clean.hscGroup;
    const verification: ApplicantVerificationRecord = {
      id: applicantId ?? `public_${matched.student_id}`,
      applicantId: applicantId ?? '',
      student_id: matched.student_id,
      ssc: { ...matched.ssc },
      hsc: { ...matched.hsc },
      ...(effectiveGroup ? { hscGroup: effectiveGroup } : {}),
      verifiedAt: new Date().toISOString(),
    };

    if (applicantId) {
      const existing = await repos.applicantVerifications.getById(applicantId);
      if (existing) {
        await repos.applicantVerifications.update(applicantId, verification);
      } else {
        await repos.applicantVerifications.insert(verification);
      }

      const existingAcademic = await repos.academicRecords.find(
        (r) => r.applicantId === applicantId
      );
      const syncedGroup: AcademicGroup = effectiveGroup ?? existingAcademic[0]?.hscGroup ?? 'SCIENCE';
      const syncedAcademic: AcademicRecord = {
        id: existingAcademic[0]?.id ?? `acad_${applicantId}`,
        applicantId,
        sscBoard: matched.ssc.board_name,
        sscRoll: matched.ssc.roll,
        sscYear: existingAcademic[0]?.sscYear ?? 2024,
        sscGroup: syncedGroup,
        sscGpa: matched.ssc.gpa,
        hscBoard: matched.hsc.board_name,
        hscRoll: matched.hsc.roll,
        hscYear: existingAcademic[0]?.hscYear ?? 2026,
        hscGroup: syncedGroup,
        hscGpa: matched.hsc.gpa,
      };
      if (existingAcademic[0]) {
        await repos.academicRecords.update(existingAcademic[0].id, syncedAcademic);
      } else {
        await repos.academicRecords.insert(syncedAcademic);
      }
    }

    return {
      verified: true,
      message: 'SSC and HSC academic records verified successfully against official board data.',
      verification,
    };
  },

  async getMyVerification(
    repos: ServerRepositories,
    applicantId: string
  ): Promise<ApplicantVerificationRecord | null> {
    return repos.applicantVerifications.getById(applicantId);
  },

  async evaluateEligibilityForApplicant(
    repos: ServerRepositories,
    appEnv: AppEnv,
    applicantId: string,
    options: { cycleId?: string; hscGroup?: AcademicGroup } = {}
  ): Promise<ApplicantEligibilityEvaluationResponse> {
    const verification = await repos.applicantVerifications.getById(applicantId);
    if (!verification) {
      throw new AppError(
        409,
        'ACADEMIC_VERIFICATION_REQUIRED',
        'Academic verification is required before evaluating admission eligibility.'
      );
    }

    // Re-read authoritative record from DATA_DIR/academic_records.json when available
    const indexes = await academicDataService.getIndexes(appEnv.DATA_DIR);
    const datasetRecord = indexes.byStudentId.get(
      verification.student_id.trim().toLowerCase()
    );
    const authoritativeSsc = datasetRecord?.ssc ?? verification.ssc;
    const authoritativeHsc = datasetRecord?.hsc ?? verification.hsc;
    const effectiveGroup =
      datasetRecord?.hsc_group ?? options.hscGroup ?? verification.hscGroup;

    // Persist updated group if applicant specified one for evaluation
    if (options.hscGroup && options.hscGroup !== verification.hscGroup) {
      await repos.applicantVerifications.update(applicantId, {
        hscGroup: options.hscGroup,
      });
      const existingAcademic = await repos.academicRecords.find(
        (r) => r.applicantId === applicantId
      );
      if (existingAcademic[0]) {
        await repos.academicRecords.update(existingAcademic[0].id, {
          sscGroup: options.hscGroup,
          hscGroup: options.hscGroup,
        });
      }
    }

    const cycle = options.cycleId
      ? await repos.cycles.getById(options.cycleId)
      : await serverCycleService.getActiveCycle(repos);

    if (!cycle) {
      return {
        verified: true,
        verification: {
          ...verification,
          ssc: authoritativeSsc,
          hsc: authoritativeHsc,
          ...(effectiveGroup ? { hscGroup: effectiveGroup } : {}),
        },
        cycleId: null,
        cycleName: null,
        results: [],
      };
    }

    const programs = await serverProgramService.getProgramsByCycle(repos, cycle.id);
    const results = programs
      .sort((a, b) => a.unitCode.localeCompare(b.unitCode))
      .map((program) => {
        const evalResult = evaluateVerifiedProgramEligibility(
          {
            ssc: authoritativeSsc,
            hsc: authoritativeHsc,
            ...(effectiveGroup ? { hscGroup: effectiveGroup } : {}),
          },
          program
        );
        return {
          program,
          eligible: evalResult.eligible,
          reasons: evalResult.reasons,
        };
      });

    return {
      verified: true,
      verification: {
        ...verification,
        ssc: authoritativeSsc,
        hsc: authoritativeHsc,
        ...(effectiveGroup ? { hscGroup: effectiveGroup } : {}),
      },
      cycleId: cycle.id,
      cycleName: cycle.name,
      results,
    };
  },

  async verifyAndEvaluatePublic(
    repos: ServerRepositories,
    appEnv: AppEnv,
    input: AcademicVerifyInput,
    cycleId?: string
  ): Promise<ApplicantEligibilityEvaluationResponse> {
    const verifyRes = await this.verifyAcademicDetails(repos, appEnv, null, input);
    const verification = verifyRes.verification!;
    const cycle = cycleId
      ? await repos.cycles.getById(cycleId)
      : await serverCycleService.getActiveCycle(repos);

    if (!cycle) {
      return {
        verified: true,
        verification,
        cycleId: null,
        cycleName: null,
        results: [],
      };
    }

    const programs = await serverProgramService.getProgramsByCycle(repos, cycle.id);
    const results = programs
      .sort((a, b) => a.unitCode.localeCompare(b.unitCode))
      .map((program) => {
        const evalResult = evaluateVerifiedProgramEligibility(
          {
            ssc: verification.ssc,
            hsc: verification.hsc,
            ...(verification.hscGroup ? { hscGroup: verification.hscGroup } : {}),
          },
          program
        );
        return {
          program,
          eligible: evalResult.eligible,
          reasons: evalResult.reasons,
        };
      });

    return {
      verified: true,
      verification,
      cycleId: cycle.id,
      cycleName: cycle.name,
      results,
    };
  },
};
