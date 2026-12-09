import { serverTimestamp } from 'firebase/firestore';
import { SEED_PROGRAMS } from '../data/seed';
import { AAMS_STORAGE_KEYS } from '../data/store';
import type {
  AcademicRecord,
  AdmissionCycle,
  AdmitCard,
  Applicant,
  Application,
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
  Program,
  Result,
  SeatPlan,
  User,
} from '../data/types';
import { auth } from '../firebase';
import {
  buildAdmitCardPayload,
  buildApplicationPayload,
  buildAuditLogPayload,
  buildBoardRecordPayload,
  buildCoursePayload,
  buildCyclePayload,
  buildDocumentPayload,
  buildExamCenterPayload,
  buildExamMarksPayload,
  buildExamRoomPayload,
  buildMeritListPayload,
  buildNoticePayload,
  buildNotificationPayload,
  buildPaymentPayload,
  buildResultPayload,
  buildSeatPlanPayload,
  buildStudentPayload,
  buildUserPayload,
  clampString,
  commitAdminBatchToFirestore,
  getLegacyImportStatus,
  getRemoteCollectionIds,
  getRemoteDocSnapshot,
  isFirebaseAdminUser,
  sanitizeId,
  type LegacyImportStatus,
} from './firestoreRepository';

export interface StorageReader {
  readonly length: number;
  key(index: number): string | null;
  getItem(key: string): string | null;
}

export interface LegacyLocalStorageSnapshot {
  users: User[];
  applicants: Applicant[];
  academicRecords: AcademicRecord[];
  cycles: AdmissionCycle[];
  programs: Program[];
  notices: Notice[];
  applications: Application[];
  documents: AamsDocument[];
  payments: Payment[];
  admitCards: AdmitCard[];
  examCenters: ExamCenter[];
  examRooms: ExamRoom[];
  seatPlans: SeatPlan[];
  examMarks: ExamMarks[];
  results: Result[];
  meritLists: MeritList[];
  notifications: Notification[];
  boardRecords: BoardStudentRecord[];
  auditLogs: AuditLog[];
  counts: Record<string, number>;
  totalRecords: number;
  hasLegacySingularApplication: boolean;
}

export interface LegacyImportResult {
  status: LegacyImportStatus;
  importedCounts: Record<string, number>;
  skippedOrphans: number;
  totalUploaded: number;
}

const LEGACY_SINGULAR_APP_KEY = 'aams_application';

function getBrowserStorage(): StorageReader | null {
  if (typeof window === 'undefined' || !window.localStorage) {
    return null;
  }
  return window.localStorage;
}

function readJsonArray<T>(storage: StorageReader, key: string): T[] {
  if (key.startsWith('aams_test_')) return [];
  const raw = storage.getItem(key);
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed.filter((item): item is T => Boolean(item && typeof item === 'object'));
    }
    if (parsed && typeof parsed === 'object') {
      return [parsed as T];
    }
    return [];
  } catch {
    return [];
  }
}

function normalizeLegacyApplication(raw: unknown): Application | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.id !== 'string' || typeof obj.applicantId !== 'string') {
    return null;
  }

  const now = new Date().toISOString();
  const unitId =
    typeof obj.unitId === 'string' && obj.unitId.trim()
      ? obj.unitId.trim()
      : typeof obj.programId === 'string'
        ? obj.programId.trim()
        : '';
  const programId =
    typeof obj.programId === 'string' && obj.programId.trim() ? obj.programId.trim() : unitId;

  if (!programId) return null;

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
    ...(obj as unknown as Application),
    id: obj.id,
    applicantId: obj.applicantId,
    cycleId: typeof obj.cycleId === 'string' && obj.cycleId.trim() ? obj.cycleId : 'cyc_2026_2027',
    programId,
    unitId: unitId || programId,
    zone: typeof obj.zone === 'string' ? obj.zone : '',
    applicationNo:
      typeof obj.applicationNo === 'string' && obj.applicationNo.trim()
        ? obj.applicationNo
        : `AAMS-${obj.id}`,
    status: (obj.status as Application['status']) ?? 'DRAFT',
    eligibilityStatus: obj.eligibilityStatus === 'INELIGIBLE' ? 'INELIGIBLE' : 'ELIGIBLE',
    createdAt,
    updatedAt,
  };
}

