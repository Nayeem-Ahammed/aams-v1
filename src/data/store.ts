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
import {
  hydratePublicCatalogFromFirestore,
  persistCollectionsDeltaToFirestore,
  registerStoreMemoryHooks,
} from '../services/firestoreRepository';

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
  APPLICATIONS_MIGRATED: 'aams_applications_migrated_v1',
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

// In-memory store backing live Firestore hydration & state (zero runtime localStorage reads/writes).
const memoryCollections = new Map<string, unknown[]>();
const memoryKv = new Map<string, string>();

function cloneList<T>(items: T[]): T[] {
  return structuredClone(items);
}

registerStoreMemoryHooks({
  apply(collections: Record<string, unknown[]>) {
    for (const [k, v] of Object.entries(collections)) {
      memoryCollections.set(k, cloneList(v));
    }
  },
  read() {
    const out: Record<string, unknown[]> = {};
    for (const [k, v] of memoryCollections.entries()) {
      out[k] = cloneList(v);
    }
    return out;
  },
});

export function clearMemoryCollections(): void {
  memoryCollections.clear();
  memoryKv.clear();
}

// DEV-ONLY: Isolated storage namespace support for the M1 browser test runner (/dev/tests) & Vitest tests.
let activeStorageNamespacePrefix: string | null = null;

export function isInTestLocalMode(): boolean {
  const mode = (import.meta as { env?: { MODE?: string } }).env?.MODE;
  return mode === 'test' || activeStorageNamespacePrefix !== null;
}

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
  if (isInTestLocalMode() && typeof localStorage !== 'undefined') {
    return localStorage.getItem(resolveStorageKey(key));
  }
  if (memoryCollections.has(key)) {
    return JSON.stringify(memoryCollections.get(key));
  }
  return memoryKv.get(key) ?? null;
}

export function setStorageItem(key: string, value: string): void {
  if (isInTestLocalMode() && typeof localStorage !== 'undefined') {
    localStorage.setItem(resolveStorageKey(key), value);
    return;
  }
  try {
    const parsed: unknown = JSON.parse(value);
    if (Array.isArray(parsed)) {
      memoryCollections.set(key, parsed);
      return;
    }
  } catch {
    // non-array string value
  }
  memoryKv.set(key, value);
}

export function removeStorageItem(key: string): void {
  if (isInTestLocalMode() && typeof localStorage !== 'undefined') {
    localStorage.removeItem(resolveStorageKey(key));
    return;
  }
  memoryCollections.delete(key);
  memoryKv.delete(key);
}

export function clearTestStorageNamespace(prefix = 'aams_test_'): void {
  if (typeof localStorage === 'undefined') return;
  const keysToRemove: string[] = [];
  for (let i = 0; i < localStorage.length; i += 1) {
    const k = localStorage.key(i);
    if (k && k.startsWith(prefix)) {
      keysToRemove.push(k);
    }
  }
  keysToRemove.forEach((k) => localStorage.removeItem(k));
}

function normalizeLegacyApplicationItem(raw: unknown): Record<string, unknown> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.id !== 'string' || typeof obj.applicantId !== 'string') {
    return null;
  }
  const now = new Date().toISOString();
  const unitId =
    typeof obj.unitId === 'string' && obj.unitId.trim()
      ? obj.unitId
      : typeof obj.programId === 'string'
        ? obj.programId
        : '';
  const programId =
    typeof obj.programId === 'string' && obj.programId.trim() ? obj.programId : unitId;
  const zone = typeof obj.zone === 'string' ? obj.zone : '';
  const createdAt =
    typeof obj.createdAt === 'string' && obj.createdAt.trim()
      ? obj.createdAt
      : typeof obj.submittedAt === 'string' && obj.submittedAt.trim()
        ? obj.submittedAt
        : typeof obj.updatedAt === 'string' && obj.updatedAt.trim()
          ? obj.updatedAt
          : now;
  const updatedAt =
    typeof obj.updatedAt === 'string' && obj.updatedAt.trim() ? obj.updatedAt : createdAt;

  return {
    ...obj,
    programId,
    unitId,
    zone,
    createdAt,
    updatedAt,
  };
}

function needsApplicationMigration(item: unknown): boolean {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return false;
  const obj = item as Record<string, unknown>;
  return (
    typeof obj.unitId !== 'string' ||
    typeof obj.zone !== 'string' ||
    typeof obj.createdAt !== 'string'
  );
}

export function migrateApplicationsStorage(): void {
  if (!isInTestLocalMode()) return;

  const LEGACY_SINGULAR_KEY = 'aams_application';
  const rawMain = getStorageItem(AAMS_STORAGE_KEYS.APPLICATIONS);
  const rawLegacy = getStorageItem(LEGACY_SINGULAR_KEY);
  const alreadyMarked = getStorageItem(AAMS_STORAGE_KEYS.APPLICATIONS_MIGRATED) === 'true';

  if (alreadyMarked && rawLegacy === null && rawMain !== null) {
    try {
      const quickParsed: unknown = JSON.parse(rawMain);
      if (Array.isArray(quickParsed) && !quickParsed.some(needsApplicationMigration)) {
        return;
      }
    } catch {
      return;
    }
  }

  let migratedItems: Record<string, unknown>[] = [];
  let changed = false;

  if (rawMain !== null) {
    try {
      const parsed: unknown = JSON.parse(rawMain);
      if (Array.isArray(parsed)) {
        for (const entry of parsed) {
          if (needsApplicationMigration(entry)) {
            changed = true;
          }
          const normalized = normalizeLegacyApplicationItem(entry);
          if (normalized) {
            migratedItems.push(normalized);
          }
        }
      } else if (parsed && typeof parsed === 'object') {
        const normalized = normalizeLegacyApplicationItem(parsed);
        if (normalized) {
          migratedItems.push(normalized);
        }
        changed = true;
      }
    } catch {
      // Ignore malformed JSON
    }
  }

  if (rawLegacy !== null) {
    try {
      const parsedLegacy: unknown = JSON.parse(rawLegacy);
      const legacyList = Array.isArray(parsedLegacy) ? parsedLegacy : [parsedLegacy];
      const existingIds = new Set(migratedItems.map((m) => m.id));
      for (const entry of legacyList) {
        const normalized = normalizeLegacyApplicationItem(entry);
        if (normalized && !existingIds.has(normalized.id)) {
          migratedItems.push(normalized);
          existingIds.add(normalized.id);
        }
      }
      changed = true;
    } catch {
      // Ignore malformed legacy JSON
    }
    removeStorageItem(LEGACY_SINGULAR_KEY);
  }

  if (changed) {
    setStorageItem(AAMS_STORAGE_KEYS.APPLICATIONS, JSON.stringify(migratedItems));
  }
  setStorageItem(AAMS_STORAGE_KEYS.APPLICATIONS_MIGRATED, 'true');
}

