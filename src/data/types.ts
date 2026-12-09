export type UserRole = 'APPLICANT' | 'ADMIN';

export type AcademicGroup = 'SCIENCE' | 'HUMANITIES' | 'BUSINESS';

export type CycleStatus = 'UPCOMING' | 'OPEN' | 'CLOSED';

export type ApplicationStatus =
  | 'DRAFT'
  | 'SUBMITTED'
  | 'DOC_EXCEPTION'
  | 'DOCUMENTS_REJECTED'
  | 'DOCUMENTS_VERIFIED'
  | 'PAYMENT_PENDING'
  | 'PAYMENT_FAILED'
  | 'CONFIRMED'
  | 'ADMIT_CARD_ISSUED'
  | 'SEAT_ASSIGNED'
  | 'RESULT_PUBLISHED';

export type DocumentType = 'PHOTO' | 'SIGNATURE';

export type DocumentVerificationStatus =
  | 'PENDING'
  | 'VERIFIED'
  | 'FAILED'
  | 'EXCEPTION'
  | 'REJECTED';

export type PaymentStatus = 'PENDING' | 'PAID' | 'FAILED';

export type TieBreakerKey =
  | 'TOTAL_MARKS'
  | 'HSC_GPA'
  | 'SSC_GPA'
  | `SECTION_MARKS(${string})`
  | 'totalMarks'
  | 'hscGpa'
  | 'sscGpa';

export interface MarksDistributionSection {
  id: string;
  name: string;
  maxMarks: number;
}

export interface GradeScaleEntry {
  minMarks: number;
  maxMarks: number;
  minPercent?: number;
  grade: string;
  gpa: number;
}

export interface ResultConfig {
  marksDistribution: {
    sections: MarksDistributionSection[];
    totalMaxMarks: number;
  };
  passMark: number;
  enableGpaScale: boolean;
  gradingScale: GradeScaleEntry[];
  tieBreakers: TieBreakerKey[];
  unresolvedTiePolicy: 'Tie - Manual Review Required';
}

export interface User {
  id: string;
  email: string;
  /** DEV-ONLY: Local prototype credential field; removed in Phase 2 backend. */
  passwordHash: string;
  role: UserRole;
  fullName: string;
  phone: string;
  isActive: boolean;
  createdAt: string;
  /** DEV-ONLY: Flag identifying generated demo records for cleanup. */
  isDemo?: boolean;
}

export type PublicUser = Omit<User, 'passwordHash'>;

export interface ApplicationFormData {
  dateOfBirth: string;
  gender: string;
  nationality: string;
  religion?: string;
  bloodGroup?: string;
  fatherName: string;
  motherName: string;
  guardianPhone: string;
  guardianOccupation?: string;
  presentAddress: string;
  permanentAddress: string;
  sameAsPresentAddress?: boolean;
  district: string;
  quota: string;
}

export interface Applicant {
  id: string;
  userId: string;
  dateOfBirth: string;
  gender: string;
  guardianName: string;
  address: string;
  quota: string;
  nationality?: string;
  religion?: string;
  bloodGroup?: string;
  fatherName?: string;
  motherName?: string;
  guardianPhone?: string;
  guardianOccupation?: string;
  presentAddress?: string;
  permanentAddress?: string;
  sameAsPresentAddress?: boolean;
  district?: string;
  profilePhotoDataUrl?: string;
  /** DEV-ONLY: Flag identifying generated demo records for cleanup. */
  isDemo?: boolean;
}

export interface AcademicRecord {
  id: string;
  applicantId: string;
  sscBoard: string;
  sscRoll: string;
  sscYear: number;
  sscGroup: AcademicGroup;
  sscGpa: number;
  hscBoard: string;
  hscRoll: string;
  hscYear: number;
  hscGroup: AcademicGroup;
  hscGpa: number;
  /** DEV-ONLY: Flag identifying generated demo records for cleanup. */
  isDemo?: boolean;
}

export interface BoardStudentRecord {
  id: string;
  studentName?: string;
  sscBoard: string;
  sscRoll: string;
  sscYear: number;
  sscGroup: AcademicGroup;
  sscGpa: number;
  hscBoard: string;
  hscRoll: string;
  hscYear: number;
  hscGroup: AcademicGroup;
  hscGpa: number;
  uploadedAt: string;
}

export interface AdmissionCycle {
  id: string;
  name: string;
  academicYear: string;
  status: CycleStatus;
  applicationStart: string;
  applicationEnd: string;
  instructions: string;
}

export interface Program {
  id: string;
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
  resultConfig: ResultConfig;
}

export type PublicProgram = Omit<Program, 'resultConfig'>;