function normalizeLegacyUser(raw: unknown): User | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.id !== 'string' || !obj.id.trim()) return null;
  const rawRole = String(obj.role ?? 'APPLICANT').toUpperCase();
  return {
    id: obj.id,
    email: typeof obj.email === 'string' && obj.email.trim() ? obj.email : `${obj.id}@legacy.local`,
    passwordHash: '',
    role: rawRole === 'ADMIN' ? 'ADMIN' : 'APPLICANT',
    fullName:
      typeof obj.fullName === 'string' && obj.fullName.trim() ? obj.fullName : 'Legacy User',
    phone: typeof obj.phone === 'string' ? obj.phone : '',
    isActive: obj.isActive !== false,
    createdAt:
      typeof obj.createdAt === 'string' && obj.createdAt.trim()
        ? obj.createdAt
        : new Date().toISOString(),
    isDemo: typeof obj.isDemo === 'boolean' ? obj.isDemo : undefined,
  };
}

function dedupeById<T extends { id: string }>(items: T[]): T[] {
  const map = new Map<string, T>();
  for (const item of items) {
    if (item && typeof item.id === 'string' && item.id.trim()) {
      map.set(item.id, item);
    }
  }
  return Array.from(map.values());
}

export function inspectLegacyLocalStorage(storageArg?: StorageReader | null): LegacyLocalStorageSnapshot {
  const storage = storageArg === undefined ? getBrowserStorage() : storageArg;

  if (!storage) {
    return {
      users: [],
      applicants: [],
      academicRecords: [],
      cycles: [],
      programs: [],
      notices: [],
      applications: [],
      documents: [],
      payments: [],
      admitCards: [],
      examCenters: [],
      examRooms: [],
      seatPlans: [],
      examMarks: [],
      results: [],
      meritLists: [],
      notifications: [],
      boardRecords: [],
      auditLogs: [],
      counts: {},
      totalRecords: 0,
      hasLegacySingularApplication: false,
    };
  }

  const users = dedupeById(
    readJsonArray<unknown>(storage, AAMS_STORAGE_KEYS.USERS)
      .map(normalizeLegacyUser)
      .filter((u): u is User => Boolean(u))
  );
  const applicants = dedupeById(readJsonArray<Applicant>(storage, AAMS_STORAGE_KEYS.APPLICANTS));
  const academicRecords = dedupeById(
    readJsonArray<AcademicRecord>(storage, AAMS_STORAGE_KEYS.ACADEMIC_RECORDS)
  );
  const cycles = dedupeById(readJsonArray<AdmissionCycle>(storage, AAMS_STORAGE_KEYS.CYCLES));
  const programs = dedupeById(readJsonArray<Program>(storage, AAMS_STORAGE_KEYS.PROGRAMS));
  const notices = dedupeById(readJsonArray<Notice>(storage, AAMS_STORAGE_KEYS.NOTICES));

  const rawApps = readJsonArray<unknown>(storage, AAMS_STORAGE_KEYS.APPLICATIONS);
  const rawSingularApps = readJsonArray<unknown>(storage, LEGACY_SINGULAR_APP_KEY);
  const applications = dedupeById(
    [...rawApps, ...rawSingularApps]
      .map(normalizeLegacyApplication)
      .filter((a): a is Application => Boolean(a))
  );

  const documents = dedupeById(readJsonArray<AamsDocument>(storage, AAMS_STORAGE_KEYS.DOCUMENTS));
  const payments = dedupeById(readJsonArray<Payment>(storage, AAMS_STORAGE_KEYS.PAYMENTS));
  const admitCards = dedupeById(readJsonArray<AdmitCard>(storage, AAMS_STORAGE_KEYS.ADMIT_CARDS));
  const examCenters = dedupeById(readJsonArray<ExamCenter>(storage, AAMS_STORAGE_KEYS.EXAM_CENTERS));
  const examRooms = dedupeById(readJsonArray<ExamRoom>(storage, AAMS_STORAGE_KEYS.EXAM_ROOMS));
  const seatPlans = dedupeById(readJsonArray<SeatPlan>(storage, AAMS_STORAGE_KEYS.SEAT_PLANS));
  const examMarks = dedupeById(readJsonArray<ExamMarks>(storage, AAMS_STORAGE_KEYS.EXAM_MARKS));
  const results = dedupeById(readJsonArray<Result>(storage, AAMS_STORAGE_KEYS.RESULTS));
  const meritLists = dedupeById(readJsonArray<MeritList>(storage, AAMS_STORAGE_KEYS.MERIT_LISTS));
  const notifications = dedupeById(
    readJsonArray<Notification>(storage, AAMS_STORAGE_KEYS.NOTIFICATIONS)
  );
  const boardRecords = dedupeById(
    readJsonArray<BoardStudentRecord>(storage, AAMS_STORAGE_KEYS.BOARD_RECORDS)
  );
  const auditLogs = dedupeById(readJsonArray<AuditLog>(storage, AAMS_STORAGE_KEYS.AUDIT_LOGS));

  const counts: Record<string, number> = {
    users: users.length,
    students: applicants.length,
    academicRecords: academicRecords.length,
    cycles: cycles.length,
    courses: programs.length,
    notices: notices.length,
    applications: applications.length,
    documents: documents.length,
    payments: payments.length,
    admitCards: admitCards.length,
    examCenters: examCenters.length,
    examRooms: examRooms.length,
    seatPlans: seatPlans.length,
    examMarks: examMarks.length,
    results: results.length,
    meritLists: meritLists.length,
    notifications: notifications.length,
    boardRecords: boardRecords.length,
    auditLogs: auditLogs.length,
  };

  const totalRecords = Object.values(counts).reduce((sum, n) => sum + n, 0);

  return {
    users,
    applicants,
    academicRecords,
    cycles,
    programs,
    notices,
    applications,
    documents,
    payments,
    admitCards,
    examCenters,
    examRooms,
    seatPlans,
    examMarks,
    results,
    meritLists,
    notifications,
    boardRecords,
    auditLogs,
    counts,
    totalRecords,
    hasLegacySingularApplication: rawSingularApps.length > 0,
  };
}

