import type {
  AcademicRecord,
  AdmissionCycle,
  AdmitCard,
  Applicant,
  ApplicantVerificationRecord,
  Application,
  AuditLog,
  BoardStudentRecord,
  Document,
  ExamCenter,
  ExamMarks,
  ExamRoom,
  MeritList,
  Notice,
  Notification,
  Payment,
  Program,
  PublicUser,
  Result,
  SeatPlan,
  User,
} from '../../src/data/types.ts';
import type { ICollectionRepository, IDataStore } from './jsonStore.ts';

// Internal server-only record; storageKey is never sent in HTTP responses.
export interface StoredDocument extends Document {
  storageKey: string;
}

export interface InvoiceCounterRecord {
  id: string;
  year: string;
  lastSeq: number;
}

export interface RollCounterRecord {
  id: string;
  cycleId: string;
  lastSeq: number;
}

export interface ServerRepositories {
  store: IDataStore;
  users: ICollectionRepository<User>;
  applicants: ICollectionRepository<Applicant>;
  applicantVerifications: ICollectionRepository<ApplicantVerificationRecord>;
  academicRecords: ICollectionRepository<AcademicRecord>;
  boardRecords: ICollectionRepository<BoardStudentRecord>;
  applications: ICollectionRepository<Application>;
  documents: ICollectionRepository<StoredDocument>;
  payments: ICollectionRepository<Payment>;
  invoiceCounters: ICollectionRepository<InvoiceCounterRecord>;
  admitCards: ICollectionRepository<AdmitCard>;
  seatPlans: ICollectionRepository<SeatPlan>;
  rollCounters: ICollectionRepository<RollCounterRecord>;
  examMarks: ICollectionRepository<ExamMarks>;
  results: ICollectionRepository<Result>;
  meritLists: ICollectionRepository<MeritList>;
  notifications: ICollectionRepository<Notification>;
  auditLogs: ICollectionRepository<AuditLog>;
  cycles: ICollectionRepository<AdmissionCycle>;
  programs: ICollectionRepository<Program>;
  examCenters: ICollectionRepository<ExamCenter>;
  examRooms: ICollectionRepository<ExamRoom>;
  notices: ICollectionRepository<Notice>;
}

export function createRepositories(store: IDataStore): ServerRepositories {
  return {
    store,
    users: store.collection<User>('users'),
    applicants: store.collection<Applicant>('applicants'),
    applicantVerifications: store.collection<ApplicantVerificationRecord>('applicant_verifications'),
    academicRecords: store.collection<AcademicRecord>('academicRecords'),
    boardRecords: store.collection<BoardStudentRecord>('boardRecords'),
    applications: store.collection<Application>('applications'),
    documents: store.collection<StoredDocument>('documents'),
    payments: store.collection<Payment>('payments'),
    invoiceCounters: store.collection<InvoiceCounterRecord>('invoiceCounters'),
    admitCards: store.collection<AdmitCard>('admitCards'),
    seatPlans: store.collection<SeatPlan>('seatPlans'),
    rollCounters: store.collection<RollCounterRecord>('rollCounters'),
    examMarks: store.collection<ExamMarks>('examMarks'),
    results: store.collection<Result>('results'),
    meritLists: store.collection<MeritList>('meritLists'),
    notifications: store.collection<Notification>('notifications'),
    auditLogs: store.collection<AuditLog>('auditLogs'),
    cycles: store.collection<AdmissionCycle>('cycles'),
    programs: store.collection<Program>('programs'),
    examCenters: store.collection<ExamCenter>('examCenters'),
    examRooms: store.collection<ExamRoom>('examRooms'),
    notices: store.collection<Notice>('notices'),
  };
}

export function toPublicUser(user: User): PublicUser {
  const { passwordHash: _omitted, ...publicFields } = user;
  return publicFields;
}

export function toPublicDocument(doc: StoredDocument): Document {
  const { storageKey: _omitted, ...publicFields } = doc;
  return publicFields;
}

