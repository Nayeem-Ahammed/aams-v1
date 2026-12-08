import {
  SEED_APPLICANTS,
  SEED_CYCLES,
  SEED_EXAM_CENTERS,
  SEED_EXAM_ROOMS,
  SEED_NOTICES,
  SEED_PROGRAMS,
  SEED_USERS,
} from './seed';
import type { Applicant, ExamCenter, ExamRoom, User } from './types';

export const AAMS_STORAGE_KEYS = {
  INITIALIZED: 'aams_initialized_v1',
  SESSION: 'aams_session',
  USERS: 'aams_users',
  APPLICANTS: 'aams_applicants',
  ACADEMIC_RECORDS: 'aams_academic_records',
  BOARD_RECORDS: 'aams_board_records',
  CYCLES: 'aams_admission_cycles',
  PROGRAMS: 'aams_programs',
  APPLICATIONS: 'aams_applications',
  DOCUMENTS: 'aams_documents',
  PAYMENTS: 'aams_payments',
  ADMIT_CARDS: 'aams_admit_cards',
  EXAM_CENTERS: 'aams_exam_centers',
  EXAM_ROOMS: 'aams_exam_rooms',
  SEAT_PLANS: 'aams_seat_plans',
  EXAM_MARKS: 'aams_exam_marks',
  RESULTS: 'aams_results',
  MERIT_LISTS: 'aams_merit_lists',
  NOTIFICATIONS: 'aams_notifications',
  NOTICES: 'aams_notices',
  AUDIT_LOGS: 'aams_audit_logs',
} as const;

// DEV-ONLY: Isolated storage namespace support for the M1 browser test runner (/dev/tests).
let activeStorageNamespacePrefix: string | null = null;

export function setTestStorageNamespace(prefix: string | null): void {
  activeStorageNamespacePrefix = prefix;
}

export function getTestStorageNamespace(): string | null {
  return activeStorageNamespacePrefix;
}

export function resolveStorageKey(key: string): string {
  if (!activeStorageNamespacePrefix) return key;
  const suffix = key.startsWith('aams_') ? key.slice('aams_'.length) : key;
  return `${activeStorageNamespacePrefix}${suffix}`;
}

export function getStorageItem(key: string): string | null {
  return localStorage.getItem(resolveStorageKey(key));
}

export function setStorageItem(key: string, value: string): void {
  localStorage.setItem(resolveStorageKey(key), value);
}

export function removeStorageItem(key: string): void {
  localStorage.removeItem(resolveStorageKey(key));
}

export function clearTestStorageNamespace(prefix = 'aams_test_'): void {
  const keysToRemove: string[] = [];
  for (let i = 0; i < localStorage.length; i += 1) {
    const k = localStorage.key(i);
    if (k && k.startsWith(prefix)) {
      keysToRemove.push(k);
    }
  }
  keysToRemove.forEach((k) => localStorage.removeItem(k));
}