type BatchOp = Parameters<typeof commitAdminBatchToFirestore>[0][number];

function makeUpsertOp(
  collectionName: string,
  docId: string,
  payload: Record<string, unknown>
): BatchOp {
  const existing = getRemoteDocSnapshot(collectionName, docId);
  return {
    type: 'set',
    collectionName,
    docId,
    data: {
      ...payload,
      createdAt: existing?.createdAt ?? serverTimestamp(),
      updatedAt: serverTimestamp(),
    },
    rawCacheData: {
      ...payload,
      createdAt: existing?.createdAt ?? new Date(),
    },
  };
}

export const legacyImportService = {
  inspectLegacyLocalStorage(storage?: StorageReader | null): LegacyLocalStorageSnapshot {
    return inspectLegacyLocalStorage(storage);
  },

  async getImportStatus(): Promise<LegacyImportStatus> {
    return getLegacyImportStatus();
  },

  async importLegacyDataToFirestore(storage?: StorageReader | null): Promise<LegacyImportResult> {
    const firebaseUser = auth.currentUser;
    if (!firebaseUser || !firebaseUser.emailVerified) {
      throw new Error('Sign in with an administrator Google account before importing data.');
    }

    const admin = await isFirebaseAdminUser(firebaseUser);
    if (!admin) {
      throw new Error('Only administrators can import legacy localStorage data.');
    }

    const existingStatus = await getLegacyImportStatus();
    if (existingStatus.completed) {
      throw new Error('Legacy localStorage data has already been imported to Firestore.');
    }

    const snapshot = inspectLegacyLocalStorage(storage);
    if (snapshot.totalRecords === 0) {
      throw new Error('No legacy localStorage data was found in this browser.');
    }

    const adminUid = sanitizeId(firebaseUser.uid, 'admin');
    const userById = new Map(snapshot.users.map((u) => [u.id, u]));
    const applicantById = new Map(snapshot.applicants.map((a) => [a.id, a]));
    const recordByApplicantId = new Map(snapshot.academicRecords.map((r) => [r.applicantId, r]));

    const resolveUid = (applicantId: string): string => {
      const appProfile = applicantById.get(applicantId);
      if (appProfile?.userId) return sanitizeId(appProfile.userId, adminUid);
      const remoteStu = getRemoteDocSnapshot('students', sanitizeId(applicantId, 'stu'));
      if (remoteStu?.uid) return sanitizeId(String(remoteStu.uid), adminUid);
      return sanitizeId(applicantId, adminUid);
    };

    // === Phase 1: Reference catalog, users, and students ===
    const phase1Ops: BatchOp[] = [];
    const stagedCourseIds = new Set(getRemoteCollectionIds('courses'));
    const stagedStudentIds = new Set(getRemoteCollectionIds('students'));

    for (const cycle of snapshot.cycles) {
      const id = sanitizeId(cycle.id, 'cyc');
      const existing = getRemoteDocSnapshot('cycles', id);
      phase1Ops.push(makeUpsertOp('cycles', id, buildCyclePayload({ ...cycle, id }, existing)));
    }

    for (const program of snapshot.programs) {
      const id = sanitizeId(program.id, 'prog');
      stagedCourseIds.add(id);
      phase1Ops.push(makeUpsertOp('courses', id, buildCoursePayload({ ...program, id })));
    }

    // Ensure any course referenced by legacy applications is present (from SEED_PROGRAMS if missing)
    for (const app of snapshot.applications) {
      const courseId = sanitizeId(app.programId, 'prog');
      if (!stagedCourseIds.has(courseId)) {
        const seedProgram = SEED_PROGRAMS.find((p) => sanitizeId(p.id, 'prog') === courseId);
        if (seedProgram) {
          stagedCourseIds.add(courseId);
          phase1Ops.push(
            makeUpsertOp('courses', courseId, buildCoursePayload({ ...seedProgram, id: courseId }))
          );
        }
      }
    }

    for (const center of snapshot.examCenters) {
      const id = sanitizeId(center.id, 'cen');
      phase1Ops.push(makeUpsertOp('examCenters', id, buildExamCenterPayload({ ...center, id })));
    }

    for (const room of snapshot.examRooms) {
      const id = sanitizeId(room.id, 'room');
      phase1Ops.push(makeUpsertOp('examRooms', id, buildExamRoomPayload({ ...room, id })));
    }

    for (const notice of snapshot.notices) {
      const id = sanitizeId(notice.id, 'not');
      phase1Ops.push(makeUpsertOp('notices', id, buildNoticePayload({ ...notice, id })));
    }

    for (const user of snapshot.users) {
      const id = sanitizeId(user.id, 'usr');
      const existing = getRemoteDocSnapshot('users', id);
      const stu = snapshot.applicants.find((a) => a.userId === user.id);
      const payload = buildUserPayload({ ...user, id }, stu?.id, existing);
      phase1Ops.push(makeUpsertOp('users', id, payload));
    }

    for (const applicant of snapshot.applicants) {
      const id = sanitizeId(applicant.id, 'stu');
      stagedStudentIds.add(id);
      const existing = getRemoteDocSnapshot('students', id);
      const linkedUser = userById.get(applicant.userId);
      const linkedRecord = recordByApplicantId.get(applicant.id);
      const payload = buildStudentPayload(
        { ...applicant, id },
        linkedUser,
        linkedRecord,
        existing
      );
      phase1Ops.push(makeUpsertOp('students', id, payload));
    }

    // Synthesize minimal student record for orphaned applicantId referenced by applications
    for (const app of snapshot.applications) {
      const studentId = sanitizeId(app.applicantId, 'stu');
      if (!stagedStudentIds.has(studentId)) {
        stagedStudentIds.add(studentId);
        const fallbackApplicant: Applicant = {
          id: studentId,
          userId: studentId,
          dateOfBirth: '',
          gender: '',
          guardianName: '',
          address: '',
          quota: 'General',
        };
        const linkedRecord = recordByApplicantId.get(app.applicantId);
        const payload = buildStudentPayload(
          fallbackApplicant,
          userById.get(app.applicantId),
          linkedRecord,
          getRemoteDocSnapshot('students', studentId)
        );
        phase1Ops.push(makeUpsertOp('students', studentId, payload));
      }
    }

    await commitAdminBatchToFirestore(phase1Ops);

    // === Phase 2: Applications (after students & courses exist in Firestore) ===
    const phase2Ops: BatchOp[] = [];
    const stagedAppIds = new Set(getRemoteCollectionIds('applications'));
    const appById = new Map<string, Application>();
    let skippedOrphans = 0;

    for (const app of snapshot.applications) {
      const id = sanitizeId(app.id, 'app');
      const studentId = sanitizeId(app.applicantId, 'stu');
      const courseId = sanitizeId(app.programId, 'prog');
      if (!stagedStudentIds.has(studentId) || !stagedCourseIds.has(courseId)) {
        skippedOrphans += 1;
        continue;
      }
      stagedAppIds.add(id);
      appById.set(id, app);
      const existing = getRemoteDocSnapshot('applications', id);
      const payload = buildApplicationPayload(
        { ...app, id },
        resolveUid(app.applicantId),
        existing
      );
      phase2Ops.push(makeUpsertOp('applications', id, payload));
    }

    await commitAdminBatchToFirestore(phase2Ops);

    // === Phase 3: Dependent operational records + one-time completion marker ===
    const phase3Ops: BatchOp[] = [];
    const importedCounts: Record<string, number> = {
      users: snapshot.users.length,
      students: stagedStudentIds.size,
      cycles: snapshot.cycles.length,
      courses: snapshot.programs.length,
      notices: snapshot.notices.length,
      applications: appById.size,
      documents: 0,
      payments: 0,
      admitCards: 0,
      examCenters: snapshot.examCenters.length,
      examRooms: snapshot.examRooms.length,
      seatPlans: 0,
      examMarks: 0,
      results: 0,
      meritLists: 0,
      notifications: 0,
      boardRecords: 0,
      auditLogs: 0,
    };

    for (const docItem of snapshot.documents) {
      const id = sanitizeId(docItem.id, 'doc');
      const appId = sanitizeId(docItem.applicationId, 'app');
      if (!stagedAppIds.has(appId)) {
        skippedOrphans += 1;
        continue;
      }
      const existing = getRemoteDocSnapshot('documents', id);
      const payload = buildDocumentPayload(
        { ...docItem, id },
        resolveUid(docItem.applicantId),
        existing
      );
      phase3Ops.push(makeUpsertOp('documents', id, payload));
      importedCounts.documents += 1;
    }

    for (const payment of snapshot.payments) {
      const id = sanitizeId(payment.id, 'pay');
      const appId = sanitizeId(payment.applicationId, 'app');
      if (!stagedAppIds.has(appId)) {
        skippedOrphans += 1;
        continue;
      }
      const existing = getRemoteDocSnapshot('payments', id);
      const linkedApp = appById.get(appId);
      const payload = buildPaymentPayload(
        { ...payment, id },
        resolveUid(payment.applicantId),
        linkedApp?.programId,
        existing
      );
      phase3Ops.push(makeUpsertOp('payments', id, payload));
      importedCounts.payments += 1;
    }

    for (const card of snapshot.admitCards) {
      const id = sanitizeId(card.id, 'ac');
      const payload = buildAdmitCardPayload({ ...card, id }, resolveUid(card.applicantId));
      phase3Ops.push(makeUpsertOp('admitCards', id, payload));
      importedCounts.admitCards += 1;
    }

    for (const seat of snapshot.seatPlans) {
      const id = sanitizeId(seat.id, 'seat');
      const payload = buildSeatPlanPayload({ ...seat, id }, resolveUid(seat.applicantId));
      phase3Ops.push(makeUpsertOp('seatPlans', id, payload));
      importedCounts.seatPlans += 1;
    }

    for (const marks of snapshot.examMarks) {
      const id = sanitizeId(marks.id, 'mrk');
      const payload = buildExamMarksPayload({ ...marks, id });
      phase3Ops.push(makeUpsertOp('examMarks', id, payload));
      importedCounts.examMarks += 1;
    }

    for (const res of snapshot.results) {
      const id = sanitizeId(res.id, 'res');
      const payload = buildResultPayload({ ...res, id }, resolveUid(res.applicantId));
      phase3Ops.push(makeUpsertOp('results', id, payload));
      importedCounts.results += 1;
    }

    for (const ml of snapshot.meritLists) {
      const id = sanitizeId(ml.id, 'ml');
      const payload = buildMeritListPayload({ ...ml, id });
      phase3Ops.push(makeUpsertOp('meritLists', id, payload));
      importedCounts.meritLists += 1;
    }

    for (const notif of snapshot.notifications) {
      const id = sanitizeId(notif.id, 'notif');
      const payload = buildNotificationPayload({ ...notif, id });
      phase3Ops.push(makeUpsertOp('notifications', id, payload));
      importedCounts.notifications += 1;
    }

    for (const rec of snapshot.boardRecords) {
      const id = sanitizeId(rec.id, 'brd');
      const payload = buildBoardRecordPayload({ ...rec, id });
      phase3Ops.push(makeUpsertOp('boardRecords', id, payload));
      importedCounts.boardRecords += 1;
    }

    // auditLogs forbid update/delete in firestore.rules, so only create non-existing IDs
    const existingAuditIds = new Set(getRemoteCollectionIds('auditLogs'));
    for (const log of snapshot.auditLogs) {
      const id = sanitizeId(log.id, 'audit');
      if (existingAuditIds.has(id)) continue;
      const payload = buildAuditLogPayload({ ...log, id });
      phase3Ops.push({
        type: 'set',
        collectionName: 'auditLogs',
        docId: id,
        data: {
          ...payload,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
        rawCacheData: { ...payload, createdAt: new Date() },
      });
      importedCounts.auditLogs += 1;
    }

    const completedAtIso = new Date().toISOString();
    const importedByEmail = clampString(firebaseUser.email, 180) ?? '';
    const completionStatus: LegacyImportStatus = {
      completed: true,
      importedByUid: adminUid,
      importedByEmail,
      counts: importedCounts,
      completedAtIso,
    };

    phase3Ops.push({
      type: 'set',
      collectionName: 'appMeta',
      docId: 'legacyImport',
      data: {
        id: 'legacyImport',
        ...completionStatus,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
      rawCacheData: {
        id: 'legacyImport',
        ...completionStatus,
        createdAt: new Date(),
      },
    });

    await commitAdminBatchToFirestore(phase3Ops);

    const totalUploaded = Object.values(importedCounts).reduce((sum, n) => sum + n, 0);

    return {
      status: completionStatus,
      importedCounts,
      skippedOrphans,
      totalUploaded,
    };
  },
};
