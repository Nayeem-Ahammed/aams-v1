import type { User as FirebaseUser } from 'firebase/auth';
import {
  collection,
  deleteField,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  where,
  writeBatch,
  type DocumentData,
} from 'firebase/firestore';
import { SEED_CYCLES, SEED_EXAM_CENTERS, SEED_EXAM_ROOMS, SEED_NOTICES, SEED_PROGRAMS } from '../data/seed';
import type {
  AcademicGroup,
  AcademicRecord,
  AdmissionCycle,
  AdmitCard,
  Applicant,
  Application,
  ApplicationFormData,
  AuditLog,
  BoardStudentRecord,
  Document as AamsDocument,
  ExamCenter,
  ExamMarks,
  ExamRoom,
  MeritList,
  Notice,
  Notification,
  Payment,
  PaymentAttempt,
  Program,
  Result,
  SeatPlan,
  User,
  UserRole,
} from '../data/types';
import { auth, db } from '../firebase';
import { handleFirestoreError, OperationType } from '../lib/firestoreErrors';

export type FirebasePortalRole = 'applicant' | 'student' | 'admin';

export interface LegacyImportStatus {
  completed: boolean;
  importedByUid?: string;
  importedByEmail?: string;
  counts?: Record<string, number>;
  completedAtIso?: string;
}

const BOOTSTRAPPED_ADMIN_EMAIL = 'nayeem.ahammed01@gmail.com';
const VALID_ID_REGEX = /^[a-zA-Z0-9_-]+$/;
const MAX_BATCH_OPS = 350;

// In-memory store keys mirrored from src/data/store.ts to avoid circular imports
const KEY_USERS = 'aams_users';
const KEY_APPLICANTS = 'aams_applicants';
const KEY_ACADEMIC_RECORDS = 'aams_academic_records';
const KEY_BOARD_RECORDS = 'aams_board_records';
const KEY_CYCLES = 'aams_admission_cycles';
const KEY_PROGRAMS = 'aams_programs';
const KEY_APPLICATIONS = 'aams_applications';
const KEY_DOCUMENTS = 'aams_documents';
const KEY_PAYMENTS = 'aams_payments';
const KEY_ADMIT_CARDS = 'aams_admit_cards';
const KEY_EXAM_CENTERS = 'aams_exam_centers';
const KEY_EXAM_ROOMS = 'aams_exam_rooms';
const KEY_SEAT_PLANS = 'aams_seat_plans';
const KEY_EXAM_MARKS = 'aams_exam_marks';
const KEY_RESULTS = 'aams_results';
const KEY_MERIT_LISTS = 'aams_merit_lists';
const KEY_NOTIFICATIONS = 'aams_notifications';
const KEY_NOTICES = 'aams_notices';
const KEY_AUDIT_LOGS = 'aams_audit_logs';

type MemoryMutator = (collections: Record<string, unknown[]>) => void;

let applyCollectionsToMemory: MemoryMutator | null = null;
let readCollectionsFromMemory: (() => Record<string, unknown[]>) | null = null;

export function registerStoreMemoryHooks(hooks: {
  apply: MemoryMutator;
  read: () => Record<string, unknown[]>;
}): void {
  applyCollectionsToMemory = hooks.apply;
  readCollectionsFromMemory = hooks.read;
}

// Track remote doc snapshots so updates preserve server createdAt, immutable foreign keys,
// and skip redundant no-op writes.
const remoteSnapshots = new Map<string, Map<string, Record<string, unknown>>>();
const adminRoleCache = new Map<string, boolean>();

let publicCatalogPromise: Promise<void> | null = null;
let publicCatalogHydrated = false;
let userHydrationPromise: Promise<void> | null = null;
let userHydratedUid: string | null = null;
let currentSignedInUser: User | null = null;
let currentFirebaseRole: FirebasePortalRole | null = null;

export function getActiveMemoryUser(): User | null {
  return currentSignedInUser;
}

export function getActiveFirebaseRole(): FirebasePortalRole | null {
  return currentFirebaseRole;
}

export function clearFirebaseSessionState(): void {
  currentSignedInUser = null;
  currentFirebaseRole = null;
  userHydratedUid = null;
  userHydrationPromise = null;
  publicCatalogPromise = null;
  publicCatalogHydrated = false;
  remoteSnapshots.clear();
}

function getCollectionSnapshotMap(collectionName: string): Map<string, Record<string, unknown>> {
  let map = remoteSnapshots.get(collectionName);
  if (!map) {
    map = new Map<string, Record<string, unknown>>();
    remoteSnapshots.set(collectionName, map);
  }
  return map;
}

export function getRemoteDocSnapshot(
  collectionName: string,
  docId: string
): Record<string, unknown> | null {
  return getCollectionSnapshotMap(collectionName).get(docId) ?? null;
}

export function getRemoteCollectionIds(collectionName: string): string[] {
  return Array.from(getCollectionSnapshotMap(collectionName).keys());
}

export function sanitizeId(raw: string, fallback: string): string {
  const cleaned = String(raw || '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
  return cleaned && VALID_ID_REGEX.test(cleaned) ? cleaned : fallback;
}

export function clampString(val: unknown, maxLen: number): string | undefined {
  if (typeof val !== 'string') return undefined;
  const trimmed = val.trim();
  if (!trimmed) return undefined;
  return trimmed.slice(0, maxLen);
}

export function clampDataUrl(val: unknown, maxLen: number): string | undefined {
  if (typeof val !== 'string') return undefined;
  const trimmed = val.trim();
  if (!trimmed || trimmed.length > maxLen) return undefined;
  return trimmed;
}

export function stripUndefinedDeep<T>(value: T): T {
  if (Array.isArray(value)) {
    return value
      .filter((item) => item !== undefined)
      .map((item) => stripUndefinedDeep(item)) as unknown as T;
  }
  if (value && typeof value === 'object' && !(value instanceof Date)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) {
        out[k] = stripUndefinedDeep(v);
      }
    }
    return out as T;
  }
  return value;
}

export function toAppRole(role: FirebasePortalRole | string | undefined): UserRole {
  return role === 'admin' || role === 'ADMIN' ? 'ADMIN' : 'APPLICANT';
}

export function toFirebaseRole(role: UserRole | string | undefined): FirebasePortalRole {
  if (role === 'ADMIN' || role === 'admin') return 'admin';
  if (role === 'student') return 'student';
  return 'applicant';
}

export async function isFirebaseAdminUser(firebaseUser: FirebaseUser | null): Promise<boolean> {
  if (!firebaseUser || !firebaseUser.email) {
    return false;
  }
  return firebaseUser.email.trim().toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL;
}

function stableComparableString(obj: Record<string, unknown>): string {
  const clone: Record<string, unknown> = {};
  for (const key of Object.keys(obj).sort()) {
    if (key === 'createdAt' || key === 'updatedAt') continue;
    clone[key] = obj[key];
  }
  return JSON.stringify(clone);
}

async function commitWriteBatches(
  operations: Array<{
    type: 'set' | 'update' | 'delete';
    collectionName: string;
    docId: string;
    data?: Record<string, unknown>;
    rawCacheData?: Record<string, unknown>;
  }>
): Promise<void> {
  if (operations.length === 0) return;

  for (let i = 0; i < operations.length; i += MAX_BATCH_OPS) {
    const chunk = operations.slice(i, i + MAX_BATCH_OPS);
    const batch = writeBatch(db);
    const targetDesc = chunk
      .slice(0, 3)
      .map((op) => `${op.collectionName}/${op.docId}`)
      .join(', ');

    for (const op of chunk) {
      const ref = doc(db, op.collectionName, op.docId);
      if (op.type === 'delete') {
        batch.delete(ref);
      } else if (op.type === 'update') {
        batch.update(ref, op.data as DocumentData);
      } else {
        batch.set(ref, op.data as DocumentData);
      }
    }

    try {
      await batch.commit();
      for (const op of chunk) {
        const snapMap = getCollectionSnapshotMap(op.collectionName);
        if (op.type === 'delete') {
          snapMap.delete(op.docId);
        } else if (op.rawCacheData) {
          snapMap.set(op.docId, op.rawCacheData);
        }
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, targetDesc || 'batch');
    }
  }
}

export async function ensureAdminCatalogSeeded(firebaseUser: FirebaseUser): Promise<void> {
  const admin = await isFirebaseAdminUser(firebaseUser);
  if (!admin) return;

  const sentinelPath = 'appMeta/catalogSeed';
  try {
    const [metaSnap, cyclesSnap] = await Promise.all([
      getDoc(doc(db, 'appMeta', 'catalogSeed')),
      getDocs(query(collection(db, 'cycles'), limit(1))),
    ]);

    if (metaSnap.exists() || !cyclesSnap.empty) {
      return;
    }

    const ops: Parameters<typeof commitWriteBatches>[0] = [];
    for (const cycle of SEED_CYCLES) {
      const id = sanitizeId(cycle.id, 'cyc');
      const payload = buildCyclePayload({ ...cycle, id }, null);
      ops.push({
        type: 'set',
        collectionName: 'cycles',
        docId: id,
        data: { ...payload, createdAt: serverTimestamp(), updatedAt: serverTimestamp() },
        rawCacheData: { ...payload, createdAt: new Date() },
      });
    }

    for (const program of SEED_PROGRAMS) {
      const id = sanitizeId(program.id, 'prog');
      const payload = buildCoursePayload({ ...program, id });
      ops.push({
        type: 'set',
        collectionName: 'courses',
        docId: id,
        data: { ...payload, createdAt: serverTimestamp(), updatedAt: serverTimestamp() },
        rawCacheData: { ...payload, createdAt: new Date() },
      });
    }

    for (const notice of SEED_NOTICES) {
      const id = sanitizeId(notice.id, 'not');
      const payload = buildNoticePayload({ ...notice, id });
      ops.push({
        type: 'set',
        collectionName: 'notices',
        docId: id,
        data: { ...payload, createdAt: serverTimestamp(), updatedAt: serverTimestamp() },
        rawCacheData: { ...payload, createdAt: new Date() },
      });
    }

    for (const center of SEED_EXAM_CENTERS) {
      const id = sanitizeId(center.id, 'cen');
      const payload = buildExamCenterPayload({ ...center, id });
      ops.push({
        type: 'set',
        collectionName: 'examCenters',
        docId: id,
        data: { ...payload, createdAt: serverTimestamp(), updatedAt: serverTimestamp() },
        rawCacheData: { ...payload, createdAt: new Date() },
      });
    }

    for (const room of SEED_EXAM_ROOMS) {
      const id = sanitizeId(room.id, 'room');
      const payload = buildExamRoomPayload({ ...room, id });
      ops.push({
        type: 'set',
        collectionName: 'examRooms',
        docId: id,
        data: { ...payload, createdAt: serverTimestamp(), updatedAt: serverTimestamp() },
        rawCacheData: { ...payload, createdAt: new Date() },
      });
    }

    ops.push({
      type: 'set',
      collectionName: 'appMeta',
      docId: 'catalogSeed',
      data: {
        id: 'catalogSeed',
        completed: true,
        importedByUid: sanitizeId(firebaseUser.uid, 'admin'),
        importedByEmail: clampString(firebaseUser.email, 180) ?? BOOTSTRAPPED_ADMIN_EMAIL,
        completedAtIso: new Date().toISOString(),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
      rawCacheData: { id: 'catalogSeed', completed: true, createdAt: new Date() },
    });

    await commitWriteBatches(ops);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, sentinelPath);
  }
}

function isPermissionDeniedError(error: unknown): boolean {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const code = String((error as { code: unknown }).code || '');
    if (code === 'permission-denied' || code === 'firestore/permission-denied') {
      return true;
    }
  }
  if (error instanceof Error) {
    const msg = error.message.toLowerCase();
    return msg.includes('permission-denied') || msg.includes('missing or insufficient permissions');
  }
  return false;
}

