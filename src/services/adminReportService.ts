import {
  AAMS_STORAGE_KEYS,
  getCollection,
  initializeSeedData,
  simulatedDelay,
} from '../data/store';
import type {
  AcademicRecord,
  AdmitCard,
  Applicant,
  Application,
  ApplicationStatus,
  ExamCenter,
  ExamRoom,
  Payment,
  PaymentStatus,
  Program,
  Result,
  SeatPlan,
  User,
} from '../data/types';
import { assertAdminAccess } from './ownership';

export interface ReportFilter {
  programId?: string;
  status?: string;
  date?: string;
}

export interface UnitWiseApplicantReportRow {
  applicationId: string;
  applicationNo: string;
  unitCode: string;
  programName: string;
  applicantName: string;
  email: string;
  phone: string;
  sscGpa: number;
  hscGpa: number;
  status: ApplicationStatus;
  submittedAt: string;
}

export interface PaymentReconciliationRow {
  paymentId: string;
  applicationNo: string;
  invoiceNo: string;
  transactionId: string;
  unitCode: string;
  applicantName: string;
  method: string;
  amount: number;
  status: PaymentStatus;
  paidAt: string;
}

export interface PaymentReconciliationReport {
  rows: PaymentReconciliationRow[];
  paidCount: number;
  paidTotalAmount: number;
  pendingTotalAmount: number;
  failedTotalAmount: number;
}

export interface SeatRosterReportRow {
  seatPlanId: string;
  unitCode: string;
  rollNumber: string;
  applicantName: string;
  applicationNo: string;
  centerName: string;
  buildingName: string;
  roomNumber: string;
  seatNumber: number;
  examDate: string;
  examTime: string;
  isPublished: boolean;
}

export interface MeritListReportRow {
  resultId: string;
  unitCode: string;
  programName: string;
  meritPosition: number | null;
  rollNumber: string;
  applicantName: string;
  applicationNo: string;
  totalMarks: number;
  grade: string;
  gpa: string;
  tieStatus: string;
  isPublished: boolean;
}

export interface ApplicationsSummaryReportRow {
  programId: string;
  unitCode: string;
  programName: string;
  totalSeats: number;
  totalApplications: number;
  confirmedOrLater: number;
  admitCardsIssued: number;
  seatsAllocated: number;
  resultsPublished: number;
  totalCollectedBdt: number;
}