/** Unique per (applicantId, cycleId, unitId): one application per applicant per unit. */
export interface Application {
  id: string;
  applicantId: string;
  cycleId: string;
  programId: string;
  unitId?: string;
  zone?: string;
  applicationNo: string;
  status: ApplicationStatus;
  eligibilityStatus?: 'ELIGIBLE' | 'INELIGIBLE';
  formSnapshot?: ApplicationFormData;
  documentsAutoAttached?: boolean;
  rejectionReason?: string;
  exceptionReasons?: string[];
  submittedAt?: string;
  createdAt?: string;
  updatedAt: string;
  /** DEV-ONLY: Flag identifying generated demo records for cleanup. */
  isDemo?: boolean;
}

export interface Document {
  id: string;
  applicationId: string;
  applicantId: string;
  docType: DocumentType;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  fileHash?: string;
  previewDataUrl?: string;
  width?: number;
  height?: number;
  humanPresencePassed?: boolean;
  reusedFromProfile?: boolean;
  verificationStatus: DocumentVerificationStatus;
  verificationNote: string;
  rejectionReason?: string;
  uploadedAt: string;
  /** DEV-ONLY: Flag identifying generated demo records for cleanup. */
  isDemo?: boolean;
}

export interface PaymentAttempt {
  id: string;
  method: string;
  transactionId: string;
  status: PaymentStatus;
  amount: number;
  attemptedAt: string;
  failureReason?: string;
  markedByAdminId?: string;
  note?: string;
}

export interface Payment {
  id: string;
  applicationId: string;
  applicantId: string;
  invoiceNo?: string;
  amount: number;
  method: string;
  transactionId: string;
  status: PaymentStatus;
  paidAt: string;
  failureReason?: string;
  attempts?: PaymentAttempt[];
  createdAt?: string;
  updatedAt?: string;
  /** DEV-ONLY: Flag identifying generated demo records for cleanup. */
  isDemo?: boolean;
}

export interface PaymentReceipt {
  paymentId: string;
  invoiceNo: string;
  transactionId: string;
  applicationNo: string;
  applicantName: string;
  applicantEmail: string;
  unitCode: string;
  programName: string;
  amount: number;
  currency: 'BDT';
  method: string;
  paidAt: string;
  status: 'PAID';
  simulatedNote: string;
}

export interface AdmitCard {
  id: string;
  applicantId: string;
  cycleId: string;
  applicationId: string;
  rollNumber: string;
  issuedAt: string;
  examDate: string;
  examTime: string;
  /** DEV-ONLY: Flag identifying generated demo records for cleanup. */
  isDemo?: boolean;
}

export interface ExamCenter {
  id: string;
  code: string;
  name: string;
  address: string;
  isActive: boolean;
}

export interface ExamRoom {
  id: string;
  centerId: string;
  buildingName: string;
  roomNumber: string;
  floor: string;
  capacity: number;
  isActive: boolean;
}

export type SeatPlanStatus = 'draft' | 'published';

export interface SeatPlan {
  id: string;
  cycleId: string;
  programId: string;
  examRoomId: string;
  examDate: string;
  examTime: string;
  applicantId: string;
  applicationId: string;
  rollNumber: string;
  seatNumber: number;
  status?: SeatPlanStatus;
  publishedAt?: string;
  isPublished: boolean;
  /** DEV-ONLY: Flag identifying generated demo records for cleanup. */
  isDemo?: boolean;
}

export interface ExamMarks {
  id: string;
  applicationId: string;
  applicantId: string;
  programId: string;
  rollNumber: string;
  sectionScores: Record<string, number>;
  totalMarks: number;
  isAbsent?: boolean;
  enteredByAdminId: string;
  updatedAt: string;
  /** DEV-ONLY: Flag identifying generated demo records for cleanup. */
  isDemo?: boolean;
}

export interface Result {
  id: string;
  applicantId: string;
  applicationId: string;
  programId: string;
  examMarksId: string;
  totalMarks: number;
  percentage: number;
  grade?: string;
  gpa?: number;
  passStatus: 'PASS' | 'FAIL' | 'ABSENT';
  meritPosition: number | null;
  tieStatus: 'NONE' | 'MANUAL_REVIEW_REQUIRED' | 'RESOLVED_BY_ADMIN';
  tieGroupId?: string | null;
  isPublished: boolean;
  publishedAt?: string;
  /** DEV-ONLY: Flag identifying generated demo records for cleanup. */
  isDemo?: boolean;
}

export interface ResolvedTieGroupDecision {
  orderedApplicationIds: string[];
  reason: string;
  resolvedByAdminId: string;
  resolvedAt: string;
}

