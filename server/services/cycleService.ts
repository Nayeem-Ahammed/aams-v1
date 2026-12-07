import type { AdmissionCycle } from '../../src/data/types.ts';
import type { ServerRepositories } from '../repositories/index.ts';
import { notFound } from '../utils/AppError.ts';

function toPublicCycle(cycle: AdmissionCycle): AdmissionCycle {
  return {
    id: cycle.id,
    name: cycle.name,
    academicYear: cycle.academicYear,
    status: cycle.status,
    applicationStart: cycle.applicationStart,
    applicationEnd: cycle.applicationEnd,
    instructions: cycle.instructions,
  };
}

export const serverCycleService = {
  async listCycles(repos: ServerRepositories): Promise<AdmissionCycle[]> {
    const cycles = await repos.cycles.list();
    return cycles.map(toPublicCycle);
  },

  async getActiveCycle(repos: ServerRepositories): Promise<AdmissionCycle> {
    const openCycles = await repos.cycles.find((c) => c.status === 'OPEN');
    const active = openCycles[0];
    if (!active) {
      throw notFound('No active admission cycle found.', 'NOT_FOUND');
    }
    return toPublicCycle(active);
  },
};