export async function ensureSignedInUserDocuments(
  firebaseUser: FirebaseUser,
  expectedRole?: UserRole,
  initialProfile?: { fullName?: string; phone?: string }
): Promise<{ user: User; applicant: Applicant; firebaseRole: FirebasePortalRole }> {
  if (!firebaseUser.email) {
    throw new Error('A valid email address is required to sign in.');
  }

  if (typeof firebaseUser.getIdToken === 'function') {
    await firebaseUser.getIdToken(true).catch(() => undefined);
  }

  const uid = sanitizeId(firebaseUser.uid, 'user');
  const isAdmin = await isFirebaseAdminUser(firebaseUser);
  const effectiveFirebaseRole: FirebasePortalRole =
    expectedRole === 'ADMIN'
      ? isAdmin
        ? 'admin'
        : (() => {
            throw new Error('This account does not have administrator access.');
          })()
      : isAdmin
        ? 'admin'
        : 'applicant';

  const userRef = doc(db, 'users', uid);
  const userPath = `users/${uid}`;
  let existingUserData: Record<string, unknown> | null = null;
  try {
    const snap = await getDoc(userRef);
    if (snap.exists()) {
      existingUserData = snap.data() as Record<string, unknown>;
    }
  } catch (error) {
    if (isPermissionDeniedError(error)) {
      console.warn(
        `[Firestore Read Warning] ${userPath} read denied; attempting to initialize user document.`,
        error
      );
    } else {
      console.error('[Firestore Read Error]', userPath, error);
      handleFirestoreError(error, OperationType.GET, userPath);
    }
  }

  if (existingUserData && existingUserData.isActive === false) {
    throw new Error('This account is deactivated. Contact the admission office.');
  }

  // Check students/{uid} directly first (and do not block login/registration if missing — create it below)
  const studentRef = doc(db, 'students', uid);
  const studentPath = `students/${uid}`;
  let existingStudentDoc: { id: string; data: Record<string, unknown> } | null = null;
  let directStudentReadDenied = false;
  try {
    const directStudentSnap = await getDoc(studentRef);
    if (directStudentSnap.exists()) {
      existingStudentDoc = {
        id: directStudentSnap.id,
        data: directStudentSnap.data() as Record<string, unknown>,
      };
    }
  } catch (error) {
    if (isPermissionDeniedError(error)) {
      directStudentReadDenied = true;
      console.warn(
        `[Firestore Read Warning] ${studentPath} read denied; will attempt to create student profile if missing.`,
        error
      );
    } else {
      console.error('[Firestore Read Error]', studentPath, error);
      handleFirestoreError(error, OperationType.GET, studentPath);
    }
  }

  // Only query legacy student docs by userId/uid during login/session restore (not brand-new registration).
  if (!existingStudentDoc && !initialProfile && !directStudentReadDenied) {
    try {
      const stuQuery = query(
        collection(db, 'students'),
        where('userId', '==', uid),
        limit(1)
      );
      const stuSnap = await getDocs(stuQuery);
      if (!stuSnap.empty) {
        const first = stuSnap.docs[0];
        existingStudentDoc = {
          id: first.id,
          data: first.data() as Record<string, unknown>,
        };
      }
    } catch (error) {
      if (isPermissionDeniedError(error)) {
        try {
          const fallbackStuQuery = query(
            collection(db, 'students'),
            where('uid', '==', uid),
            limit(1)
          );
          const fallbackSnap = await getDocs(fallbackStuQuery);
          if (!fallbackSnap.empty) {
            const first = fallbackSnap.docs[0];
            existingStudentDoc = {
              id: first.id,
              data: first.data() as Record<string, unknown>,
            };
          }
        } catch (fallbackErr) {
          if (isPermissionDeniedError(fallbackErr)) {
            console.warn(
              '[Firestore Rules Compatibility] Student lookup query denied; creating students/{uid} profile directly.'
            );
          } else {
            console.error('[Firestore Read Error]', studentPath, fallbackErr);
            handleFirestoreError(fallbackErr, OperationType.LIST, 'students');
          }
        }
      } else {
        console.error('[Firestore Read Error]', studentPath, error);
        handleFirestoreError(error, OperationType.LIST, 'students');
      }
    }
  }

  const email = clampString(firebaseUser.email.toLowerCase(), 180) ?? `${uid}@firebase.local`;
  const displayName =
    clampString(initialProfile?.fullName, 120) ||
    clampString(existingStudentDoc?.data?.fullName, 120) ||
    clampString(existingUserData?.fullName, 120) ||
    clampString(firebaseUser.displayName, 120) ||
    clampString(email.split('@')[0], 120) ||
    'Portal User';
  const phone =
    clampString(initialProfile?.phone, 32) ??
    clampString(existingStudentDoc?.data?.phone, 32) ??
    clampString(existingUserData?.phone, 32) ??
    clampString(firebaseUser.phoneNumber, 32) ??
    '';
  const photoUrl = clampString(firebaseUser.photoURL, 500);
  const studentId = existingStudentDoc?.id || uid;

  const userOps: Parameters<typeof commitWriteBatches>[0] = [];
  const studentOps: Parameters<typeof commitWriteBatches>[0] = [];

  if (!existingUserData) {
    const createdUserPayload: Record<string, unknown> = stripUndefinedDeep({
      id: uid,
      uid,
      studentId,
      email,
      fullName: displayName,
      ...(phone ? { phone } : {}),
      role: effectiveFirebaseRole,
      isActive: true,
      ...(photoUrl ? { photoUrl } : {}),
    });
    userOps.push({
      type: 'set',
      collectionName: 'users',
      docId: uid,
      data: {
        ...createdUserPayload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
      rawCacheData: { ...createdUserPayload, createdAt: new Date() },
    });
  } else {
    getCollectionSnapshotMap('users').set(uid, existingUserData);
    const updatePayload: Record<string, unknown> = {};
    if (existingUserData.fullName !== displayName) updatePayload.fullName = displayName;
    if (phone && existingUserData.phone !== phone) updatePayload.phone = phone;
    if (photoUrl && existingUserData.photoUrl !== photoUrl) updatePayload.photoUrl = photoUrl;
    if (Object.keys(updatePayload).length > 0) {
      userOps.push({
        type: 'update',
        collectionName: 'users',
        docId: uid,
        data: { ...updatePayload, updatedAt: serverTimestamp() },
        rawCacheData: { ...existingUserData, ...updatePayload },
      });
    }
  }

  if (!existingStudentDoc) {
    const newStudentPayload: Record<string, unknown> = stripUndefinedDeep({
      id: studentId,
      uid,
      userId: uid,
      role: effectiveFirebaseRole,
      email,
      fullName: displayName,
      phone,
      quota: 'General',
    });
    studentOps.push({
      type: 'set',
      collectionName: 'students',
      docId: studentId,
      data: {
        ...newStudentPayload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
      rawCacheData: { ...newStudentPayload, createdAt: new Date() },
    });
    existingStudentDoc = { id: studentId, data: newStudentPayload };
  } else {
    getCollectionSnapshotMap('students').set(existingStudentDoc.id, existingStudentDoc.data);
  }

  if (studentOps.length > 0) {
    await commitWriteBatches(studentOps);
  }

  if (userOps.length > 0) {
    try {
      await commitWriteBatches(userOps);
    } catch (userWriteErr) {
      if (isPermissionDeniedError(userWriteErr)) {
        console.warn(
          `[Firestore Rules Compatibility] Could not sync users/${uid}; continuing with students/${studentId}.`,
          userWriteErr
        );
      } else {
        throw userWriteErr;
      }
    }
  }

  if (effectiveFirebaseRole === 'admin') {
    try {
      await setDoc(
        doc(db, 'admins', uid),
        {
          userId: uid,
          grantedBy: uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
    } catch (error) {
      console.error('[Admin Marker Error]', error);
    }
    try {
      await ensureAdminCatalogSeeded(firebaseUser);
    } catch (error) {
      console.error('[Admin Catalog Seed Error]', error);
    }
  }

  const createdAtIso =
    timestampToIso(existingStudentDoc?.data?.createdAt) ||
    timestampToIso(existingUserData?.createdAt) ||
    new Date().toISOString();
  const user: User = {
    id: uid,
    email,
    passwordHash: '',
    role: toAppRole(effectiveFirebaseRole),
    fullName: displayName,
    phone,
    isActive: existingUserData?.isActive !== false,
    createdAt: createdAtIso,
  };

  const applicant = studentDocToApplicant(existingStudentDoc.id, existingStudentDoc.data);
  currentSignedInUser = user;
  currentFirebaseRole = effectiveFirebaseRole;

  return {
    user,
    applicant,
    firebaseRole: effectiveFirebaseRole,
  };
}

function timestampToIso(val: unknown): string {
  if (!val) return '';
  if (typeof val === 'string') return val;
  if (val instanceof Date) return val.toISOString();
  if (typeof val === 'object' && val !== null) {
    const obj = val as { toDate?: () => Date; toMillis?: () => number; seconds?: number };
    if (typeof obj.toDate === 'function') {
      return obj.toDate().toISOString();
    }
    if (typeof obj.toMillis === 'function') {
      return new Date(obj.toMillis()).toISOString();
    }
    if (typeof obj.seconds === 'number') {
      return new Date(obj.seconds * 1000).toISOString();
    }
  }
  return '';
}

function studentDocToApplicant(studentId: string, data: Record<string, unknown>): Applicant {
  return stripUndefinedDeep({
    id: studentId,
    userId: String(data.userId ?? data.uid ?? ''),
    dateOfBirth: String(data.dateOfBirth ?? ''),
    gender: String(data.gender ?? ''),
    guardianName: String(data.guardianName ?? ''),
    address: String(data.address ?? data.presentAddress ?? ''),
    quota: String(data.quota ?? 'General'),
    nationality: typeof data.nationality === 'string' ? data.nationality : undefined,
    religion: typeof data.religion === 'string' ? data.religion : undefined,
    bloodGroup: typeof data.bloodGroup === 'string' ? data.bloodGroup : undefined,
    fatherName: typeof data.fatherName === 'string' ? data.fatherName : undefined,
    motherName: typeof data.motherName === 'string' ? data.motherName : undefined,
    guardianPhone: typeof data.guardianPhone === 'string' ? data.guardianPhone : undefined,
    guardianOccupation:
      typeof data.guardianOccupation === 'string' ? data.guardianOccupation : undefined,
    presentAddress: typeof data.presentAddress === 'string' ? data.presentAddress : undefined,
    permanentAddress:
      typeof data.permanentAddress === 'string' ? data.permanentAddress : undefined,
    sameAsPresentAddress:
      typeof data.sameAsPresentAddress === 'boolean' ? data.sameAsPresentAddress : undefined,
    district: typeof data.district === 'string' ? data.district : undefined,
    profilePhotoDataUrl:
      typeof data.profilePhotoDataUrl === 'string' ? data.profilePhotoDataUrl : undefined,
    isDemo: typeof data.isDemo === 'boolean' ? data.isDemo : undefined,
  });
}

function studentDocToAcademicRecord(
  studentId: string,
  data: Record<string, unknown>
): AcademicRecord | null {
  if (!data.sscRoll && !data.hscRoll) return null;
  return stripUndefinedDeep({
    id: String(data.academicRecordId ?? `acad_${studentId}`),
    applicantId: studentId,
    sscBoard: String(data.sscBoard ?? ''),
    sscRoll: String(data.sscRoll ?? ''),
    sscYear: Number(data.sscYear ?? 2024),
    sscGroup: (data.sscGroup as AcademicGroup) ?? 'SCIENCE',
    sscGpa: Number(data.sscGpa ?? 0),
    hscBoard: String(data.hscBoard ?? ''),
    hscRoll: String(data.hscRoll ?? ''),
    hscYear: Number(data.hscYear ?? 2026),
    hscGroup: (data.hscGroup as AcademicGroup) ?? 'SCIENCE',
    hscGpa: Number(data.hscGpa ?? 0),
    isDemo: typeof data.isDemo === 'boolean' ? data.isDemo : undefined,
  });
}

function cycleDocToModel(id: string, data: Record<string, unknown>): AdmissionCycle {
  return {
    id,
    name: String(data.name ?? 'Admission Cycle'),
    academicYear: String(data.academicYear ?? '2026-2027'),
    status: (data.status as AdmissionCycle['status']) ?? 'OPEN',
    applicationStart: String(data.applicationStart ?? '2026-01-01'),
    applicationEnd: String(data.applicationEnd ?? '2026-12-31'),
    instructions: String(data.instructions ?? 'Complete your online admission application.'),
  };
}

function courseDocToProgram(id: string, data: Record<string, unknown>): Program {
  return {
    id,
    cycleId: String(data.cycleId ?? 'cyc_2026_2027'),
    unitCode: String(data.unitCode ?? 'A'),
    name: String(data.name ?? 'Admission Unit'),
    description: String(data.description ?? ''),
    totalSeats: Number(data.totalSeats ?? 100),
    applicationFee: Number(data.applicationFee ?? 0),
    minSscGpa: Number(data.minSscGpa ?? 0),
    minHscGpa: Number(data.minHscGpa ?? 0),
    minCombinedGpa: Number(data.minCombinedGpa ?? 0),
    allowedGroups: Array.isArray(data.allowedGroups)
      ? (data.allowedGroups as AcademicGroup[])
      : ['SCIENCE'],
    examDate: String(data.examDate ?? ''),
    examTime: String(data.examTime ?? ''),
    resultConfig: (data.resultConfig as Program['resultConfig']) ?? {
      marksDistribution: { sections: [], totalMaxMarks: 100 },
      passMark: 40,
      enableGpaScale: false,
      gradingScale: [],
      tieBreakers: ['TOTAL_MARKS', 'HSC_GPA', 'SSC_GPA'],
      unresolvedTiePolicy: 'Tie - Manual Review Required',
    },
  };
}

function noticeDocToModel(id: string, data: Record<string, unknown>): Notice {
  return stripUndefinedDeep({
    id,
    cycleId: String(data.cycleId ?? 'cyc_2026_2027'),
    title: String(data.title ?? ''),
    publishedDate: String(data.publishedDate ?? ''),
    pdfLabel: String(data.pdfLabel ?? 'PDF'),
    summary: typeof data.summary === 'string' ? data.summary : undefined,
    category: typeof data.category === 'string' ? data.category : undefined,
    attachmentFileName:
      typeof data.attachmentFileName === 'string' ? data.attachmentFileName : undefined,
    attachmentSizeBytes:
      typeof data.attachmentSizeBytes === 'number' ? data.attachmentSizeBytes : undefined,
    isActive: typeof data.isActive === 'boolean' ? data.isActive : data.isPublished !== false,
  });
}

function applicationDocToModel(id: string, data: Record<string, unknown>): Application {
  const createdAt =
    clampString(data.appCreatedAt, 64) || timestampToIso(data.createdAt) || new Date().toISOString();
  const updatedAt =
    clampString(data.appUpdatedAt, 64) || timestampToIso(data.updatedAt) || createdAt;
  return stripUndefinedDeep({
    id,
    applicantId: String(data.applicantId ?? data.studentId ?? ''),
    cycleId: String(data.cycleId ?? ''),
    programId: String(data.programId ?? data.courseId ?? ''),
    unitId: typeof data.unitId === 'string' ? data.unitId : String(data.programId ?? data.courseId ?? ''),
    zone: typeof data.zone === 'string' ? data.zone : '',
    applicationNo: String(data.applicationNo ?? ''),
    status: (data.status as Application['status']) ?? 'DRAFT',
    eligibilityStatus:
      data.eligibilityStatus === 'INELIGIBLE' ? 'INELIGIBLE' : 'ELIGIBLE',
    documentsAutoAttached:
      typeof data.documentsAutoAttached === 'boolean' ? data.documentsAutoAttached : undefined,
    rejectionReason:
      typeof data.rejectionReason === 'string' ? data.rejectionReason : undefined,
    exceptionReasons: Array.isArray(data.exceptionReasons)
      ? (data.exceptionReasons as string[])
      : undefined,
    submittedAt: typeof data.submittedAt === 'string' ? data.submittedAt : undefined,
    createdAt,
    updatedAt,
    formSnapshot:
      data.formSnapshot && typeof data.formSnapshot === 'object'
        ? (data.formSnapshot as ApplicationFormData)
        : undefined,
    isDemo: typeof data.isDemo === 'boolean' ? data.isDemo : undefined,
  });
}

function paymentDocToModel(id: string, data: Record<string, unknown>): Payment {
  const createdAt =
    clampString(data.payCreatedAt, 64) || timestampToIso(data.createdAt) || new Date().toISOString();
  const updatedAt =
    clampString(data.payUpdatedAt, 64) || timestampToIso(data.updatedAt) || createdAt;
  return stripUndefinedDeep({
    id,
    applicationId: String(data.applicationId ?? ''),
    applicantId: String(data.applicantId ?? data.studentId ?? ''),
    invoiceNo: typeof data.invoiceNo === 'string' ? data.invoiceNo : undefined,
    amount: Number(data.amount ?? 0),
    method: String(data.method ?? ''),
    transactionId: String(data.transactionId ?? ''),
    status: (data.status as Payment['status']) ?? 'PENDING',
    paidAt: String(data.paidAt ?? ''),
    failureReason: typeof data.failureReason === 'string' ? data.failureReason : undefined,
    attempts: Array.isArray(data.attempts) ? (data.attempts as PaymentAttempt[]) : undefined,
    createdAt,
    updatedAt,
    isDemo: typeof data.isDemo === 'boolean' ? data.isDemo : undefined,
  });
}

function documentDocToModel(id: string, data: Record<string, unknown>): AamsDocument {
  return stripUndefinedDeep({
    id,
    applicationId: String(data.applicationId ?? ''),
    applicantId: String(data.applicantId ?? data.studentId ?? ''),
    docType: data.docType === 'SIGNATURE' ? 'SIGNATURE' : 'PHOTO',
    fileName: String(data.fileName ?? ''),
    mimeType: String(data.mimeType ?? 'image/png'),
    sizeBytes: Number(data.sizeBytes ?? 0),
    fileHash: typeof data.fileHash === 'string' ? data.fileHash : undefined,
    previewDataUrl:
      typeof data.previewDataUrl === 'string' ? data.previewDataUrl : undefined,
    width: typeof data.width === 'number' ? data.width : undefined,
    height: typeof data.height === 'number' ? data.height : undefined,
    humanPresencePassed:
      typeof data.humanPresencePassed === 'boolean' ? data.humanPresencePassed : undefined,
    reusedFromProfile:
      typeof data.reusedFromProfile === 'boolean' ? data.reusedFromProfile : undefined,
    verificationStatus:
      (data.verificationStatus as AamsDocument['verificationStatus']) ?? 'PENDING',
    verificationNote: String(data.verificationNote ?? ''),
    rejectionReason:
      typeof data.rejectionReason === 'string' ? data.rejectionReason : undefined,
    uploadedAt: String(data.uploadedAt ?? new Date().toISOString()),
    isDemo: typeof data.isDemo === 'boolean' ? data.isDemo : undefined,
  });
}

function admitCardDocToModel(id: string, data: Record<string, unknown>): AdmitCard {
  return stripUndefinedDeep({
    id,
    applicantId: String(data.applicantId ?? data.studentId ?? ''),
    cycleId: String(data.cycleId ?? ''),
    applicationId: String(data.applicationId ?? ''),
    rollNumber: String(data.rollNumber ?? ''),
    issuedAt: String(data.issuedAt ?? ''),
    examDate: String(data.examDate ?? ''),
    examTime: String(data.examTime ?? ''),
    isDemo: typeof data.isDemo === 'boolean' ? data.isDemo : undefined,
  });
}

function seatPlanDocToModel(id: string, data: Record<string, unknown>): SeatPlan {
  const isPublished = data.isPublished === true || data.status === 'published';
  return stripUndefinedDeep({
    id,
    cycleId: String(data.cycleId ?? ''),
    programId: String(data.programId ?? data.courseId ?? ''),
    examRoomId: String(data.examRoomId ?? ''),
    examDate: String(data.examDate ?? ''),
    examTime: String(data.examTime ?? ''),
    applicantId: String(data.applicantId ?? data.studentId ?? ''),
    applicationId: String(data.applicationId ?? ''),
    rollNumber: String(data.rollNumber ?? ''),
    seatNumber: Number(data.seatNumber ?? 0),
    status: isPublished ? 'published' : 'draft',
    publishedAt: typeof data.publishedAt === 'string' ? data.publishedAt : undefined,
    isPublished,
    isDemo: typeof data.isDemo === 'boolean' ? data.isDemo : undefined,
  });
}

function examMarksDocToModel(id: string, data: Record<string, unknown>): ExamMarks {
  return stripUndefinedDeep({
    id,
    applicationId: String(data.applicationId ?? ''),
    applicantId: String(data.applicantId ?? ''),
    programId: String(data.programId ?? ''),
    rollNumber: String(data.rollNumber ?? ''),
    sectionScores:
      data.sectionScores && typeof data.sectionScores === 'object'
        ? (data.sectionScores as Record<string, number>)
        : {},
    totalMarks: Number(data.totalMarks ?? 0),
    isAbsent: typeof data.isAbsent === 'boolean' ? data.isAbsent : undefined,
    enteredByAdminId: String(data.enteredByAdminId ?? ''),
    updatedAt:
      clampString(data.marksUpdatedAt, 64) || timestampToIso(data.updatedAt) || new Date().toISOString(),
    isDemo: typeof data.isDemo === 'boolean' ? data.isDemo : undefined,
  });
}

function resultDocToModel(id: string, data: Record<string, unknown>): Result {
  return stripUndefinedDeep({
    id,
    applicantId: String(data.applicantId ?? data.studentId ?? ''),
    applicationId: String(data.applicationId ?? ''),
    programId: String(data.programId ?? data.courseId ?? ''),
    examMarksId: String(data.examMarksId ?? ''),
    totalMarks: Number(data.totalMarks ?? 0),
    percentage: Number(data.percentage ?? 0),
    grade: typeof data.grade === 'string' ? data.grade : undefined,
    gpa: typeof data.gpa === 'number' ? data.gpa : undefined,
    passStatus: (data.passStatus as Result['passStatus']) ?? 'FAIL',
    meritPosition: typeof data.meritPosition === 'number' ? data.meritPosition : null,
    tieStatus: (data.tieStatus as Result['tieStatus']) ?? 'NONE',
    tieGroupId: typeof data.tieGroupId === 'string' ? data.tieGroupId : null,
    isPublished: data.isPublished === true,
    publishedAt: typeof data.publishedAt === 'string' ? data.publishedAt : undefined,
    isDemo: typeof data.isDemo === 'boolean' ? data.isDemo : undefined,
  });
}

function meritListDocToModel(id: string, data: Record<string, unknown>): MeritList {
  return stripUndefinedDeep({
    id,
    cycleId: String(data.cycleId ?? ''),
    programId: String(data.programId ?? ''),
    generatedAt: String(data.generatedAt ?? ''),
    isPublished: data.isPublished === true,
    entriesCount: Number(data.entriesCount ?? 0),
    configSignature:
      typeof data.configSignature === 'string' ? data.configSignature : undefined,
    marksUpdatedAt:
      typeof data.marksUpdatedAt === 'string' ? data.marksUpdatedAt : undefined,
    isUpdatedAfterPublish:
      typeof data.isUpdatedAfterPublish === 'boolean' ? data.isUpdatedAfterPublish : undefined,
    resolvedTieGroups:
      data.resolvedTieGroups && typeof data.resolvedTieGroups === 'object'
        ? (data.resolvedTieGroups as MeritList['resolvedTieGroups'])
        : undefined,
    isDemo: typeof data.isDemo === 'boolean' ? data.isDemo : undefined,
  });
}

function notificationDocToModel(id: string, data: Record<string, unknown>): Notification {
  return stripUndefinedDeep({
    id,
    userId: String(data.userId ?? data.uid ?? ''),
    applicantId: typeof data.applicantId === 'string' ? data.applicantId : undefined,
    applicationId:
      typeof data.applicationId === 'string' ? data.applicationId : undefined,
    type: typeof data.type === 'string' ? data.type : undefined,
    link: typeof data.link === 'string' ? data.link : undefined,
    title: String(data.title ?? ''),
    message: String(data.message ?? ''),
    isRead: data.isRead === true,
    createdAt:
      clampString(data.notifCreatedAt, 64) || timestampToIso(data.createdAt) || new Date().toISOString(),
  });
}

function boardRecordDocToModel(id: string, data: Record<string, unknown>): BoardStudentRecord {
  return stripUndefinedDeep({
    id,
    studentName: typeof data.studentName === 'string' ? data.studentName : undefined,
    sscBoard: String(data.sscBoard ?? ''),
    sscRoll: String(data.sscRoll ?? ''),
    sscYear: Number(data.sscYear ?? 2024),
    sscGroup: (data.sscGroup as AcademicGroup) ?? 'SCIENCE',
    sscGpa: Number(data.sscGpa ?? 0),
    hscBoard: String(data.hscBoard ?? ''),
    hscRoll: String(data.hscRoll ?? ''),
    hscYear: Number(data.hscYear ?? 2026),
    hscGroup: (data.hscGroup as AcademicGroup) ?? 'SCIENCE',
    hscGpa: Number(data.hscGpa ?? 0),
    uploadedAt: String(data.uploadedAt ?? timestampToIso(data.createdAt) ?? ''),
  });
}

function auditLogDocToModel(id: string, data: Record<string, unknown>): AuditLog {
  return {
    id,
    actorUserId: String(data.actorUserId ?? ''),
    entityType: String(data.entityType ?? 'PROGRAM') as AuditLog['entityType'],
    entityId: String(data.entityId ?? ''),
    action: String(data.action ?? ''),
    reason: String(data.reason ?? ''),
    beforeSnapshot: String(data.beforeSnapshot ?? 'null'),
    afterSnapshot: String(data.afterSnapshot ?? 'null'),
    createdAt:
      clampString(data.logCreatedAt, 64) || timestampToIso(data.createdAt) || new Date().toISOString(),
  };
}

function portalUserDocToModel(id: string, data: Record<string, unknown>): User {
  return stripUndefinedDeep({
    id,
    email: String(data.email ?? ''),
    passwordHash: '',
    role: toAppRole(String(data.role ?? 'student')),
    fullName: String(data.fullName ?? 'Portal User'),
    phone: String(data.phone ?? ''),
    isActive: data.isActive !== false,
    createdAt: timestampToIso(data.createdAt) || new Date().toISOString(),
    isDemo: typeof data.isDemo === 'boolean' ? data.isDemo : undefined,
  });
}

export async function hydratePublicCatalogFromFirestore(
  isAdmin = false,
  forceRefresh = false
): Promise<void> {
  if (publicCatalogHydrated && !forceRefresh && !isAdmin) {
    return;
  }
  if (publicCatalogPromise && !forceRefresh) {
    return publicCatalogPromise;
  }

  publicCatalogPromise = (async () => {
    try {
      const [cyclesSnap, coursesSnap, noticesSnap, centersSnap, roomsSnap] = await Promise.all([
        getDocs(query(collection(db, 'cycles'), limit(50))).catch((e) =>
          handleFirestoreError(e, OperationType.LIST, 'cycles')
        ),
        getDocs(query(collection(db, 'courses'), limit(100))).catch((e) =>
          handleFirestoreError(e, OperationType.LIST, 'courses')
        ),
        getDocs(
          isAdmin
            ? query(collection(db, 'notices'), limit(200))
            : query(collection(db, 'notices'), where('isPublished', '==', true), limit(100))
        ).catch((e) => handleFirestoreError(e, OperationType.LIST, 'notices')),
        getDocs(query(collection(db, 'examCenters'), limit(100))).catch((e) =>
          handleFirestoreError(e, OperationType.LIST, 'examCenters')
        ),
        getDocs(query(collection(db, 'examRooms'), limit(300))).catch((e) =>
          handleFirestoreError(e, OperationType.LIST, 'examRooms')
        ),
      ]);

      const cycles: AdmissionCycle[] = [];
      const cyclesMap = getCollectionSnapshotMap('cycles');
      cyclesMap.clear();
      cyclesSnap.forEach((d) => {
        const raw = d.data() as Record<string, unknown>;
        cyclesMap.set(d.id, raw);
        cycles.push(cycleDocToModel(d.id, raw));
      });

      const programs: Program[] = [];
      const coursesMap = getCollectionSnapshotMap('courses');
      coursesMap.clear();
      coursesSnap.forEach((d) => {
        const raw = d.data() as Record<string, unknown>;
        coursesMap.set(d.id, raw);
        programs.push(courseDocToProgram(d.id, raw));
      });

      const notices: Notice[] = [];
      const noticesMap = getCollectionSnapshotMap('notices');
      noticesMap.clear();
      noticesSnap.forEach((d) => {
        const raw = d.data() as Record<string, unknown>;
        noticesMap.set(d.id, raw);
        notices.push(noticeDocToModel(d.id, raw));
      });

      const centers: ExamCenter[] = [];
      const centersMap = getCollectionSnapshotMap('examCenters');
      centersMap.clear();
      centersSnap.forEach((d) => {
        const raw = d.data() as Record<string, unknown>;
        centersMap.set(d.id, raw);
        centers.push({
          id: d.id,
          code: String(raw.code ?? ''),
          name: String(raw.name ?? ''),
          address: String(raw.address ?? ''),
          isActive: raw.isActive !== false,
        });
      });

      const rooms: ExamRoom[] = [];
      const roomsMap = getCollectionSnapshotMap('examRooms');
      roomsMap.clear();
      roomsSnap.forEach((d) => {
        const raw = d.data() as Record<string, unknown>;
        roomsMap.set(d.id, raw);
        rooms.push({
          id: d.id,
          centerId: String(raw.centerId ?? ''),
          buildingName: String(raw.buildingName ?? ''),
          roomNumber: String(raw.roomNumber ?? ''),
          floor: String(raw.floor ?? ''),
          capacity: Number(raw.capacity ?? 1),
          isActive: raw.isActive !== false,
        });
      });

      applyCollectionsToMemory?.({
        [KEY_CYCLES]: cycles,
        [KEY_PROGRAMS]: programs,
        [KEY_NOTICES]: notices,
        [KEY_EXAM_CENTERS]: centers,
        [KEY_EXAM_ROOMS]: rooms,
      });

      publicCatalogHydrated = true;
    } finally {
      publicCatalogPromise = null;
    }
  })();

  return publicCatalogPromise;
}

async function listOwnedCollectionDocs(
  collectionName: string,
  uid: string,
  maxLimit: number
) {
  try {
    return await getDocs(
      query(collection(db, collectionName), where('userId', '==', uid), limit(maxLimit))
    );
  } catch (err) {
    const code =
      typeof err === 'object' && err !== null && 'code' in err
        ? String((err as { code: unknown }).code || '')
        : '';
    if (code === 'permission-denied' || code === 'firestore/permission-denied') {
      console.warn(
        `[Firestore Rules Compatibility] Query by userId on "${collectionName}" was denied; falling back to uid query. Remember to publish the updated firestore.rules in Firebase Console.`
      );
      try {
        return await getDocs(
          query(collection(db, collectionName), where('uid', '==', uid), limit(maxLimit))
        );
      } catch (fallbackErr) {
        return handleFirestoreError(fallbackErr, OperationType.LIST, collectionName);
      }
    }
    return handleFirestoreError(err, OperationType.LIST, collectionName);
  }
}

export async function hydrateUserStateFromFirestore(
  firebaseUser: FirebaseUser,
  role: FirebasePortalRole,
  forceRefresh = false
): Promise<void> {
  if (!firebaseUser.email) return;
  if (typeof firebaseUser.getIdToken === 'function') {
    await firebaseUser.getIdToken(true).catch(() => undefined);
  }
  if (userHydratedUid === firebaseUser.uid && !forceRefresh) return;
  if (userHydrationPromise && !forceRefresh) return userHydrationPromise;

  const uid = sanitizeId(firebaseUser.uid, 'user');
  const isAdmin = role === 'admin';

  userHydrationPromise = (async () => {
    try {
      await hydratePublicCatalogFromFirestore(isAdmin, forceRefresh);

      if (!isAdmin) {
        const [
          userSnap,
          studentSnap,
          appsSnap,
          paymentsSnap,
          docsSnap,
          cardsSnap,
          seatsSnap,
          resultsSnap,
          notifsSnap,
          meritsSnap,
        ] = await Promise.all([
          getDoc(doc(db, 'users', uid)).catch((e) => {
            if (isPermissionDeniedError(e)) {
              console.warn(`[Firestore Rules Compatibility] Skipping users/${uid} read.`);
              return null;
            }
            return handleFirestoreError(e, OperationType.GET, `users/${uid}`);
          }),
          getDoc(doc(db, 'students', uid)).catch((e) =>
            handleFirestoreError(e, OperationType.GET, `students/${uid}`)
          ),
          listOwnedCollectionDocs('applications', uid, 50),
          listOwnedCollectionDocs('payments', uid, 100),
          listOwnedCollectionDocs('documents', uid, 100),
          getDocs(query(collection(db, 'admitCards'), where('uid', '==', uid), limit(50))).catch(
            (e) => handleFirestoreError(e, OperationType.LIST, 'admitCards')
          ),
          getDocs(
            query(
              collection(db, 'seatPlans'),
              where('uid', '==', uid),
              where('isPublished', '==', true),
              limit(50)
            )
          ).catch((e) => handleFirestoreError(e, OperationType.LIST, 'seatPlans')),
          getDocs(
            query(
              collection(db, 'results'),
              where('uid', '==', uid),
              where('isPublished', '==', true),
              limit(50)
            )
          ).catch((e) => handleFirestoreError(e, OperationType.LIST, 'results')),
          getDocs(
            query(collection(db, 'notifications'), where('uid', '==', uid), limit(100))
          ).catch((e) => handleFirestoreError(e, OperationType.LIST, 'notifications')),
          getDocs(
            query(collection(db, 'meritLists'), where('isPublished', '==', true), limit(50))
          ).catch((e) => handleFirestoreError(e, OperationType.LIST, 'meritLists')),
        ]);

        const users: User[] = [];
        const usersMap = getCollectionSnapshotMap('users');
        usersMap.clear();
        if (userSnap && userSnap.exists()) {
          const raw = userSnap.data() as Record<string, unknown>;
          usersMap.set(userSnap.id, raw);
          users.push(portalUserDocToModel(userSnap.id, raw));
        } else if (currentSignedInUser && currentSignedInUser.id === uid) {
          users.push(currentSignedInUser);
        }

        const applicants: Applicant[] = [];
        const records: AcademicRecord[] = [];
        const studentsMap = getCollectionSnapshotMap('students');
        studentsMap.clear();
        if (studentSnap.exists()) {
          const raw = studentSnap.data() as Record<string, unknown>;
          studentsMap.set(studentSnap.id, raw);
          applicants.push(studentDocToApplicant(studentSnap.id, raw));
          const rec = studentDocToAcademicRecord(studentSnap.id, raw);
          if (rec) records.push(rec);
        }

        const applications: Application[] = [];
        const appsMap = getCollectionSnapshotMap('applications');
        appsMap.clear();
        appsSnap.forEach((d) => {
          const raw = d.data() as Record<string, unknown>;
          appsMap.set(d.id, raw);
          applications.push(applicationDocToModel(d.id, raw));
        });

        const payments: Payment[] = [];
        const paymentsMap = getCollectionSnapshotMap('payments');
        paymentsMap.clear();
        paymentsSnap.forEach((d) => {
          const raw = d.data() as Record<string, unknown>;
          paymentsMap.set(d.id, raw);
          payments.push(paymentDocToModel(d.id, raw));
        });

        const documents: AamsDocument[] = [];
        const docsMap = getCollectionSnapshotMap('documents');
        docsMap.clear();
        docsSnap.forEach((d) => {
          const raw = d.data() as Record<string, unknown>;
          docsMap.set(d.id, raw);
          documents.push(documentDocToModel(d.id, raw));
        });

        const admitCards: AdmitCard[] = [];
        const cardsMap = getCollectionSnapshotMap('admitCards');
        cardsMap.clear();
        cardsSnap.forEach((d) => {
          const raw = d.data() as Record<string, unknown>;
          cardsMap.set(d.id, raw);
          admitCards.push(admitCardDocToModel(d.id, raw));
        });

        const seatPlans: SeatPlan[] = [];
        const seatsMap = getCollectionSnapshotMap('seatPlans');
        seatsMap.clear();
        seatsSnap.forEach((d) => {
          const raw = d.data() as Record<string, unknown>;
          seatsMap.set(d.id, raw);
          seatPlans.push(seatPlanDocToModel(d.id, raw));
        });

        const results: Result[] = [];
        const resultsMap = getCollectionSnapshotMap('results');
        resultsMap.clear();
        resultsSnap.forEach((d) => {
          const raw = d.data() as Record<string, unknown>;
          resultsMap.set(d.id, raw);
          results.push(resultDocToModel(d.id, raw));
        });

        const notifications: Notification[] = [];
        const notifsMap = getCollectionSnapshotMap('notifications');
        notifsMap.clear();
        notifsSnap.forEach((d) => {
          const raw = d.data() as Record<string, unknown>;
          notifsMap.set(d.id, raw);
          notifications.push(notificationDocToModel(d.id, raw));
        });

        const meritLists: MeritList[] = [];
        const meritsMap = getCollectionSnapshotMap('meritLists');
        meritsMap.clear();
        meritsSnap.forEach((d) => {
          const raw = d.data() as Record<string, unknown>;
          meritsMap.set(d.id, raw);
          meritLists.push(meritListDocToModel(d.id, raw));
        });

        applyCollectionsToMemory?.({
          [KEY_USERS]: users,
          [KEY_APPLICANTS]: applicants,
          [KEY_ACADEMIC_RECORDS]: records,
          [KEY_APPLICATIONS]: applications,
          [KEY_PAYMENTS]: payments,
          [KEY_DOCUMENTS]: documents,
          [KEY_ADMIT_CARDS]: admitCards,
          [KEY_SEAT_PLANS]: seatPlans,
          [KEY_RESULTS]: results,
          [KEY_NOTIFICATIONS]: notifications,
          [KEY_MERIT_LISTS]: meritLists,
          [KEY_BOARD_RECORDS]: [],
          [KEY_EXAM_MARKS]: [],
          [KEY_AUDIT_LOGS]: [],
        });
      } else {
        const [
          usersSnap,
          studentsSnap,
          appsSnap,
          paymentsSnap,
          docsSnap,
          cardsSnap,
          seatsSnap,
          marksSnap,
          resultsSnap,
          meritsSnap,
          notifsSnap,
          boardSnap,
          auditSnap,
        ] = await Promise.all([
          getDocs(query(collection(db, 'users'), limit(500))).catch((e) =>
            handleFirestoreError(e, OperationType.LIST, 'users')
          ),
          getDocs(query(collection(db, 'students'), limit(500))).catch((e) =>
            handleFirestoreError(e, OperationType.LIST, 'students')
          ),
          getDocs(query(collection(db, 'applications'), limit(500))).catch((e) =>
            handleFirestoreError(e, OperationType.LIST, 'applications')
          ),
          getDocs(query(collection(db, 'payments'), limit(500))).catch((e) =>
            handleFirestoreError(e, OperationType.LIST, 'payments')
          ),
          getDocs(query(collection(db, 'documents'), limit(500))).catch((e) =>
            handleFirestoreError(e, OperationType.LIST, 'documents')
          ),
          getDocs(query(collection(db, 'admitCards'), limit(500))).catch((e) =>
            handleFirestoreError(e, OperationType.LIST, 'admitCards')
          ),
          getDocs(query(collection(db, 'seatPlans'), limit(500))).catch((e) =>
            handleFirestoreError(e, OperationType.LIST, 'seatPlans')
          ),
          getDocs(query(collection(db, 'examMarks'), limit(500))).catch((e) =>
            handleFirestoreError(e, OperationType.LIST, 'examMarks')
          ),
          getDocs(query(collection(db, 'results'), limit(500))).catch((e) =>
            handleFirestoreError(e, OperationType.LIST, 'results')
          ),
          getDocs(query(collection(db, 'meritLists'), limit(200))).catch((e) =>
            handleFirestoreError(e, OperationType.LIST, 'meritLists')
          ),
          getDocs(query(collection(db, 'notifications'), limit(500))).catch((e) =>
            handleFirestoreError(e, OperationType.LIST, 'notifications')
          ),
          getDocs(query(collection(db, 'boardRecords'), limit(500))).catch((e) =>
            handleFirestoreError(e, OperationType.LIST, 'boardRecords')
          ),
          getDocs(query(collection(db, 'auditLogs'), limit(500))).catch((e) =>
            handleFirestoreError(e, OperationType.LIST, 'auditLogs')
          ),
        ]);

        const users: User[] = [];
        const usersMap = getCollectionSnapshotMap('users');
        usersMap.clear();
        usersSnap.forEach((d) => {
          const raw = d.data() as Record<string, unknown>;
          usersMap.set(d.id, raw);
          users.push(portalUserDocToModel(d.id, raw));
        });

        const applicants: Applicant[] = [];
        const records: AcademicRecord[] = [];
        const studentsMap = getCollectionSnapshotMap('students');
        studentsMap.clear();
        studentsSnap.forEach((d) => {
          const raw = d.data() as Record<string, unknown>;
          studentsMap.set(d.id, raw);
          applicants.push(studentDocToApplicant(d.id, raw));
          const rec = studentDocToAcademicRecord(d.id, raw);
          if (rec) records.push(rec);
        });

        const applications: Application[] = [];
        const appsMap = getCollectionSnapshotMap('applications');
        appsMap.clear();
        appsSnap.forEach((d) => {
          const raw = d.data() as Record<string, unknown>;
          appsMap.set(d.id, raw);
          applications.push(applicationDocToModel(d.id, raw));
        });

        const payments: Payment[] = [];
        const paymentsMap = getCollectionSnapshotMap('payments');
        paymentsMap.clear();
        paymentsSnap.forEach((d) => {
          const raw = d.data() as Record<string, unknown>;
          paymentsMap.set(d.id, raw);
          payments.push(paymentDocToModel(d.id, raw));
        });

        const documents: AamsDocument[] = [];
        const docsMap = getCollectionSnapshotMap('documents');
        docsMap.clear();
        docsSnap.forEach((d) => {
          const raw = d.data() as Record<string, unknown>;
          docsMap.set(d.id, raw);
          documents.push(documentDocToModel(d.id, raw));
        });

        const admitCards: AdmitCard[] = [];
        const cardsMap = getCollectionSnapshotMap('admitCards');
        cardsMap.clear();
        cardsSnap.forEach((d) => {
          const raw = d.data() as Record<string, unknown>;
          cardsMap.set(d.id, raw);
          admitCards.push(admitCardDocToModel(d.id, raw));
        });

        const seatPlans: SeatPlan[] = [];
        const seatsMap = getCollectionSnapshotMap('seatPlans');
        seatsMap.clear();
        seatsSnap.forEach((d) => {
          const raw = d.data() as Record<string, unknown>;
          seatsMap.set(d.id, raw);
          seatPlans.push(seatPlanDocToModel(d.id, raw));
        });

        const examMarks: ExamMarks[] = [];
        const marksMap = getCollectionSnapshotMap('examMarks');
        marksMap.clear();
        marksSnap.forEach((d) => {
          const raw = d.data() as Record<string, unknown>;
          marksMap.set(d.id, raw);
          examMarks.push(examMarksDocToModel(d.id, raw));
        });

        const results: Result[] = [];
        const resultsMap = getCollectionSnapshotMap('results');
        resultsMap.clear();
        resultsSnap.forEach((d) => {
          const raw = d.data() as Record<string, unknown>;
          resultsMap.set(d.id, raw);
          results.push(resultDocToModel(d.id, raw));
        });

        const meritLists: MeritList[] = [];
        const meritsMap = getCollectionSnapshotMap('meritLists');
        meritsMap.clear();
        meritsSnap.forEach((d) => {
          const raw = d.data() as Record<string, unknown>;
          meritsMap.set(d.id, raw);
          meritLists.push(meritListDocToModel(d.id, raw));
        });

        const notifications: Notification[] = [];
        const notifsMap = getCollectionSnapshotMap('notifications');
        notifsMap.clear();
        notifsSnap.forEach((d) => {
          const raw = d.data() as Record<string, unknown>;
          notifsMap.set(d.id, raw);
          notifications.push(notificationDocToModel(d.id, raw));
        });

        const boardRecords: BoardStudentRecord[] = [];
        const boardMap = getCollectionSnapshotMap('boardRecords');
        boardMap.clear();
        boardSnap.forEach((d) => {
          const raw = d.data() as Record<string, unknown>;
          boardMap.set(d.id, raw);
          boardRecords.push(boardRecordDocToModel(d.id, raw));
        });

        const auditLogs: AuditLog[] = [];
        const auditMap = getCollectionSnapshotMap('auditLogs');
        auditMap.clear();
        auditSnap.forEach((d) => {
          const raw = d.data() as Record<string, unknown>;
          auditMap.set(d.id, raw);
          auditLogs.push(auditLogDocToModel(d.id, raw));
        });

        applyCollectionsToMemory?.({
          [KEY_USERS]: users,
          [KEY_APPLICANTS]: applicants,
          [KEY_ACADEMIC_RECORDS]: records,
          [KEY_APPLICATIONS]: applications,
          [KEY_PAYMENTS]: payments,
          [KEY_DOCUMENTS]: documents,
          [KEY_ADMIT_CARDS]: admitCards,
          [KEY_SEAT_PLANS]: seatPlans,
          [KEY_EXAM_MARKS]: examMarks,
          [KEY_RESULTS]: results,
          [KEY_MERIT_LISTS]: meritLists,
          [KEY_NOTIFICATIONS]: notifications,
          [KEY_BOARD_RECORDS]: boardRecords,
          [KEY_AUDIT_LOGS]: auditLogs,
        });
      }

      userHydratedUid = firebaseUser.uid;
    } finally {
      userHydrationPromise = null;
    }
  })();

  return userHydrationPromise;
}

// === Payload Builders Validated Against firebase-blueprint.json & firestore.rules ===

export function buildUserPayload(
  user: User,
  studentId: string | undefined,
  existingRemote: Record<string, unknown> | null
): Record<string, unknown> {
  const id = sanitizeId(user.id, 'user');
  const uid = sanitizeId(String(existingRemote?.uid ?? id), id);
  const photoUrl = clampString(existingRemote?.photoUrl, 500);
  const resolvedStudentId = studentId
    ? sanitizeId(studentId, '')
    : clampString(existingRemote?.studentId, 128);

  return stripUndefinedDeep({
    id,
    uid,
    ...(resolvedStudentId ? { studentId: resolvedStudentId } : {}),
    email: clampString(user.email, 180) ?? `${uid}@firebase.local`,
    fullName: clampString(user.fullName, 120) ?? 'Portal User',
    ...(clampString(user.phone, 32) ? { phone: clampString(user.phone, 32) } : {}),
    role: toFirebaseRole(existingRemote?.role ? String(existingRemote.role) : user.role),
    isActive: user.isActive !== false,
    ...(photoUrl ? { photoUrl } : {}),
    ...(typeof user.isDemo === 'boolean' ? { isDemo: user.isDemo } : {}),
  });
}

export function buildStudentPayload(
  applicant: Applicant,
  user: User | undefined,
  record: AcademicRecord | undefined,
  existingRemote: Record<string, unknown> | null
): Record<string, unknown> {
  const id = sanitizeId(applicant.id, 'stu');
  const userId = sanitizeId(applicant.userId, String(existingRemote?.userId ?? 'user'));
  const uid = sanitizeId(String(existingRemote?.uid ?? userId), userId);
  const role: FirebasePortalRole =
    existingRemote?.role === 'admin'
      ? 'admin'
      : existingRemote?.role === 'student'
        ? 'student'
        : existingRemote?.role === 'applicant'
          ? 'applicant'
          : toFirebaseRole(user?.role);

  const email =
    clampString(existingRemote?.email, 180) ?? clampString(user?.email, 180);
  const fullName =
    clampString(user?.fullName, 120) ??
    clampString(existingRemote?.fullName, 120) ??
    'Student Applicant';
  const phone = clampString(user?.phone, 32) ?? clampString(existingRemote?.phone, 32);
  const photo = clampDataUrl(applicant.profilePhotoDataUrl, 300000);

  return stripUndefinedDeep({
    id,
    uid,
    userId,
    role,
    ...(email ? { email } : {}),
    fullName,
    ...(phone ? { phone } : {}),
    ...(clampString(applicant.dateOfBirth, 32)
      ? { dateOfBirth: clampString(applicant.dateOfBirth, 32) }
      : {}),
    ...(clampString(applicant.gender, 32)
      ? { gender: clampString(applicant.gender, 32) }
      : {}),
    ...(clampString(applicant.nationality, 60)
      ? { nationality: clampString(applicant.nationality, 60) }
      : {}),
    ...(clampString(applicant.religion, 60)
      ? { religion: clampString(applicant.religion, 60) }
      : {}),
    ...(clampString(applicant.bloodGroup, 16)
      ? { bloodGroup: clampString(applicant.bloodGroup, 16) }
      : {}),
    ...(clampString(applicant.guardianName, 120)
      ? { guardianName: clampString(applicant.guardianName, 120) }
      : {}),
    ...(clampString(applicant.fatherName, 120)
      ? { fatherName: clampString(applicant.fatherName, 120) }
      : {}),
    ...(clampString(applicant.motherName, 120)
      ? { motherName: clampString(applicant.motherName, 120) }
      : {}),
    ...(clampString(applicant.guardianPhone, 32)
      ? { guardianPhone: clampString(applicant.guardianPhone, 32) }
      : {}),
    ...(clampString(applicant.guardianOccupation, 80)
      ? { guardianOccupation: clampString(applicant.guardianOccupation, 80) }
      : {}),
    ...(clampString(applicant.address, 300)
      ? { address: clampString(applicant.address, 300) }
      : {}),
    ...(clampString(applicant.presentAddress, 300)
      ? { presentAddress: clampString(applicant.presentAddress, 300) }
      : {}),
    ...(clampString(applicant.permanentAddress, 300)
      ? { permanentAddress: clampString(applicant.permanentAddress, 300) }
      : {}),
    ...(typeof applicant.sameAsPresentAddress === 'boolean'
      ? { sameAsPresentAddress: applicant.sameAsPresentAddress }
      : {}),
    ...(clampString(applicant.district, 80)
      ? { district: clampString(applicant.district, 80) }
      : {}),
    ...(clampString(applicant.quota, 60)
      ? { quota: clampString(applicant.quota, 60) }
      : {}),
    ...(photo ? { profilePhotoDataUrl: photo } : {}),
    ...(record
      ? {
          academicRecordId: sanitizeId(record.id, `acad_${id}`),
          sscBoard: clampString(record.sscBoard, 40) ?? '',
          sscRoll: clampString(record.sscRoll, 32) ?? '',
          sscYear: Number(record.sscYear) || 2024,
          sscGroup: record.sscGroup,
          sscGpa: Number(record.sscGpa) || 0,
          hscBoard: clampString(record.hscBoard, 40) ?? '',
          hscRoll: clampString(record.hscRoll, 32) ?? '',
          hscYear: Number(record.hscYear) || 2026,
          hscGroup: record.hscGroup,
          hscGpa: Number(record.hscGpa) || 0,
        }
      : {}),
    ...(typeof existingRemote?.academicVerified === 'boolean'
      ? { academicVerified: existingRemote.academicVerified }
      : {}),
    ...(typeof applicant.isDemo === 'boolean' ? { isDemo: applicant.isDemo } : {}),
  });
}

export function buildCoursePayload(program: Program): Record<string, unknown> {
  const groups =
    Array.isArray(program.allowedGroups) && program.allowedGroups.length > 0
      ? program.allowedGroups.slice(0, 5)
      : ['SCIENCE'];

  return stripUndefinedDeep({
    id: sanitizeId(program.id, 'prog'),
    cycleId: sanitizeId(program.cycleId, 'cyc_2026_2027'),
    unitCode: clampString(program.unitCode, 16) ?? 'A',
    name: clampString(program.name, 160) ?? 'Admission Unit',
    ...(clampString(program.description, 1000)
      ? { description: clampString(program.description, 1000) }
      : {}),
    totalSeats: Math.max(1, Number(program.totalSeats) || 100),
    applicationFee: Math.max(0, Number(program.applicationFee) || 0),
    minSscGpa: Math.max(0, Number(program.minSscGpa) || 0),
    minHscGpa: Math.max(0, Number(program.minHscGpa) || 0),
    minCombinedGpa: Math.max(0, Number(program.minCombinedGpa) || 0),
    allowedGroups: groups,
    examDate: clampString(program.examDate, 64) ?? '',
    examTime: clampString(program.examTime, 64) ?? '',
    ...(program.resultConfig ? { resultConfig: stripUndefinedDeep(program.resultConfig) } : {}),
  });
}

export function buildFormSnapshotPayload(
  fs: ApplicationFormData | undefined
): Record<string, unknown> | undefined {
  if (!fs) return undefined;
  return stripUndefinedDeep({
    ...(clampString(fs.dateOfBirth, 32) !== undefined
      ? { dateOfBirth: clampString(fs.dateOfBirth, 32) }
      : { dateOfBirth: '' }),
    ...(clampString(fs.gender, 32) !== undefined
      ? { gender: clampString(fs.gender, 32) }
      : { gender: '' }),
    ...(clampString(fs.nationality, 60) !== undefined
      ? { nationality: clampString(fs.nationality, 60) }
      : { nationality: 'Bangladeshi' }),
    ...(clampString(fs.religion, 60) ? { religion: clampString(fs.religion, 60) } : {}),
    ...(clampString(fs.bloodGroup, 16) ? { bloodGroup: clampString(fs.bloodGroup, 16) } : {}),
    ...(clampString(fs.fatherName, 120) !== undefined
      ? { fatherName: clampString(fs.fatherName, 120) }
      : { fatherName: '' }),
    ...(clampString(fs.motherName, 120) !== undefined
      ? { motherName: clampString(fs.motherName, 120) }
      : { motherName: '' }),
    ...(clampString(fs.guardianPhone, 32) !== undefined
      ? { guardianPhone: clampString(fs.guardianPhone, 32) }
      : { guardianPhone: '' }),
    ...(clampString(fs.guardianOccupation, 80)
      ? { guardianOccupation: clampString(fs.guardianOccupation, 80) }
      : {}),
    ...(clampString(fs.presentAddress, 300) !== undefined
      ? { presentAddress: clampString(fs.presentAddress, 300) }
      : { presentAddress: '' }),
    ...(clampString(fs.permanentAddress, 300) !== undefined
      ? { permanentAddress: clampString(fs.permanentAddress, 300) }
      : { permanentAddress: '' }),
    ...(typeof fs.sameAsPresentAddress === 'boolean'
      ? { sameAsPresentAddress: fs.sameAsPresentAddress }
      : {}),
    ...(clampString(fs.district, 80) !== undefined
      ? { district: clampString(fs.district, 80) }
      : { district: '' }),
    ...(clampString(fs.quota, 60) !== undefined
      ? { quota: clampString(fs.quota, 60) }
      : { quota: 'None' }),
  });
}

export function buildApplicationPayload(
  app: Application,
  uid: string,
  existingRemote: Record<string, unknown> | null
): Record<string, unknown> {
  const id = sanitizeId(app.id, 'app');
  const studentId = sanitizeId(app.applicantId, 'stu');
  const courseId = sanitizeId(app.programId, 'prog');
  const unitId = sanitizeId(app.unitId || app.programId, courseId);
  const resolvedUid = sanitizeId(String(existingRemote?.userId ?? existingRemote?.uid ?? uid), uid);

  return stripUndefinedDeep({
    id,
    uid: resolvedUid,
    userId: resolvedUid,
    studentId,
    applicantId: studentId,
    cycleId: sanitizeId(app.cycleId, 'cyc_2026_2027'),
    courseId,
    programId: courseId,
    unitId,
    zone: clampString(app.zone, 80) ?? '',
    applicationNo: clampString(app.applicationNo, 64) ?? 'AAMS-2026-000000',
    status: app.status,
    eligibilityStatus: app.eligibilityStatus === 'INELIGIBLE' ? 'INELIGIBLE' : 'ELIGIBLE',
    ...(typeof app.documentsAutoAttached === 'boolean'
      ? { documentsAutoAttached: app.documentsAutoAttached }
      : {}),
    ...(clampString(app.rejectionReason, 500)
      ? { rejectionReason: clampString(app.rejectionReason, 500) }
      : {}),
    ...(Array.isArray(app.exceptionReasons) && app.exceptionReasons.length > 0
      ? {
          exceptionReasons: app.exceptionReasons
            .slice(0, 20)
            .map((r) => String(r).slice(0, 400)),
        }
      : {}),
    ...(clampString(app.submittedAt, 64)
      ? { submittedAt: clampString(app.submittedAt, 64) }
      : {}),
    ...(clampString(app.createdAt, 64)
      ? { appCreatedAt: clampString(app.createdAt, 64) }
      : {}),
    ...(clampString(app.updatedAt, 64)
      ? { appUpdatedAt: clampString(app.updatedAt, 64) }
      : {}),
    ...(app.formSnapshot ? { formSnapshot: buildFormSnapshotPayload(app.formSnapshot) } : {}),
    ...(typeof app.isDemo === 'boolean' ? { isDemo: app.isDemo } : {}),
  });
}

export function buildPaymentPayload(
  payment: Payment,
  uid: string,
  courseId: string | undefined,
  existingRemote: Record<string, unknown> | null
): Record<string, unknown> {
  const id = sanitizeId(payment.id, 'pay');
  const studentId = sanitizeId(payment.applicantId, 'stu');
  const resolvedUid = sanitizeId(String(existingRemote?.userId ?? existingRemote?.uid ?? uid), uid);
  const resolvedCourseId = courseId
    ? sanitizeId(courseId, '')
    : clampString(existingRemote?.courseId, 128);

  return stripUndefinedDeep({
    id,
    uid: resolvedUid,
    userId: resolvedUid,
    studentId,
    applicantId: studentId,
    applicationId: sanitizeId(payment.applicationId, 'app'),
    ...(resolvedCourseId ? { courseId: resolvedCourseId } : {}),
    ...(clampString(payment.invoiceNo, 64)
      ? { invoiceNo: clampString(payment.invoiceNo, 64) }
      : {}),
    amount: Math.max(0, Number(payment.amount) || 0),
    method: clampString(payment.method, 80) ?? '',
    transactionId: clampString(payment.transactionId, 120) ?? '',
    status: payment.status,
    paidAt: clampString(payment.paidAt, 64) ?? '',
    ...(clampString(payment.failureReason, 300)
      ? { failureReason: clampString(payment.failureReason, 300) }
      : {}),
    ...(Array.isArray(payment.attempts)
      ? { attempts: stripUndefinedDeep(payment.attempts.slice(0, 50)) }
      : {}),
    ...(clampString(payment.createdAt, 64)
      ? { payCreatedAt: clampString(payment.createdAt, 64) }
      : {}),
    ...(clampString(payment.updatedAt, 64)
      ? { payUpdatedAt: clampString(payment.updatedAt, 64) }
      : {}),
    ...(typeof payment.isDemo === 'boolean' ? { isDemo: payment.isDemo } : {}),
  });
}

export function buildDocumentPayload(
  docItem: AamsDocument,
  uid: string,
  existingRemote: Record<string, unknown> | null
): Record<string, unknown> {
  const id = sanitizeId(docItem.id, 'doc');
  const studentId = sanitizeId(docItem.applicantId, 'stu');
  const resolvedUid = sanitizeId(String(existingRemote?.userId ?? existingRemote?.uid ?? uid), uid);
  const safeMime = docItem.mimeType === 'image/png' ? 'image/png' : 'image/jpeg';
  const preview = clampDataUrl(docItem.previewDataUrl, 350000);

  return stripUndefinedDeep({
    id,
    uid: resolvedUid,
    userId: resolvedUid,
    studentId,
    applicantId: studentId,
    applicationId: sanitizeId(docItem.applicationId, 'app'),
    docType: docItem.docType === 'SIGNATURE' ? 'SIGNATURE' : 'PHOTO',
    fileName: clampString(docItem.fileName, 200) ?? 'document.png',
    mimeType: safeMime,
    sizeBytes: Math.max(0, Math.min(1048576, Number(docItem.sizeBytes) || 0)),
    ...(clampString(docItem.fileHash, 128)
      ? { fileHash: clampString(docItem.fileHash, 128) }
      : {}),
    ...(preview ? { previewDataUrl: preview } : {}),
    ...(typeof docItem.width === 'number' ? { width: docItem.width } : {}),
    ...(typeof docItem.height === 'number' ? { height: docItem.height } : {}),
    ...(typeof docItem.humanPresencePassed === 'boolean'
      ? { humanPresencePassed: docItem.humanPresencePassed }
      : {}),
    ...(typeof docItem.reusedFromProfile === 'boolean'
      ? { reusedFromProfile: docItem.reusedFromProfile }
      : {}),
    verificationStatus: docItem.verificationStatus,
    ...(clampString(docItem.verificationNote, 400)
      ? { verificationNote: clampString(docItem.verificationNote, 400) }
      : {}),
    ...(clampString(docItem.rejectionReason, 400)
      ? { rejectionReason: clampString(docItem.rejectionReason, 400) }
      : {}),
    uploadedAt: clampString(docItem.uploadedAt, 64) ?? new Date().toISOString(),
    ...(typeof docItem.isDemo === 'boolean' ? { isDemo: docItem.isDemo } : {}),
  });
}

export function buildCyclePayload(
  cycle: AdmissionCycle,
  _existingRemote: Record<string, unknown> | null
): Record<string, unknown> {
  return stripUndefinedDeep({
    id: sanitizeId(cycle.id, 'cyc'),
    name: clampString(cycle.name, 120) ?? 'Admission Cycle',
    academicYear: clampString(cycle.academicYear, 32) ?? '2026-2027',
    status: cycle.status,
    applicationStart: clampString(cycle.applicationStart, 64) ?? '2026-01-01',
    applicationEnd: clampString(cycle.applicationEnd, 64) ?? '2026-12-31',
    instructions: clampString(cycle.instructions, 2000) ?? '',
  });
}

export function buildNoticePayload(notice: Notice): Record<string, unknown> {
  return stripUndefinedDeep({
    id: sanitizeId(notice.id, 'not'),
    cycleId: sanitizeId(notice.cycleId, 'cyc_2026_2027'),
    title: clampString(notice.title, 200) ?? 'Admission Notice',
    publishedDate: clampString(notice.publishedDate, 64) ?? new Date().toISOString().slice(0, 10),
    pdfLabel: clampString(notice.pdfLabel, 32) ?? 'PDF',
    ...(clampString(notice.summary, 4000)
      ? { summary: clampString(notice.summary, 4000) }
      : {}),
    ...(clampString(notice.category, 80)
      ? { category: clampString(notice.category, 80) }
      : {}),
    ...(clampString(notice.attachmentFileName, 200)
      ? { attachmentFileName: clampString(notice.attachmentFileName, 200) }
      : {}),
    ...(typeof notice.attachmentSizeBytes === 'number'
      ? { attachmentSizeBytes: notice.attachmentSizeBytes }
      : {}),
    isActive: notice.isActive !== false,
    isPublished: notice.isActive !== false,
  });
}

export function buildAdmitCardPayload(
  card: AdmitCard,
  uid: string
): Record<string, unknown> {
  const studentId = sanitizeId(card.applicantId, 'stu');
  return stripUndefinedDeep({
    id: sanitizeId(card.id, 'ac'),
    uid: sanitizeId(uid, 'user'),
    studentId,
    applicantId: studentId,
    cycleId: sanitizeId(card.cycleId, 'cyc_2026_2027'),
    applicationId: sanitizeId(card.applicationId, 'app'),
    rollNumber: clampString(card.rollNumber, 64) ?? '000000',
    issuedAt: clampString(card.issuedAt, 64) ?? new Date().toISOString(),
    examDate: clampString(card.examDate, 64) ?? '',
    examTime: clampString(card.examTime, 64) ?? '',
    ...(typeof card.isDemo === 'boolean' ? { isDemo: card.isDemo } : {}),
  });
}

export function buildExamCenterPayload(center: ExamCenter): Record<string, unknown> {
  return {
    id: sanitizeId(center.id, 'cen'),
    code: clampString(center.code, 32) ?? 'CEN',
    name: clampString(center.name, 160) ?? 'Exam Center',
    address: clampString(center.address, 300) ?? '',
    isActive: center.isActive !== false,
  };
}

export function buildExamRoomPayload(room: ExamRoom): Record<string, unknown> {
  return stripUndefinedDeep({
    id: sanitizeId(room.id, 'room'),
    centerId: sanitizeId(room.centerId, 'cen'),
    buildingName: clampString(room.buildingName, 120) ?? 'Building',
    roomNumber: clampString(room.roomNumber, 40) ?? '101',
    floor: clampString(room.floor, 40) ?? '',
    capacity: Math.max(1, Number(room.capacity) || 1),
    isActive: room.isActive !== false,
  });
}

export function buildSeatPlanPayload(seat: SeatPlan, uid: string): Record<string, unknown> {
  const studentId = sanitizeId(seat.applicantId, 'stu');
  const courseId = sanitizeId(seat.programId, 'prog');
  const published = seat.isPublished === true || seat.status === 'published';
  return stripUndefinedDeep({
    id: sanitizeId(seat.id, 'seat'),
    uid: sanitizeId(uid, 'user'),
    studentId,
    applicantId: studentId,
    cycleId: sanitizeId(seat.cycleId, 'cyc_2026_2027'),
    courseId,
    programId: courseId,
    examRoomId: sanitizeId(seat.examRoomId, 'room'),
    applicationId: sanitizeId(seat.applicationId, 'app'),
    examDate: clampString(seat.examDate, 64) ?? '',
    examTime: clampString(seat.examTime, 64) ?? '',
    rollNumber: clampString(seat.rollNumber, 64) ?? '',
    seatNumber: Math.max(0, Number(seat.seatNumber) || 0),
    status: published ? 'published' : 'draft',
    ...(clampString(seat.publishedAt, 64)
      ? { publishedAt: clampString(seat.publishedAt, 64) }
      : {}),
    isPublished: published,
    ...(typeof seat.isDemo === 'boolean' ? { isDemo: seat.isDemo } : {}),
  });
}

export function buildExamMarksPayload(marks: ExamMarks): Record<string, unknown> {
  return stripUndefinedDeep({
    id: sanitizeId(marks.id, 'mrk'),
    applicationId: sanitizeId(marks.applicationId, 'app'),
    applicantId: sanitizeId(marks.applicantId, 'stu'),
    programId: sanitizeId(marks.programId, 'prog'),
    rollNumber: clampString(marks.rollNumber, 64) ?? '',
    sectionScores: marks.sectionScores ?? {},
    totalMarks: Math.max(0, Number(marks.totalMarks) || 0),
    ...(typeof marks.isAbsent === 'boolean' ? { isAbsent: marks.isAbsent } : {}),
    enteredByAdminId: clampString(marks.enteredByAdminId, 128) ?? 'admin',
    marksUpdatedAt: clampString(marks.updatedAt, 64) ?? new Date().toISOString(),
    ...(typeof marks.isDemo === 'boolean' ? { isDemo: marks.isDemo } : {}),
  });
}

export function buildResultPayload(res: Result, uid: string): Record<string, unknown> {
  const studentId = sanitizeId(res.applicantId, 'stu');
  const courseId = sanitizeId(res.programId, 'prog');
  return stripUndefinedDeep({
    id: sanitizeId(res.id, 'res'),
    uid: sanitizeId(uid, 'user'),
    studentId,
    applicantId: studentId,
    applicationId: sanitizeId(res.applicationId, 'app'),
    courseId,
    programId: courseId,
    examMarksId: sanitizeId(res.examMarksId, 'mrk'),
    totalMarks: Number(res.totalMarks) || 0,
    percentage: Number(res.percentage) || 0,
    ...(clampString(res.grade, 16) ? { grade: clampString(res.grade, 16) } : {}),
    ...(typeof res.gpa === 'number' ? { gpa: res.gpa } : {}),
    passStatus: res.passStatus,
    meritPosition: res.meritPosition ?? null,
    tieStatus: res.tieStatus,
    ...(res.tieGroupId !== undefined ? { tieGroupId: res.tieGroupId ?? null } : {}),
    isPublished: res.isPublished === true,
    ...(clampString(res.publishedAt, 64)
      ? { publishedAt: clampString(res.publishedAt, 64) }
      : {}),
    ...(typeof res.isDemo === 'boolean' ? { isDemo: res.isDemo } : {}),
  });
}

export function buildMeritListPayload(ml: MeritList): Record<string, unknown> {
  return stripUndefinedDeep({
    id: sanitizeId(ml.id, 'ml'),
    cycleId: sanitizeId(ml.cycleId, 'cyc_2026_2027'),
    programId: sanitizeId(ml.programId, 'prog'),
    generatedAt: clampString(ml.generatedAt, 64) ?? new Date().toISOString(),
    isPublished: ml.isPublished === true,
    entriesCount: Number(ml.entriesCount) || 0,
    ...(clampString(ml.configSignature, 400)
      ? { configSignature: clampString(ml.configSignature, 400) }
      : {}),
    ...(clampString(ml.marksUpdatedAt, 64)
      ? { marksUpdatedAt: clampString(ml.marksUpdatedAt, 64) }
      : {}),
    ...(typeof ml.isUpdatedAfterPublish === 'boolean'
      ? { isUpdatedAfterPublish: ml.isUpdatedAfterPublish }
      : {}),
    ...(ml.resolvedTieGroups
      ? { resolvedTieGroups: stripUndefinedDeep(ml.resolvedTieGroups) }
      : {}),
    ...(typeof ml.isDemo === 'boolean' ? { isDemo: ml.isDemo } : {}),
  });
}

export function buildNotificationPayload(notif: Notification): Record<string, unknown> {
  const uid = sanitizeId(notif.userId, 'user');
  return stripUndefinedDeep({
    id: sanitizeId(notif.id, 'notif'),
    uid,
    userId: uid,
    ...(notif.applicantId ? { studentId: sanitizeId(notif.applicantId, 'stu') } : {}),
    ...(notif.applicantId ? { applicantId: sanitizeId(notif.applicantId, 'stu') } : {}),
    ...(notif.applicationId
      ? { applicationId: sanitizeId(notif.applicationId, 'app') }
      : {}),
    ...(clampString(notif.type, 64) ? { type: clampString(notif.type, 64) } : {}),
    ...(clampString(notif.link, 300) ? { link: clampString(notif.link, 300) } : {}),
    title: clampString(notif.title, 200) ?? 'Notification',
    message: clampString(notif.message, 1000) ?? 'Update available.',
    isRead: notif.isRead === true,
    notifCreatedAt: clampString(notif.createdAt, 64) ?? new Date().toISOString(),
  });
}

export function buildBoardRecordPayload(rec: BoardStudentRecord): Record<string, unknown> {
  return stripUndefinedDeep({
    id: sanitizeId(rec.id, 'brd'),
    ...(clampString(rec.studentName, 120)
      ? { studentName: clampString(rec.studentName, 120) }
      : {}),
    sscBoard: clampString(rec.sscBoard, 40) ?? '',
    sscRoll: clampString(rec.sscRoll, 32) ?? '',
    sscYear: Number(rec.sscYear) || 2024,
    sscGroup: rec.sscGroup,
    sscGpa: Number(rec.sscGpa) || 0,
    hscBoard: clampString(rec.hscBoard, 40) ?? '',
    hscRoll: clampString(rec.hscRoll, 32) ?? '',
    hscYear: Number(rec.hscYear) || 2026,
    hscGroup: rec.hscGroup,
    hscGpa: Number(rec.hscGpa) || 0,
    uploadedAt: clampString(rec.uploadedAt, 64) ?? new Date().toISOString(),
  });
}

export function buildAuditLogPayload(log: AuditLog): Record<string, unknown> {
  return {
    id: sanitizeId(log.id, 'audit'),
    actorUserId: sanitizeId(log.actorUserId, 'admin'),
    entityType: clampString(log.entityType, 40) ?? 'PROGRAM',
    entityId: clampString(log.entityId, 128) ?? 'unknown',
    action: clampString(log.action, 80) ?? 'ACTION',
    reason: clampString(log.reason, 500) ?? 'Action logged',
    beforeSnapshot: clampString(log.beforeSnapshot, 20000) ?? 'null',
    afterSnapshot: clampString(log.afterSnapshot, 20000) ?? 'null',
    logCreatedAt: clampString(log.createdAt, 64) ?? new Date().toISOString(),
  };
}

function buildUpdateDataWithDeletions(
  nextPayload: Record<string, unknown>,
  existingRemote: Record<string, unknown>,
  deletableKeys: string[]
): Record<string, unknown> {
  const out: Record<string, unknown> = {
    ...nextPayload,
    createdAt: existingRemote.createdAt ?? serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  for (const key of deletableKeys) {
    if (key in existingRemote && !(key in nextPayload)) {
      out[key] = deleteField();
    }
  }
  return out;
}

export async function persistCollectionsDeltaToFirestore(
  previousState: Record<string, unknown[]>,
  writes: Array<{ key: string; value: unknown[] }>
): Promise<void> {
  const firebaseUser = auth.currentUser;
  if (!firebaseUser || !firebaseUser.email) {
    throw new Error('You must sign in before saving changes.');
  }

  const isAdmin = await isFirebaseAdminUser(firebaseUser);
  const currentMem = readCollectionsFromMemory ? readCollectionsFromMemory() : previousState;
  const writeMap = new Map(writes.map((w) => [w.key, w.value]));

  const mergedUsers = (writeMap.get(KEY_USERS) ?? currentMem[KEY_USERS] ?? []) as User[];
  const mergedApplicants = (writeMap.get(KEY_APPLICANTS) ??
    currentMem[KEY_APPLICANTS] ??
    []) as Applicant[];
  const mergedRecords = (writeMap.get(KEY_ACADEMIC_RECORDS) ??
    currentMem[KEY_ACADEMIC_RECORDS] ??
    []) as AcademicRecord[];
  const mergedApps = (writeMap.get(KEY_APPLICATIONS) ??
    currentMem[KEY_APPLICATIONS] ??
    []) as Application[];

  const userById = new Map(mergedUsers.map((u) => [u.id, u]));
  const applicantById = new Map(mergedApplicants.map((a) => [a.id, a]));
  const recordByApplicantId = new Map(mergedRecords.map((r) => [r.applicantId, r]));
  const appById = new Map(mergedApps.map((a) => [a.id, a]));

  const resolveUidForApplicant = (applicantId: string): string => {
    const appProf = applicantById.get(applicantId);
    if (appProf?.userId) return sanitizeId(appProf.userId, firebaseUser.uid);
    const remoteStu = getCollectionSnapshotMap('students').get(sanitizeId(applicantId, 'stu'));
    if (remoteStu?.uid) return sanitizeId(String(remoteStu.uid), firebaseUser.uid);
    return sanitizeId(firebaseUser.uid, 'user');
  };

  const ops: Parameters<typeof commitWriteBatches>[0] = [];
  const authUid = sanitizeId(firebaseUser.uid, 'user');

  const diffSimpleCollection = <T extends { id: string }>(
    storageKey: string,
    collectionName: string,
    buildPayload: (item: T, existingRemote: Record<string, unknown> | null) => Record<string, unknown>,
    deletableKeys: string[] = [],
    allowForStudent: (item: T | null, existingRemote: Record<string, unknown> | null) => boolean = () =>
      isAdmin
  ) => {
    if (!writeMap.has(storageKey)) return;
    const prevItems = (previousState[storageKey] ?? []) as T[];
    const nextItems = (writeMap.get(storageKey) ?? []) as T[];
    const prevById = new Map(prevItems.map((i) => [sanitizeId(i.id, i.id), i]));
    const nextById = new Map(nextItems.map((i) => [sanitizeId(i.id, i.id), i]));
    const snapMap = getCollectionSnapshotMap(collectionName);

    for (const [docId] of prevById.entries()) {
      if (!nextById.has(docId)) {
        const remote = snapMap.get(docId) ?? null;
        if (!allowForStudent(null, remote)) continue;
        ops.push({ type: 'delete', collectionName, docId });
      }
    }

    for (const [docId, item] of nextById.entries()) {
      const remote = snapMap.get(docId) ?? null;
      if (!allowForStudent(item, remote)) continue;

      const payload = buildPayload(item, remote);
      if (remote && stableComparableString(payload) === stableComparableString(remote)) {
        continue;
      }

      if (remote) {
        ops.push({
          type: 'set',
          collectionName,
          docId,
          data: buildUpdateDataWithDeletions(payload, remote, deletableKeys),
          rawCacheData: { ...payload, createdAt: remote.createdAt ?? new Date() },
        });
      } else {
        ops.push({
          type: 'set',
          collectionName,
          docId,
          data: {
            ...payload,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          },
          rawCacheData: { ...payload, createdAt: new Date() },
        });
      }
    }
  };

  // Users
  if (writeMap.has(KEY_USERS)) {
    const prevUsers = (previousState[KEY_USERS] ?? []) as User[];
    const prevById = new Map(prevUsers.map((u) => [sanitizeId(u.id, u.id), u]));
    const nextById = new Map(mergedUsers.map((u) => [sanitizeId(u.id, u.id), u]));
    const snapMap = getCollectionSnapshotMap('users');

    for (const [docId] of prevById.entries()) {
      if (!nextById.has(docId) && isAdmin) {
        ops.push({ type: 'delete', collectionName: 'users', docId });
      }
    }

    for (const [docId, u] of nextById.entries()) {
      const remote = snapMap.get(docId) ?? null;
      if (!isAdmin && docId !== authUid) continue;
      const stu = mergedApplicants.find((a) => a.userId === u.id);
      const payload = buildUserPayload(u, stu?.id, remote);
      if (remote && stableComparableString(payload) === stableComparableString(remote)) {
        continue;
      }

      if (remote && !isAdmin) {
        // Student user updates must strictly touch ['fullName', 'phone', 'photoUrl', 'updatedAt']
        const diffUpdate: Record<string, unknown> = {};
        if (payload.fullName !== remote.fullName) diffUpdate.fullName = payload.fullName;
        if (payload.phone !== remote.phone && payload.phone !== undefined) {
          diffUpdate.phone = payload.phone;
        }
        if (payload.photoUrl !== remote.photoUrl && payload.photoUrl !== undefined) {
          diffUpdate.photoUrl = payload.photoUrl;
        }
        if (Object.keys(diffUpdate).length > 0) {
          ops.push({
            type: 'update',
            collectionName: 'users',
            docId,
            data: { ...diffUpdate, updatedAt: serverTimestamp() },
            rawCacheData: { ...remote, ...diffUpdate },
          });
        }
      } else if (remote) {
        ops.push({
          type: 'set',
          collectionName: 'users',
          docId,
          data: buildUpdateDataWithDeletions(payload, remote, ['phone', 'photoUrl', 'studentId', 'isDemo']),
          rawCacheData: { ...payload, createdAt: remote.createdAt ?? new Date() },
        });
      } else {
        ops.push({
          type: 'set',
          collectionName: 'users',
          docId,
          data: { ...payload, createdAt: serverTimestamp(), updatedAt: serverTimestamp() },
          rawCacheData: { ...payload, createdAt: new Date() },
        });
      }
    }
  }

  // Students (merges APPLICANTS + ACADEMIC_RECORDS + USER info)
  if (
    writeMap.has(KEY_APPLICANTS) ||
    writeMap.has(KEY_ACADEMIC_RECORDS) ||
    writeMap.has(KEY_USERS)
  ) {
    const prevApplicants = (previousState[KEY_APPLICANTS] ?? []) as Applicant[];
    const prevById = new Map(prevApplicants.map((a) => [sanitizeId(a.id, a.id), a]));
    const nextById = new Map(mergedApplicants.map((a) => [sanitizeId(a.id, a.id), a]));
    const snapMap = getCollectionSnapshotMap('students');

    for (const [docId] of prevById.entries()) {
      if (!nextById.has(docId) && isAdmin) {
        ops.push({ type: 'delete', collectionName: 'students', docId });
      }
    }

    for (const [docId, appProfile] of nextById.entries()) {
      const remote = snapMap.get(docId) ?? null;
      const uid = resolveUidForApplicant(appProfile.id);
      if (!isAdmin && uid !== authUid) continue;

      const user = userById.get(appProfile.userId);
      const record = recordByApplicantId.get(appProfile.id);
      const payload = buildStudentPayload(appProfile, user, record, remote);

      if (remote && stableComparableString(payload) === stableComparableString(remote)) {
        continue;
      }

      if (remote && !isAdmin) {
        // Student updates must respect allowed affectedKeys and avoid touching immutable fields like email/role/uid
        const diffUpdate: Record<string, unknown> = {};
        const allowedStudentKeys = new Set([
          'fullName',
          'phone',
          'dateOfBirth',
          'gender',
          'nationality',
          'religion',
          'bloodGroup',
          'guardianName',
          'fatherName',
          'motherName',
          'guardianPhone',
          'guardianOccupation',
          'address',
          'presentAddress',
          'permanentAddress',
          'sameAsPresentAddress',
          'district',
          'quota',
          'profilePhotoDataUrl',
          'academicRecordId',
          'sscBoard',
          'sscRoll',
          'sscYear',
          'sscGroup',
          'sscGpa',
          'hscBoard',
          'hscRoll',
          'hscYear',
          'hscGroup',
          'hscGpa',
        ]);
        for (const k of allowedStudentKeys) {
          if (k in payload && JSON.stringify(payload[k]) !== JSON.stringify(remote[k])) {
            diffUpdate[k] = payload[k];
          } else if (!(k in payload) && k in remote) {
            diffUpdate[k] = deleteField();
          }
        }
        if (Object.keys(diffUpdate).length > 0) {
          ops.push({
            type: 'update',
            collectionName: 'students',
            docId,
            data: { ...diffUpdate, updatedAt: serverTimestamp() },
            rawCacheData: { ...payload, createdAt: remote.createdAt ?? new Date() },
          });
        }
      } else if (remote) {
        ops.push({
          type: 'set',
          collectionName: 'students',
          docId,
          data: buildUpdateDataWithDeletions(payload, remote, [
            'profilePhotoDataUrl',
            'academicRecordId',
            'sscBoard',
            'sscRoll',
            'sscYear',
            'sscGroup',
            'sscGpa',
            'hscBoard',
            'hscRoll',
            'hscYear',
            'hscGroup',
            'hscGpa',
          ]),
          rawCacheData: { ...payload, createdAt: remote.createdAt ?? new Date() },
        });
      } else {
        ops.push({
          type: 'set',
          collectionName: 'students',
          docId,
          data: { ...payload, createdAt: serverTimestamp(), updatedAt: serverTimestamp() },
          rawCacheData: { ...payload, createdAt: new Date() },
        });
      }
    }
  }

  diffSimpleCollection<Program>(
    KEY_PROGRAMS,
    'courses',
    (prog) => buildCoursePayload(prog),
    ['description', 'resultConfig']
  );

  diffSimpleCollection<AdmissionCycle>(KEY_CYCLES, 'cycles', (cyc, remote) =>
    buildCyclePayload(cyc, remote)
  );

  diffSimpleCollection<Notice>(KEY_NOTICES, 'notices', (notice) =>
    buildNoticePayload(notice),
    ['summary', 'category', 'attachmentFileName', 'attachmentSizeBytes']
  );

  diffSimpleCollection<Application>(
    KEY_APPLICATIONS,
    'applications',
    (app, remote) => buildApplicationPayload(app, resolveUidForApplicant(app.applicantId), remote),
    ['rejectionReason', 'exceptionReasons', 'submittedAt', 'documentsAutoAttached', 'formSnapshot'],
    (app, remote) => {
      if (isAdmin) return true;
      const targetUid = app
        ? resolveUidForApplicant(app.applicantId)
        : String(remote?.userId ?? remote?.uid ?? '');
      return targetUid === authUid;
    }
  );

  diffSimpleCollection<Payment>(
    KEY_PAYMENTS,
    'payments',
    (pay, remote) =>
      buildPaymentPayload(
        pay,
        resolveUidForApplicant(pay.applicantId),
        appById.get(pay.applicationId)?.programId,
        remote
      ),
    ['failureReason', 'invoiceNo', 'attempts'],
    (pay, remote) => {
      if (isAdmin) return true;
      const targetUid = pay
        ? resolveUidForApplicant(pay.applicantId)
        : String(remote?.userId ?? remote?.uid ?? '');
      return targetUid === authUid;
    }
  );

  diffSimpleCollection<AamsDocument>(
    KEY_DOCUMENTS,
    'documents',
    (docItem, remote) =>
      buildDocumentPayload(docItem, resolveUidForApplicant(docItem.applicantId), remote),
    ['previewDataUrl', 'fileHash', 'rejectionReason', 'verificationNote', 'width', 'height', 'humanPresencePassed', 'reusedFromProfile'],
    (docItem, remote) => {
      if (isAdmin) return true;
      const targetUid = docItem
        ? resolveUidForApplicant(docItem.applicantId)
        : String(remote?.userId ?? remote?.uid ?? '');
      return targetUid === authUid;
    }
  );

  diffSimpleCollection<AdmitCard>(KEY_ADMIT_CARDS, 'admitCards', (card) =>
    buildAdmitCardPayload(card, resolveUidForApplicant(card.applicantId))
  );

  diffSimpleCollection<ExamCenter>(KEY_EXAM_CENTERS, 'examCenters', (center) =>
    buildExamCenterPayload(center)
  );

  diffSimpleCollection<ExamRoom>(KEY_EXAM_ROOMS, 'examRooms', (room) =>
    buildExamRoomPayload(room)
  );

  diffSimpleCollection<SeatPlan>(
    KEY_SEAT_PLANS,
    'seatPlans',
    (seat) => buildSeatPlanPayload(seat, resolveUidForApplicant(seat.applicantId)),
    ['publishedAt']
  );

  diffSimpleCollection<ExamMarks>(KEY_EXAM_MARKS, 'examMarks', (marks) =>
    buildExamMarksPayload(marks)
  );

  diffSimpleCollection<Result>(
    KEY_RESULTS,
    'results',
    (res) => buildResultPayload(res, resolveUidForApplicant(res.applicantId)),
    ['grade', 'gpa', 'publishedAt', 'tieGroupId']
  );

  diffSimpleCollection<MeritList>(
    KEY_MERIT_LISTS,
    'meritLists',
    (ml) => buildMeritListPayload(ml),
    ['configSignature', 'marksUpdatedAt', 'isUpdatedAfterPublish', 'resolvedTieGroups']
  );

  diffSimpleCollection<Notification>(
    KEY_NOTIFICATIONS,
    'notifications',
    (notif) => buildNotificationPayload(notif),
    ['studentId', 'applicantId', 'applicationId', 'type', 'link'],
    (notif, remote) => {
      if (isAdmin) return true;
      const targetUid = notif
        ? sanitizeId(notif.userId, authUid)
        : String(remote?.uid ?? '');
      return targetUid === authUid;
    }
  );

  diffSimpleCollection<BoardStudentRecord>(
    KEY_BOARD_RECORDS,
    'boardRecords',
    (rec) => buildBoardRecordPayload(rec),
    ['studentName']
  );

  diffSimpleCollection<AuditLog>(KEY_AUDIT_LOGS, 'auditLogs', (log) =>
    buildAuditLogPayload(log)
  );

  await commitWriteBatches(ops);
}

export async function getLegacyImportStatus(): Promise<LegacyImportStatus> {
  const path = 'appMeta/legacyImport';
  try {
    const snap = await getDoc(doc(db, 'appMeta', 'legacyImport'));
    if (!snap.exists()) {
      return { completed: false };
    }
    const data = snap.data();
    return {
      completed: data.completed === true,
      importedByUid: typeof data.importedByUid === 'string' ? data.importedByUid : undefined,
      importedByEmail:
        typeof data.importedByEmail === 'string' ? data.importedByEmail : undefined,
      counts:
        data.counts && typeof data.counts === 'object'
          ? (data.counts as Record<string, number>)
          : undefined,
      completedAtIso: typeof data.completedAtIso === 'string' ? data.completedAtIso : undefined,
    };
  } catch (error) {
    if (error instanceof Error && error.message.toLowerCase().includes('permission')) {
      return { completed: false };
    }
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function commitAdminBatchToFirestore(
  operations: Parameters<typeof commitWriteBatches>[0]
): Promise<void> {
  await commitWriteBatches(operations);
}