export function getCollection<T>(key: string): T[] {
  try {
    const raw = getStorageItem(key);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

export function setCollection<T>(key: string, items: T[]): void {
  setStorageItem(key, JSON.stringify(items));
}

export function initializeSeedData(): void {
  const alreadyInitialized = getStorageItem(AAMS_STORAGE_KEYS.INITIALIZED) === 'true';

  if (!alreadyInitialized) {
    // DEV-ONLY: Initial browser localStorage seed for Phase 1 prototype.
    setCollection(AAMS_STORAGE_KEYS.USERS, SEED_USERS);
    setCollection(AAMS_STORAGE_KEYS.APPLICANTS, SEED_APPLICANTS);
    setCollection(AAMS_STORAGE_KEYS.ACADEMIC_RECORDS, []);
    setCollection(AAMS_STORAGE_KEYS.BOARD_RECORDS, []);
    setCollection(AAMS_STORAGE_KEYS.CYCLES, SEED_CYCLES);
    setCollection(AAMS_STORAGE_KEYS.PROGRAMS, SEED_PROGRAMS);
    setCollection(AAMS_STORAGE_KEYS.APPLICATIONS, []);
    setCollection(AAMS_STORAGE_KEYS.DOCUMENTS, []);
    setCollection(AAMS_STORAGE_KEYS.PAYMENTS, []);
    setCollection(AAMS_STORAGE_KEYS.ADMIT_CARDS, []);
    setCollection(AAMS_STORAGE_KEYS.EXAM_CENTERS, SEED_EXAM_CENTERS);
    setCollection(AAMS_STORAGE_KEYS.EXAM_ROOMS, SEED_EXAM_ROOMS);
    setCollection(AAMS_STORAGE_KEYS.SEAT_PLANS, []);
    setCollection(AAMS_STORAGE_KEYS.EXAM_MARKS, []);
    setCollection(AAMS_STORAGE_KEYS.RESULTS, []);
    setCollection(AAMS_STORAGE_KEYS.MERIT_LISTS, []);
    setCollection(AAMS_STORAGE_KEYS.NOTIFICATIONS, []);
    setCollection(AAMS_STORAGE_KEYS.NOTICES, SEED_NOTICES);
    setCollection(AAMS_STORAGE_KEYS.AUDIT_LOGS, []);

    setStorageItem(AAMS_STORAGE_KEYS.INITIALIZED, 'true');
    return;
  }

  // Ensure F3 seed Applicant user & Applicant record exist, and upgrade legacy DEV-ONLY hashes to SHA-256.
  const existingUsers = getCollection<User>(AAMS_STORAGE_KEYS.USERS);
  const seedById = new Map(SEED_USERS.map((u) => [u.id, u]));
  let usersChanged = false;
  const upgradedUsers = existingUsers.map((u) => {
    const seedMatch = seedById.get(u.id);
    if (
      seedMatch &&
      (!u.passwordHash.startsWith('sha256:') ||
        (u.id === 'usr_admin_1' &&
          (u.email !== seedMatch.email || u.passwordHash !== seedMatch.passwordHash)))
    ) {
      usersChanged = true;
      return {
        ...u,
        email: seedMatch.email,
        passwordHash: seedMatch.passwordHash,
      };
    }
    return u;
  });
  const missingUsers = SEED_USERS.filter(
    (seedUser) => !upgradedUsers.some((u) => u.id === seedUser.id)
  );
  if (usersChanged || missingUsers.length > 0) {
    setCollection(AAMS_STORAGE_KEYS.USERS, [...upgradedUsers, ...missingUsers]);
  }

  const existingApplicants = getCollection<Applicant>(AAMS_STORAGE_KEYS.APPLICANTS);
  const missingApplicants = SEED_APPLICANTS.filter(
    (seedApp) => !existingApplicants.some((a) => a.id === seedApp.id)
  );
  if (missingApplicants.length > 0) {
    setCollection(AAMS_STORAGE_KEYS.APPLICANTS, [...existingApplicants, ...missingApplicants]);
  }

  const existingCycles = getCollection<{ id: string; applicationStart: string }>(
    AAMS_STORAGE_KEYS.CYCLES
  );
  if (
    existingCycles.some(
      (c) => c.id === 'cyc_2026_2027' && c.applicationStart === '2026-12-15'
    )
  ) {
    setCollection(
      AAMS_STORAGE_KEYS.CYCLES,
      existingCycles.map((c) =>
        c.id === 'cyc_2026_2027' && c.applicationStart === '2026-12-15'
          ? { ...c, applicationStart: '2026-12-01' }
          : c
      )
    );
  }

  const existingCenters = getCollection<ExamCenter>(AAMS_STORAGE_KEYS.EXAM_CENTERS);
  if (existingCenters.length === 0) {
    setCollection(AAMS_STORAGE_KEYS.EXAM_CENTERS, SEED_EXAM_CENTERS);
  }

  const existingRooms = getCollection<ExamRoom>(AAMS_STORAGE_KEYS.EXAM_ROOMS);
  if (existingRooms.length === 0) {
    setCollection(AAMS_STORAGE_KEYS.EXAM_ROOMS, SEED_EXAM_ROOMS);
  }
}

// DEV-ONLY: Resets all namespaced localStorage keys and re-seeds demo data.
export function resetDemoData(): void {
  Object.values(AAMS_STORAGE_KEYS).forEach((key) => {
    removeStorageItem(key);
  });
  initializeSeedData();
}

export async function simulatedDelay(ms = 120): Promise<void> {
  if (activeStorageNamespacePrefix) {
    await Promise.resolve();
    return;
  }
  await new Promise((resolve) => setTimeout(resolve, ms));
}