export interface MeritList {
  id: string;
  cycleId: string;
  programId: string;
  generatedAt: string;
  isPublished: boolean;
  entriesCount: number;
  configSignature?: string;
  marksUpdatedAt?: string;
  isUpdatedAfterPublish?: boolean;
  resolvedTieGroups?: Record<string, ResolvedTieGroupDecision>;
  /** DEV-ONLY: Flag identifying generated demo records for cleanup. */
  isDemo?: boolean;
}

export interface Notification {
  id: string;
  userId: string;
  applicantId?: string;
  applicationId?: string;
  type?: 'seat_plan_published' | string;
  link?: string;
  title: string;
  message: string;
  isRead: boolean;
  createdAt: string;
}

export interface Notice {
  id: string;
  cycleId: string;
  title: string;
  publishedDate: string;
  pdfLabel: string;
  summary?: string;
  category?: string;
  attachmentFileName?: string;
  attachmentSizeBytes?: number;
  isActive?: boolean;
}

export interface AuditLog {
  id: string;
  actorUserId: string;
  entityType:
    | 'RESULT'
    | 'RESULT_CONFIG'
    | 'DOCUMENT'
    | 'PAYMENT'
    | 'USER'
    | 'ADMIT_CARD'
    | 'SEAT_PLAN'
    | 'EXAM_CENTER'
    | 'PROGRAM'
    | 'CYCLE'
    | 'NOTICE'
    | 'BOARD_RECORD'
    | 'ACADEMIC_IMPORT';
  entityId: string;
  action: string;
  reason: string;
  beforeSnapshot: string;
  afterSnapshot: string;
  createdAt: string;
}

export const SUPPORTED_ACADEMIC_BOARDS = [
  'Dhaka',
  'Cumilla',
  'Chattogram',
  'Rajshahi',
  'Jashore',
  'Barishal',
  'Sylhet',
  'Dinajpur',
  'Mymensingh',
] as const;

export type SupportedAcademicBoard = (typeof SUPPORTED_ACADEMIC_BOARDS)[number];

export interface AcademicExamSnapshot {
  board_name: string;
  roll: string;
  gpa: number;
}

export interface AcademicDatasetInput {
  student_id: string;
  ssc: AcademicExamSnapshot;
  hsc: AcademicExamSnapshot;
  hsc_group?: AcademicGroup;
}

export interface StoredAcademicDatasetRecord extends AcademicDatasetInput {
  importedAt: string;
  importId: string;
}

export interface AcademicImportErrorDetail {
  recordNumber: number;
  student_id?: string;
  status: 'INVALID' | 'DUPLICATE';
  reasons: string[];
}

export interface AcademicImportHistoryEntry {
  importId: string;
  importedAt: string;
  adminId: string;
  adminEmail?: string;
  filename: string;
  fileSizeBytes: number;
  totalRecords: number;
  validRecords: number;
  importedCount: number;
  duplicateCount: number;
  invalidCount: number;
  sampleErrors?: AcademicImportErrorDetail[];
}

export interface AcademicValidationRowPreview {
  recordNumber: number;
  student_id: string;
  ssc: {
    board_name: string;
    roll: string;
    gpa: number | string | null;
  };
  hsc: {
    board_name: string;
    roll: string;
    gpa: number | string | null;
  };
  hsc_group?: AcademicGroup;
  status: 'VALID' | 'INVALID' | 'DUPLICATE';
  reasons: string[];
}

export interface AcademicValidationPreviewResponse {
  previewToken: string;
  filename: string;
  fileSizeBytes: number;
  recordLimit: number;
  totalRecords: number;
  validCount: number;
  invalidCount: number;
  duplicateCount: number;
  canImport: boolean;
  previewRows: AcademicValidationRowPreview[];
  errors: AcademicImportErrorDetail[];
}

export interface AcademicConfirmImportResponse {
  importEntry: AcademicImportHistoryEntry;
  totalStoredRecords: number;
}

export interface AcademicStatsSummary {
  totalRecords: number;
  totalImports: number;
  lastImportAt: string | null;
  lastImportFilename: string | null;
  averageSscGpa: number;
  averageHscGpa: number;
  boardBreakdown: Array<{
    board_name: string;
    sscCount: number;
    hscCount: number;
  }>;
  recordLimit: number;
  maxFileSizeBytes: number;
}

export interface ApplicantVerificationRecord {
  id: string;
  applicantId: string;
  student_id: string;
  ssc: AcademicExamSnapshot;
  hsc: AcademicExamSnapshot;
  hscGroup?: AcademicGroup;
  verifiedAt: string;
}

export interface AcademicVerifyInput {
  sscBoard: string;
  sscRoll: string;
  sscGpa: number;
  hscBoard: string;
  hscRoll: string;
  hscGpa: number;
  hscGroup?: AcademicGroup;
}

export interface AcademicVerifyResponse {
  verified: boolean;
  message: string;
  verification: ApplicantVerificationRecord | null;
}