function escapeCsvCell(value: string | number): string {
  const str = String(value ?? '');
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function buildReportCsv(
  headers: string[],
  rows: Array<Array<string | number>>
): string {
  const lines = [headers.map(escapeCsvCell).join(',')];
  for (const row of rows) {
    lines.push(row.map(escapeCsvCell).join(','));
  }
  return lines.join('\n');
}

const CONFIRMED_OR_LATER = new Set<ApplicationStatus>([
  'CONFIRMED',
  'ADMIT_CARD_ISSUED',
  'SEAT_ASSIGNED',
  'RESULT_PUBLISHED',
]);

export const adminReportService = {
  async getUnitWiseApplicantsReport(
    filters: ReportFilter = {}
  ): Promise<UnitWiseApplicantReportRow[]> {
    initializeSeedData();
    await simulatedDelay(70);
    assertAdminAccess();

    const applications = getCollection<Application>(AAMS_STORAGE_KEYS.APPLICATIONS);
    const programs = getCollection<Program>(AAMS_STORAGE_KEYS.PROGRAMS);
    const applicants = getCollection<Applicant>(AAMS_STORAGE_KEYS.APPLICANTS);
    const users = getCollection<User>(AAMS_STORAGE_KEYS.USERS);
    const records = getCollection<AcademicRecord>(AAMS_STORAGE_KEYS.ACADEMIC_RECORDS);

    const programById = new Map(programs.map((p) => [p.id, p]));
    const applicantById = new Map(applicants.map((a) => [a.id, a]));
    const userById = new Map(users.map((u) => [u.id, u]));
    const recordByApplicantId = new Map(records.map((r) => [r.applicantId, r]));

    const programFilter = filters.programId && filters.programId !== 'ALL' ? filters.programId : null;
    const statusFilter = filters.status && filters.status !== 'ALL' ? filters.status : null;
    const dateFilter = (filters.date ?? '').trim();

    const rows: UnitWiseApplicantReportRow[] = [];
    for (const app of applications) {
      if (programFilter && app.programId !== programFilter) continue;
      if (statusFilter && app.status !== statusFilter) continue;
      const submittedDate = (app.submittedAt || app.updatedAt || '').slice(0, 10);
      if (dateFilter && submittedDate !== dateFilter) continue;

      const prog = programById.get(app.programId);
      const applicant = applicantById.get(app.applicantId);
      const user = applicant ? userById.get(applicant.userId) : undefined;
      const acad = recordByApplicantId.get(app.applicantId);

      rows.push({
        applicationId: app.id,
        applicationNo: app.applicationNo,
        unitCode: prog?.unitCode ?? '—',
        programName: prog?.name ?? 'Program',
        applicantName: user?.fullName ?? 'Applicant',
        email: user?.email ?? '—',
        phone: user?.phone ?? '—',
        sscGpa: acad?.sscGpa ?? 0,
        hscGpa: acad?.hscGpa ?? 0,
        status: app.status,
        submittedAt: submittedDate || '—',
      });
    }

    return rows.sort((a, b) => a.applicationNo.localeCompare(b.applicationNo));
  },

  async getPaymentReconciliationReport(
    filters: ReportFilter = {}
  ): Promise<PaymentReconciliationReport> {
    initializeSeedData();
    await simulatedDelay(70);
    assertAdminAccess();

    const payments = getCollection<Payment>(AAMS_STORAGE_KEYS.PAYMENTS);
    const applications = getCollection<Application>(AAMS_STORAGE_KEYS.APPLICATIONS);
    const programs = getCollection<Program>(AAMS_STORAGE_KEYS.PROGRAMS);
    const applicants = getCollection<Applicant>(AAMS_STORAGE_KEYS.APPLICANTS);
    const users = getCollection<User>(AAMS_STORAGE_KEYS.USERS);

    const appById = new Map(applications.map((a) => [a.id, a]));
    const programById = new Map(programs.map((p) => [p.id, p]));
    const applicantById = new Map(applicants.map((a) => [a.id, a]));
    const userById = new Map(users.map((u) => [u.id, u]));

    const programFilter = filters.programId && filters.programId !== 'ALL' ? filters.programId : null;
    const statusFilter = filters.status && filters.status !== 'ALL' ? filters.status : null;
    const dateFilter = (filters.date ?? '').trim();

    const rows: PaymentReconciliationRow[] = [];
    let paidCount = 0;
    let paidTotalAmount = 0;
    let pendingTotalAmount = 0;
    let failedTotalAmount = 0;

    for (const pay of payments) {
      const app = appById.get(pay.applicationId);
      if (programFilter && app?.programId !== programFilter) continue;
      if (statusFilter && pay.status !== statusFilter) continue;
      const payDate = (pay.paidAt || pay.updatedAt || pay.createdAt || '').slice(0, 10);
      if (dateFilter && payDate !== dateFilter) continue;

      const prog = app ? programById.get(app.programId) : undefined;
      const applicant = applicantById.get(pay.applicantId);
      const user = applicant ? userById.get(applicant.userId) : undefined;

      if (pay.status === 'PAID') {
        paidCount += 1;
        paidTotalAmount += pay.amount;
      } else if (pay.status === 'PENDING') {
        pendingTotalAmount += pay.amount;
      } else if (pay.status === 'FAILED') {
        failedTotalAmount += pay.amount;
      }

      rows.push({
        paymentId: pay.id,
        applicationNo: app?.applicationNo ?? '—',
        invoiceNo: pay.invoiceNo || pay.id,
        transactionId: pay.transactionId || '—',
        unitCode: prog?.unitCode ?? '—',
        applicantName: user?.fullName ?? 'Applicant',
        method: pay.method || '—',
        amount: pay.amount,
        status: pay.status,
        paidAt: payDate || '—',
      });
    }

    rows.sort((a, b) => b.paidAt.localeCompare(a.paidAt));
    return {
      rows,
      paidCount,
      paidTotalAmount,
      pendingTotalAmount,
      failedTotalAmount,
    };
  },

  async getSeatRosterReport(filters: ReportFilter = {}): Promise<SeatRosterReportRow[]> {
    initializeSeedData();
    await simulatedDelay(70);
    assertAdminAccess();

    const seatPlans = getCollection<SeatPlan>(AAMS_STORAGE_KEYS.SEAT_PLANS);
    const applications = getCollection<Application>(AAMS_STORAGE_KEYS.APPLICATIONS);
    const programs = getCollection<Program>(AAMS_STORAGE_KEYS.PROGRAMS);
    const applicants = getCollection<Applicant>(AAMS_STORAGE_KEYS.APPLICANTS);
    const users = getCollection<User>(AAMS_STORAGE_KEYS.USERS);
    const rooms = getCollection<ExamRoom>(AAMS_STORAGE_KEYS.EXAM_ROOMS);
    const centers = getCollection<ExamCenter>(AAMS_STORAGE_KEYS.EXAM_CENTERS);

    const appById = new Map(applications.map((a) => [a.id, a]));
    const programById = new Map(programs.map((p) => [p.id, p]));
    const applicantById = new Map(applicants.map((a) => [a.id, a]));
    const userById = new Map(users.map((u) => [u.id, u]));
    const roomById = new Map(rooms.map((r) => [r.id, r]));
    const centerById = new Map(centers.map((c) => [c.id, c]));

    const programFilter = filters.programId && filters.programId !== 'ALL' ? filters.programId : null;
    const statusFilter = filters.status && filters.status !== 'ALL' ? filters.status : null;
    const dateFilter = (filters.date ?? '').trim();

    const rows: SeatRosterReportRow[] = [];
    for (const seat of seatPlans) {
      if (programFilter && seat.programId !== programFilter) continue;
      if (statusFilter === 'PUBLISHED' && !seat.isPublished) continue;
      if (statusFilter === 'ALLOCATED' && seat.isPublished) continue;
      if (dateFilter && seat.examDate !== dateFilter) continue;

      const app = appById.get(seat.applicationId);
      const prog = programById.get(seat.programId);
      const applicant = applicantById.get(seat.applicantId);
      const user = applicant ? userById.get(applicant.userId) : undefined;
      const room = roomById.get(seat.examRoomId);
      const center = room ? centerById.get(room.centerId) : undefined;

      rows.push({
        seatPlanId: seat.id,
        unitCode: prog?.unitCode ?? '—',
        rollNumber: seat.rollNumber,
        applicantName: user?.fullName ?? 'Applicant',
        applicationNo: app?.applicationNo ?? '—',
        centerName: center?.name ?? 'Exam Center',
        buildingName: room?.buildingName ?? '—',
        roomNumber: room?.roomNumber ?? '—',
        seatNumber: seat.seatNumber,
        examDate: seat.examDate,
        examTime: seat.examTime,
        isPublished: seat.isPublished,
      });
    }

    return rows.sort((a, b) =>
      a.rollNumber.localeCompare(b.rollNumber, undefined, { numeric: true })
    );
  },

  async getMeritListReport(filters: ReportFilter = {}): Promise<MeritListReportRow[]> {
    initializeSeedData();
    await simulatedDelay(70);
    assertAdminAccess();

    const results = getCollection<Result>(AAMS_STORAGE_KEYS.RESULTS).filter(
      (r) => r.passStatus === 'PASS'
    );
    const applications = getCollection<Application>(AAMS_STORAGE_KEYS.APPLICATIONS);
    const programs = getCollection<Program>(AAMS_STORAGE_KEYS.PROGRAMS);
    const applicants = getCollection<Applicant>(AAMS_STORAGE_KEYS.APPLICANTS);
    const users = getCollection<User>(AAMS_STORAGE_KEYS.USERS);
    const admitCards = getCollection<AdmitCard>(AAMS_STORAGE_KEYS.ADMIT_CARDS);

    const appById = new Map(applications.map((a) => [a.id, a]));
    const programById = new Map(programs.map((p) => [p.id, p]));
    const applicantById = new Map(applicants.map((a) => [a.id, a]));
    const userById = new Map(users.map((u) => [u.id, u]));
    const cardByAppId = new Map(admitCards.map((c) => [c.applicationId, c]));

    const programFilter = filters.programId && filters.programId !== 'ALL' ? filters.programId : null;
    const statusFilter = filters.status && filters.status !== 'ALL' ? filters.status : null;
    const dateFilter = (filters.date ?? '').trim();

    const rows: MeritListReportRow[] = [];
    for (const res of results) {
      if (programFilter && res.programId !== programFilter) continue;
      if (statusFilter === 'PUBLISHED' && !res.isPublished) continue;
      if (statusFilter === 'UNPUBLISHED' && res.isPublished) continue;
      const pubDate = (res.publishedAt ?? '').slice(0, 10);
      if (dateFilter && pubDate !== dateFilter) continue;

      const app = appById.get(res.applicationId);
      const prog = programById.get(res.programId);
      const applicant = applicantById.get(res.applicantId);
      const user = applicant ? userById.get(applicant.userId) : undefined;
      const card = cardByAppId.get(res.applicationId);

      rows.push({
        resultId: res.id,
        unitCode: prog?.unitCode ?? '—',
        programName: prog?.name ?? 'Program',
        meritPosition: res.meritPosition,
        rollNumber: card?.rollNumber ?? '—',
        applicantName: user?.fullName ?? 'Applicant',
        applicationNo: app?.applicationNo ?? '—',
        totalMarks: res.totalMarks,
        grade: res.grade ?? '—',
        gpa: res.gpa !== undefined ? res.gpa.toFixed(2) : '—',
        tieStatus: res.tieStatus,
        isPublished: res.isPublished,
      });
    }

    return rows.sort((a, b) => {
      const unitCmp = a.unitCode.localeCompare(b.unitCode);
      if (unitCmp !== 0) return unitCmp;
      if (a.meritPosition !== null && b.meritPosition !== null) {
        return a.meritPosition - b.meritPosition;
      }
      if (a.meritPosition !== null) return -1;
      if (b.meritPosition !== null) return 1;
      return b.totalMarks - a.totalMarks;
    });
  },

  async getApplicationsSummaryReport(
    filters: ReportFilter = {}
  ): Promise<ApplicationsSummaryReportRow[]> {
    initializeSeedData();
    await simulatedDelay(70);
    assertAdminAccess();

    const programs = getCollection<Program>(AAMS_STORAGE_KEYS.PROGRAMS);
    const applications = getCollection<Application>(AAMS_STORAGE_KEYS.APPLICATIONS);
    const payments = getCollection<Payment>(AAMS_STORAGE_KEYS.PAYMENTS);
    const admitCards = getCollection<AdmitCard>(AAMS_STORAGE_KEYS.ADMIT_CARDS);
    const seatPlans = getCollection<SeatPlan>(AAMS_STORAGE_KEYS.SEAT_PLANS);
    const results = getCollection<Result>(AAMS_STORAGE_KEYS.RESULTS);

    const programFilter = filters.programId && filters.programId !== 'ALL' ? filters.programId : null;
    const filteredPrograms = programFilter
      ? programs.filter((p) => p.id === programFilter)
      : programs;

    const paidByAppId = new Map<string, number>();
    for (const pay of payments) {
      if (pay.status === 'PAID') {
        paidByAppId.set(pay.applicationId, pay.amount);
      }
    }
    const cardAppIds = new Set(admitCards.map((c) => c.applicationId));
    const seatAppIds = new Set(seatPlans.map((s) => s.applicationId));
    const publishedResAppIds = new Set(
      results.filter((r) => r.isPublished).map((r) => r.applicationId)
    );

    return filteredPrograms
      .map((prog) => {
        const progApps = applications.filter((a) => a.programId === prog.id);
        let confirmedOrLater = 0;
        let admitCardsIssued = 0;
        let seatsAllocated = 0;
        let resultsPublished = 0;
        let totalCollectedBdt = 0;

        for (const app of progApps) {
          if (CONFIRMED_OR_LATER.has(app.status)) confirmedOrLater += 1;
          if (cardAppIds.has(app.id)) admitCardsIssued += 1;
          if (seatAppIds.has(app.id)) seatsAllocated += 1;
          if (publishedResAppIds.has(app.id)) resultsPublished += 1;
          totalCollectedBdt += paidByAppId.get(app.id) ?? 0;
        }

        return {
          programId: prog.id,
          unitCode: prog.unitCode,
          programName: prog.name,
          totalSeats: prog.totalSeats,
          totalApplications: progApps.length,
          confirmedOrLater,
          admitCardsIssued,
          seatsAllocated,
          resultsPublished,
          totalCollectedBdt,
        };
      })
      .sort((a, b) => a.unitCode.localeCompare(b.unitCode));
  },
};
