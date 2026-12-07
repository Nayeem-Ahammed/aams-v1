import { isApiMode } from '../config/dataSource';
import type { AdmissionCycle, AuditLog, CycleStatus, User } from '../data/types';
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
import { ApiError, apiRequest } from '../lib/apiClient';
import { assertAdminAccess } from './ownership';

export interface SaveCycleInput {
  name: string;
  academicYear: string;
  status: CycleStatus;
  applicationStart: string;
  applicationEnd: string;
  instructions: string;
}

function commitCycleAtomically(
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

function validateCycleInput(input: SaveCycleInput): void {
  if (!input.name.trim() || input.name.trim().length < 3) {
    throw new Error('Cycle name must be at least 3 characters.');
  }
  if (!input.academicYear.trim() || input.academicYear.trim().length < 4) {
    throw new Error('Academic year is required.');
  }
  if (!input.applicationStart.trim() || !input.applicationEnd.trim()) {
    throw new Error('Application start and end dates are required.');
  }
  if (input.applicationStart > input.applicationEnd) {
    throw new Error('Application start date must be on or before the end date.');
  }
  if (!input.instructions.trim() || input.instructions.trim().length < 10) {
    throw new Error('Cycle instructions must be at least 10 characters.');
  }
}

export const cycleService = {
  async getAllCycles(): Promise<AdmissionCycle[]> {
    if (isApiMode()) {
      const res = await apiRequest<{ cycles: AdmissionCycle[] }>('/api/cycles', {
        skipUnauthorizedHandler: true,
      });
      return res.cycles;
    }

    initializeSeedData();
    await simulatedDelay();
    return getCollection<AdmissionCycle>(AAMS_STORAGE_KEYS.CYCLES);
  },

  async getActiveCycle(): Promise<AdmissionCycle | null> {
    if (isApiMode()) {
      try {
        const res = await apiRequest<{ cycle: AdmissionCycle }>('/api/cycles/active', {
          skipUnauthorizedHandler: true,
        });
        return res.cycle;
      } catch (err) {
        if (err instanceof ApiError && err.status === 404) {
          return null;
        }
        throw err;
      }
    }

    initializeSeedData();
    await simulatedDelay();
    const cycles = getCollection<AdmissionCycle>(AAMS_STORAGE_KEYS.CYCLES);
    return cycles.find((cycle) => cycle.status === 'OPEN') ?? cycles[0] ?? null;
  },

  // Admin write routes stay on localStorage until Step B9.
  async createCycle(
    input: SaveCycleInput,
    adminUserId: string
  ): Promise<AdmissionCycle> {
    initializeSeedData();
    await simulatedDelay(90);
    assertAdminAccess();

    const users = getCollection<User>(AAMS_STORAGE_KEYS.USERS);
    const adminUser = users.find((u) => u.id === adminUserId && u.role === 'ADMIN');
    if (!adminUser) {
      throw new Error('Valid Admin user account is required.');
    }

    validateCycleInput(input);

    const cycles = getCollection<AdmissionCycle>(AAMS_STORAGE_KEYS.CYCLES);
    if (
      cycles.some(
        (c) => c.name.trim().toLowerCase() === input.name.trim().toLowerCase()
      )
    ) {
      throw new Error(`Admission cycle "${input.name.trim()}" already exists.`);
    }

    if (input.status === 'OPEN' && cycles.some((c) => c.status === 'OPEN')) {
      throw new Error(
        'Only one admission cycle can be OPEN at a time. Close the existing open cycle first.'
      );
    }

    const created: AdmissionCycle = {
      id: `cyc_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: input.name.trim(),
      academicYear: input.academicYear.trim(),
      status: input.status,
      applicationStart: input.applicationStart.trim(),
      applicationEnd: input.applicationEnd.trim(),
      instructions: input.instructions.trim(),
    };

    const auditLogs = getCollection<AuditLog>(AAMS_STORAGE_KEYS.AUDIT_LOGS);
    const auditEntry: AuditLog = {
      id: `audit_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      actorUserId: adminUser.id,
      entityType: 'CYCLE',
      entityId: created.id,
      action: 'CREATE_CYCLE',
      reason: `Created admission cycle "${created.name}".`,
      beforeSnapshot: JSON.stringify(null),
      afterSnapshot: JSON.stringify(created),
      createdAt: new Date().toISOString(),
    };

    commitCycleAtomically([
      { key: AAMS_STORAGE_KEYS.CYCLES, value: [...cycles, created] },
      { key: AAMS_STORAGE_KEYS.AUDIT_LOGS, value: [auditEntry, ...auditLogs] },
    ]);

    return created;
  },

  async updateCycle(
    cycleId: string,
    input: SaveCycleInput,
    adminUserId: string
  ): Promise<AdmissionCycle> {
    initializeSeedData();
    await simulatedDelay(90);
    assertAdminAccess();

    const users = getCollection<User>(AAMS_STORAGE_KEYS.USERS);
    const adminUser = users.find((u) => u.id === adminUserId && u.role === 'ADMIN');
    if (!adminUser) {
      throw new Error('Valid Admin user account is required.');
    }

    validateCycleInput(input);

    const cycles = getCollection<AdmissionCycle>(AAMS_STORAGE_KEYS.CYCLES);
    const existing = cycles.find((c) => c.id === cycleId);
    if (!existing) {
      throw new Error('Admission cycle not found.');
    }

    if (
      cycles.some(
        (c) =>
          c.id !== cycleId &&
          c.name.trim().toLowerCase() === input.name.trim().toLowerCase()
      )
    ) {
      throw new Error(`Admission cycle "${input.name.trim()}" already exists.`);
    }

    if (
      input.status === 'OPEN' &&
      cycles.some((c) => c.id !== cycleId && c.status === 'OPEN')
    ) {
      throw new Error(
        'Only one admission cycle can be OPEN at a time. Close the currently open cycle first.'
      );
    }

    const updated: AdmissionCycle = {
      ...existing,
      name: input.name.trim(),
      academicYear: input.academicYear.trim(),
      status: input.status,
      applicationStart: input.applicationStart.trim(),
      applicationEnd: input.applicationEnd.trim(),
      instructions: input.instructions.trim(),
    };

    const auditLogs = getCollection<AuditLog>(AAMS_STORAGE_KEYS.AUDIT_LOGS);
    const auditEntry: AuditLog = {
      id: `audit_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      actorUserId: adminUser.id,
      entityType: 'CYCLE',
      entityId: cycleId,
      action: 'UPDATE_CYCLE',
      reason: `Updated admission cycle "${updated.name}".`,
      beforeSnapshot: JSON.stringify(existing),
      afterSnapshot: JSON.stringify(updated),
      createdAt: new Date().toISOString(),
    };

    commitCycleAtomically([
      {
        key: AAMS_STORAGE_KEYS.CYCLES,
        value: cycles.map((c) => (c.id === cycleId ? updated : c)),
      },
      { key: AAMS_STORAGE_KEYS.AUDIT_LOGS, value: [auditEntry, ...auditLogs] },
    ]);

    return updated;
  },
};