function normalizeSeatPlanItems<T>(items: unknown[]): T[] {
  return items.map((item) => {
    if (!item || typeof item !== 'object') return item;
    const seat = item as Record<string, unknown>;
    if (seat.status === 'draft' || seat.status === 'published') {
      return {
        ...seat,
        isPublished: seat.status === 'published',
      };
    }
    return {
      ...seat,
      status: seat.isPublished === true ? 'published' : 'draft',
    };
  }) as T[];
}

export function getCollection<T>(key: string): T[] {
  if (!isInTestLocalMode()) {
    const items = (memoryCollections.get(key) ?? []) as unknown[];
    if (key === AAMS_STORAGE_KEYS.SEAT_PLANS) {
      return normalizeSeatPlanItems<T>(cloneList(items));
    }
    return cloneList(items) as T[];
  }

  try {
    if (key === AAMS_STORAGE_KEYS.APPLICATIONS) {
      migrateApplicationsStorage();
    }
    const raw = getStorageItem(key);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    if (key === AAMS_STORAGE_KEYS.SEAT_PLANS) {
      return normalizeSeatPlanItems<T>(parsed);
    }
    return parsed as T[];
  } catch {
    return [];
  }
}

export function setCollection<T>(key: string, items: T[]): void {
  if (!isInTestLocalMode()) {
    memoryCollections.set(key, cloneList(items as unknown[]));
    return;
  }
  setStorageItem(key, JSON.stringify(items));
}

export async function commitCollectionsAtomically(
  writes: Array<{ key: string; value: unknown[] }>
): Promise<void> {
  if (writes.length === 0) return;

  if (isInTestLocalMode()) {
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
    return;
  }

  const previousState: Record<string, unknown[]> = {};
  for (const [k, v] of memoryCollections.entries()) {
    previousState[k] = cloneList(v);
  }

  try {
    writes.forEach(({ key, value }) => {
      memoryCollections.set(key, cloneList(value));
    });
    await persistCollectionsDeltaToFirestore(previousState, writes);
  } catch (err) {
    writes.forEach(({ key }) => {
      if (key in previousState) {
        memoryCollections.set(key, previousState[key]);
      } else {
        memoryCollections.delete(key);
      }
    });
    throw err;
  }
}

export async function commitCollection<T>(key: string, items: T[]): Promise<void> {
  await commitCollectionsAtomically([{ key, value: items as unknown[] }]);
}

export async function ensurePublicCatalogLoaded(): Promise<void> {
  if (isInTestLocalMode()) {
    initializeSeedData();
    return;
  }
  await hydratePublicCatalogFromFirestore();
}

export function initializeSeedData(): void {
  // Live runtime uses Firestore rather than localStorage seeding.
  if (!isInTestLocalMode()) {
    return;
  }

  const alreadyInitialized = getStorageItem(AAMS_STORAGE_KEYS.INITIALIZED) === 'true';

  if (!alreadyInitialized) {
    setCollection(AAMS_STORAGE_KEYS.USERS, SEED_USERS);
    setCollection(AAMS_STORAGE_KEYS.APPLICANTS, SEED_APPLICANTS);
    setCollection(AAMS_STORAGE_KEYS.ACADEMIC_RECORDS, []);
    setCollection(AAMS_STORAGE_KEYS.BOARD_RECORDS, []);
    setCollection(AAMS_STORAGE_KEYS.CYCLES, SEED_CYCLES);
    setCollection(AAMS_STORAGE_KEYS.PROGRAMS, SEED_PROGRAMS);
    if (
      getStorageItem(AAMS_STORAGE_KEYS.APPLICATIONS) === null &&
      getStorageItem('aams_application') === null
    ) {
      setCollection(AAMS_STORAGE_KEYS.APPLICATIONS, []);
    }
    migrateApplicationsStorage();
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

  migrateApplicationsStorage();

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

// DEV-ONLY: Resets test localStorage keys and re-seeds demo data in test mode.
export function resetDemoData(): void {
  if (!isInTestLocalMode()) {
    clearMemoryCollections();
    return;
  }
  Object.values(AAMS_STORAGE_KEYS).forEach((key) => {
    removeStorageItem(key);
  });
  initializeSeedData();
}

export async function simulatedDelay(ms = 120): Promise<void> {
  if (isInTestLocalMode()) {
    await Promise.resolve();
    return;
  }
  // Live runtime uses real Firestore calls directly without artificial delay
  void ms;
  await Promise.resolve();
}
