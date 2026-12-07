import { isApiMode } from '../config/dataSource';
import { MIN_PROGRAM_EDIT_REASON_LENGTH, makeDefaultResultConfig } from '../data/resultRules';
import type {
  AcademicGroup,
  AdmissionCycle,
  Application,
  AuditLog,
  Program,
  PublicProgram,
  User,
} from '../data/types';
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

export interface SaveProgramInput {
  cycleId: string;
  unitCode: string;
  name: string;
  description: string;
  totalSeats: number;
  applicationFee: number;
  minSscGpa: number;
  minHscGpa: number;
  minCombinedGpa: number;
  allowedGroups: AcademicGroup[];
  examDate: string;
  examTime: string;
}

function commitProgramAtomically(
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

function validateProgramInput(input: SaveProgramInput): void {
  if (!input.cycleId.trim()) {
    throw new Error('Admission cycle is required.');
  }
  const unit = input.unitCode.trim().toUpperCase();
  if (!unit || unit.length > 6) {
    throw new Error('Unit code must be 1 to 6 characters.');
  }
  if (!input.name.trim() || input.name.trim().length < 3) {
    throw new Error('Program name must be at least 3 characters.');
  }
  if (
    !Number.isFinite(input.totalSeats) ||
    !Number.isInteger(input.totalSeats) ||
    input.totalSeats <= 0
  ) {
    throw new Error('Total seats must be a positive integer.');
  }
  if (!Number.isFinite(input.applicationFee) || input.applicationFee < 0) {
    throw new Error('Application fee must be a non-negative amount.');
  }
  if (!Number.isFinite(input.minSscGpa) || input.minSscGpa < 0 || input.minSscGpa > 5) {
    throw new Error('Minimum SSC GPA must be between 0.00 and 5.00.');
  }
  if (!Number.isFinite(input.minHscGpa) || input.minHscGpa < 0 || input.minHscGpa > 5) {
    throw new Error('Minimum HSC GPA must be between 0.00 and 5.00.');
  }
  if (
    !Number.isFinite(input.minCombinedGpa) ||
    input.minCombinedGpa < 0 ||
    input.minCombinedGpa > 10
  ) {
    throw new Error('Minimum combined GPA must be between 0.00 and 10.00.');
  }
  if (!input.allowedGroups || input.allowedGroups.length === 0) {
    throw new Error('Select at least one allowed HSC academic group.');
  }
  if (!input.examDate.trim() || !input.examTime.trim()) {
    throw new Error('Exam date and time are required.');
  }
}

function didProtectedFieldsChange(prev: Program, next: SaveProgramInput): boolean {
  const prevGroups = [...prev.allowedGroups].sort().join(',');
  const nextGroups = [...new Set(next.allowedGroups)].sort().join(',');
  return (
    prev.applicationFee !== next.applicationFee ||
    prev.minSscGpa !== next.minSscGpa ||
    prev.minHscGpa !== next.minHscGpa ||
    prev.minCombinedGpa !== next.minCombinedGpa ||
    prevGroups !== nextGroups ||
    prev.examDate !== next.examDate.trim() ||
    prev.examTime !== next.examTime.trim()
  );
}

export const programService = {
  // Note: public API does not return resultConfig; admin route needed (B9) for full Program.
  async getProgramsByCycle(cycleId?: string): Promise<Program[]> {
    if (isApiMode()) {
      const path = cycleId
        ? `/api/programs?cycleId=${encodeURIComponent(cycleId)}`
        : '/api/programs';
      const res = await apiRequest<{ programs: PublicProgram[] }>(path, {
        skipUnauthorizedHandler: true,
      });
      return res.programs as Program[];
    }

    initializeSeedData();
    await simulatedDelay();
    const programs = getCollection<Program>(AAMS_STORAGE_KEYS.PROGRAMS);
    if (!cycleId) return programs;
    return programs.filter((program) => program.cycleId === cycleId);
  },

  // Note: public API does not return resultConfig; admin route needed (B9) for full Program.
  async getProgramById(programId: string): Promise<Program | null> {
    if (isApiMode()) {
      try {
        const res = await apiRequest<{ program: PublicProgram }>(
          `/api/programs/${encodeURIComponent(programId)}`,
          { skipUnauthorizedHandler: true }
        );
        return res.program as Program;
      } catch (err) {
        if (err instanceof ApiError && err.status === 404) {
          return null;
        }
        throw err;
      }
    }

    initializeSeedData();
    await simulatedDelay();
    const programs = getCollection<Program>(AAMS_STORAGE_KEYS.PROGRAMS);
    return programs.find((program) => program.id === programId) ?? null;
  },

  // admin route needed (B9)
  async hasProgramApplications(programId: string): Promise<boolean> {
    initializeSeedData();
    await simulatedDelay(40);
    assertAdminAccess();
    const apps = getCollection<Application>(AAMS_STORAGE_KEYS.APPLICATIONS);
    return apps.some((a) => a.programId === programId);
  },

  async createProgram(
    input: SaveProgramInput,
    adminUserId: string
  ): Promise<Program> {
    initializeSeedData();
    await simulatedDelay(90);
    assertAdminAccess();

    const users = getCollection<User>(AAMS_STORAGE_KEYS.USERS);
    const adminUser = users.find((u) => u.id === adminUserId && u.role === 'ADMIN');
    if (!adminUser) {
      throw new Error('Valid Admin user account is required.');
    }

    validateProgramInput(input);

    const cycles = getCollection<AdmissionCycle>(AAMS_STORAGE_KEYS.CYCLES);
    if (!cycles.some((c) => c.id === input.cycleId)) {
      throw new Error('Selected admission cycle was not found.');
    }

    const programs = getCollection<Program>(AAMS_STORAGE_KEYS.PROGRAMS);
    const normUnit = input.unitCode.trim().toUpperCase();
    if (
      programs.some(
        (p) =>
          p.cycleId === input.cycleId &&
          p.unitCode.trim().toUpperCase() === normUnit
      )
    ) {
      throw new Error(`Unit code "${normUnit}" already exists in this cycle.`);
    }

    const created: Program = {
      id: `prog_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      cycleId: input.cycleId,
      unitCode: normUnit,
      name: input.name.trim(),
      description: input.description.trim() || `Undergraduate admission program (${normUnit}).`,
      totalSeats: input.totalSeats,
      applicationFee: input.applicationFee,
      minSscGpa: input.minSscGpa,
      minHscGpa: input.minHscGpa,
      minCombinedGpa: input.minCombinedGpa,
      allowedGroups: Array.from(new Set(input.allowedGroups)),
      examDate: input.examDate.trim(),
      examTime: input.examTime.trim(),
      resultConfig: makeDefaultResultConfig(normUnit),
    };

    const auditLogs = getCollection<AuditLog>(AAMS_STORAGE_KEYS.AUDIT_LOGS);
    const auditEntry: AuditLog = {
      id: `audit_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      actorUserId: adminUser.id,
      entityType: 'PROGRAM',
      entityId: created.id,
      action: 'CREATE_PROGRAM',
      reason: `Created Unit ${created.unitCode} (${created.name}).`,
      beforeSnapshot: JSON.stringify(null),
      afterSnapshot: JSON.stringify(created),
      createdAt: new Date().toISOString(),
    };

    commitProgramAtomically([
      { key: AAMS_STORAGE_KEYS.PROGRAMS, value: [...programs, created] },
      { key: AAMS_STORAGE_KEYS.AUDIT_LOGS, value: [auditEntry, ...auditLogs] },
    ]);

    return created;
  },

  async updateProgram(
    programId: string,
    input: SaveProgramInput,
    adminUserId: string,
    reason?: string
  ): Promise<Program> {
    initializeSeedData();
    await simulatedDelay(90);
    assertAdminAccess();

    const users = getCollection<User>(AAMS_STORAGE_KEYS.USERS);
    const adminUser = users.find((u) => u.id === adminUserId && u.role === 'ADMIN');
    if (!adminUser) {
      throw new Error('Valid Admin user account is required.');
    }

    validateProgramInput(input);

    const programs = getCollection<Program>(AAMS_STORAGE_KEYS.PROGRAMS);
    const existing = programs.find((p) => p.id === programId);
    if (!existing) {
      throw new Error('Admission program not found.');
    }

    const normUnit = input.unitCode.trim().toUpperCase();
    if (
      programs.some(
        (p) =>
          p.id !== programId &&
          p.cycleId === input.cycleId &&
          p.unitCode.trim().toUpperCase() === normUnit
      )
    ) {
      throw new Error(`Unit code "${normUnit}" already exists in this cycle.`);
    }

    const appsExist = getCollection<Application>(AAMS_STORAGE_KEYS.APPLICATIONS).some(
      (a) => a.programId === programId
    );
    const protectedChanged = didProtectedFieldsChange(existing, input);
    const trimmedReason = (reason ?? '').trim();

    if (appsExist && protectedChanged && trimmedReason.length < MIN_PROGRAM_EDIT_REASON_LENGTH) {
      throw new Error(
        `Applications already exist for Unit ${existing.unitCode}. A reason of at least ${MIN_PROGRAM_EDIT_REASON_LENGTH} characters is required to change eligibility criteria, fee, or exam schedule.`
      );
    }

    const updated: Program = {
      ...existing,
      cycleId: input.cycleId,
      unitCode: normUnit,
      name: input.name.trim(),
      description: input.description.trim() || existing.description,
      totalSeats: input.totalSeats,
      applicationFee: input.applicationFee,
      minSscGpa: input.minSscGpa,
      minHscGpa: input.minHscGpa,
      minCombinedGpa: input.minCombinedGpa,
      allowedGroups: Array.from(new Set(input.allowedGroups)),
      examDate: input.examDate.trim(),
      examTime: input.examTime.trim(),
    };

    const nextPrograms = programs.map((p) => (p.id === programId ? updated : p));
    const writes: Array<{ key: string; value: unknown[] }> = [
      { key: AAMS_STORAGE_KEYS.PROGRAMS, value: nextPrograms },
    ];

    if ((appsExist && protectedChanged) || trimmedReason.length > 0) {
      const auditLogs = getCollection<AuditLog>(AAMS_STORAGE_KEYS.AUDIT_LOGS);
      const auditEntry: AuditLog = {
        id: `audit_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        actorUserId: adminUser.id,
        entityType: 'PROGRAM',
        entityId: programId,
        action: 'UPDATE_PROGRAM',
        reason: trimmedReason || `Updated Unit ${updated.unitCode} settings.`,
        beforeSnapshot: JSON.stringify({
          unitCode: existing.unitCode,
          applicationFee: existing.applicationFee,
          minSscGpa: existing.minSscGpa,
          minHscGpa: existing.minHscGpa,
          minCombinedGpa: existing.minCombinedGpa,
          allowedGroups: existing.allowedGroups,
          examDate: existing.examDate,
          examTime: existing.examTime,
        }),
        afterSnapshot: JSON.stringify({
          unitCode: updated.unitCode,
          applicationFee: updated.applicationFee,
          minSscGpa: updated.minSscGpa,
          minHscGpa: updated.minHscGpa,
          minCombinedGpa: updated.minCombinedGpa,
          allowedGroups: updated.allowedGroups,
          examDate: updated.examDate,
          examTime: updated.examTime,
        }),
        createdAt: new Date().toISOString(),
      };
      writes.push({
        key: AAMS_STORAGE_KEYS.AUDIT_LOGS,
        value: [auditEntry, ...auditLogs],
      });
    }

    commitProgramAtomically(writes);
    return updated;
  },
};
