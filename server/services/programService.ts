import type { Program, PublicProgram } from '../../src/data/types.ts';
import type { ServerRepositories } from '../repositories/index.ts';
import { notFound } from '../utils/AppError.ts';

// Public endpoints omit resultConfig (marksDistribution, passMark, gradingScale, tieBreakers).
// The full Program including resultConfig is returned only on admin routes later (B9).
export function toPublicProgram(program: Program): PublicProgram {
  return {
    id: program.id,
    cycleId: program.cycleId,
    unitCode: program.unitCode,
    name: program.name,
    description: program.description,
    totalSeats: program.totalSeats,
    applicationFee: program.applicationFee,
    minSscGpa: program.minSscGpa,
    minHscGpa: program.minHscGpa,
    minCombinedGpa: program.minCombinedGpa,
    allowedGroups: [...program.allowedGroups],
    examDate: program.examDate,
    examTime: program.examTime,
  };
}

export const serverProgramService = {
  async getProgramsByCycle(
    repos: ServerRepositories,
    cycleId?: string
  ): Promise<PublicProgram[]> {
    let targetCycleId = cycleId?.trim();

    if (!targetCycleId) {
      const openCycles = await repos.cycles.find((c) => c.status === 'OPEN');
      if (!openCycles[0]) {
        return [];
      }
      targetCycleId = openCycles[0].id;
    }

    const matches = await repos.programs.find((p) => p.cycleId === targetCycleId);
    return matches.map(toPublicProgram);
  },

  async getProgramById(
    repos: ServerRepositories,
    programId: string
  ): Promise<PublicProgram> {
    const trimmed = programId.trim();
    if (!trimmed || trimmed.length > 120 || !/^[a-zA-Z0-9_-]+$/.test(trimmed)) {
      throw notFound('Admission program not found.', 'NOT_FOUND');
    }

    const program = await repos.programs.getById(trimmed);
    if (!program) {
      throw notFound('Admission program not found.', 'NOT_FOUND');
    }
    return toPublicProgram(program);
  },
};
