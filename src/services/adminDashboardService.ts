import type {
  AdmitCard,
  Applicant,
  Application,
  ApplicationStatus,
  AuditLog,
  ExamMarks,
  MeritList,
  Payment,
  Program,
  Result,
  SeatPlan,
  User,
} from '../data/types';
import { isApiMode } from '../config/dataSource';
import { computeConfigSignature } from '../data/resultRules';
import {
  AAMS_STORAGE_KEYS,
  getCollection,
  initializeSeedData,
  simulatedDelay,
} from '../data/store';
import { apiRequest } from '../lib/apiClient';
import { getStatusLabel } from '../components/StatusBadge';

export const APPLICATION_STATUS_ORDER: ApplicationStatus[] = [
  'DRAFT',
  'SUBMITTED',
  'DOC_EXCEPTION',
  'DOCUMENTS_REJECTED',
  'DOCUMENTS_VERIFIED',
  'PAYMENT_PENDING',
  'PAYMENT_FAILED',
  'CONFIRMED',
  'ADMIT_CARD_ISSUED',
  'SEAT_ASSIGNED',
  'RESULT_PUBLISHED',
];

const CONFIRMED_OR_LATER_STATUSES = new Set<ApplicationStatus>([
  'CONFIRMED',
  'ADMIT_CARD_ISSUED',
  'SEAT_ASSIGNED',
  'RESULT_PUBLISHED',
]);

export interface AdminDashboardSummary {
  totalApplicants: number;
  totalApplications: number;
  applicationsByStatus: Record<ApplicationStatus, number>;
  verifiedPayments: number;
  totalCollected: number;
  pendingDocumentExceptions: number;
  seatsAssigned: number;
  seatCoverage: number;
  resultsPublished: number;
  confirmedApplications: number;
}

export interface RecentActivityItem {
  id: string;
  timestamp: string;
  actorLabel: string;
  text: string;
  source: 'APPLICATION' | 'PAYMENT' | 'AUDIT';
}

export interface PendingTaskItem {
  id: string;
  label: string;
  count?: number;
  to: string;
  actionLabel: string;
}

export interface ProgramOverviewRow {
  id: string;
  unitCode: string;
  name: string;
  totalSeats: number;
  applicationsCount: number;
  confirmedCount: number;
}

function createEmptyStatusMap(): Record<ApplicationStatus, number> {
  return APPLICATION_STATUS_ORDER.reduce(
    (acc, status) => {
      acc[status] = 0;
      return acc;
    },
    {} as Record<ApplicationStatus, number>
  );
}

export const adminDashboardService = {
  async getSummary(cycleId: string): Promise<AdminDashboardSummary> {
    initializeSeedData();
    await simulatedDelay();

    const applicants = getCollection<Applicant>(AAMS_STORAGE_KEYS.APPLICANTS);
    const applications = getCollection<Application>(AAMS_STORAGE_KEYS.APPLICATIONS);
    const payments = getCollection<Payment>(AAMS_STORAGE_KEYS.PAYMENTS);
    const seatPlans = getCollection<SeatPlan>(AAMS_STORAGE_KEYS.SEAT_PLANS);
    const results = getCollection<Result>(AAMS_STORAGE_KEYS.RESULTS);
    const programs = getCollection<Program>(AAMS_STORAGE_KEYS.PROGRAMS);

    const cycleApps = cycleId
      ? applications.filter((app) => app.cycleId === cycleId)
      : applications;
    const cycleAppIds = new Set(cycleApps.map((app) => app.id));
    const cycleProgramIds = new Set(
      (cycleId ? programs.filter((p) => p.cycleId === cycleId) : programs).map((p) => p.id)
    );

    const applicationsByStatus = createEmptyStatusMap();
    let confirmedApplications = 0;

    for (const app of cycleApps) {
      applicationsByStatus[app.status] = (applicationsByStatus[app.status] ?? 0) + 1;
      if (CONFIRMED_OR_LATER_STATUSES.has(app.status)) {
        confirmedApplications += 1;
      }
    }

    const paidPayments = payments.filter(
      (payment) => cycleAppIds.has(payment.applicationId) && payment.status === 'PAID'
    );
    let verifiedPayments = paidPayments.length;
    let totalCollected = paidPayments.reduce((sum, payment) => sum + payment.amount, 0);

    // B5 & B6: Document Exceptions and Payment totals use server API in api mode;
    // remaining metrics (applications, seat plans, results) stay local until later steps.
    let pendingDocumentExceptions = applicationsByStatus.DOC_EXCEPTION;
    if (isApiMode()) {
      const paymentQs = cycleId ? `cycleId=${encodeURIComponent(cycleId)}&limit=1` : 'limit=1';
      await Promise.all([
        apiRequest<{ total: number }>(
          '/api/admin/documents/exceptions?status=DOC_EXCEPTION&limit=1'
        )
          .then((res) => {
            pendingDocumentExceptions = res.total;
          })
          .catch(() => {}),
        apiRequest<{
          totals: { totalCollected: number; paidCount: number; pendingCount: number };
        }>(`/api/admin/payments?${paymentQs}`)
          .then((res) => {
            verifiedPayments = res.totals.paidCount;
            totalCollected = res.totals.totalCollected;
          })
          .catch(() => {}),
      ]);
    }

    const cycleSeatPlans = cycleId
      ? seatPlans.filter((seat) => seat.cycleId === cycleId)
      : seatPlans;
    let seatsAssigned = new Set(cycleSeatPlans.map((seat) => seat.applicationId)).size;
    let seatCoverage =
      confirmedApplications > 0
        ? Math.min(100, Math.round((seatsAssigned / confirmedApplications) * 100))
        : 0;

    // B7: Seat assignment & coverage totals use server API in api mode;
    // results stay local until later steps.
    if (isApiMode()) {
      const targetPrograms = cycleId
        ? programs.filter((p) => p.cycleId === cycleId)
        : programs;
      const statuses = await Promise.all(
        targetPrograms.map((p) =>
          apiRequest<{
            confirmedCount: number;
            seatsAllocatedCount: number;
          }>(`/api/admin/seat-plans/${encodeURIComponent(p.id)}/status`).catch(() => null)
        )
      );
      let serverConfirmed = 0;
      let serverSeats = 0;
      for (const st of statuses) {
        if (!st) continue;
        serverConfirmed += st.confirmedCount;
        serverSeats += st.seatsAllocatedCount;
      }
      seatsAssigned = serverSeats;
      if (serverConfirmed > 0) {
        confirmedApplications = serverConfirmed;
        seatCoverage = Math.min(100, Math.round((serverSeats / serverConfirmed) * 100));
      } else {
        seatCoverage = 0;
      }
    }

    const resultsPublished = results.filter(
      (res) =>
        res.isPublished &&
        (cycleProgramIds.has(res.programId) || cycleAppIds.has(res.applicationId))
    ).length;

    return {
      totalApplicants: applicants.length,
      totalApplications: cycleApps.length,
      applicationsByStatus,
      verifiedPayments,
      totalCollected,
      pendingDocumentExceptions,
      seatsAssigned,
      seatCoverage,
      resultsPublished,
      confirmedApplications,
    };
  },

  async getRecentActivity(limit = 8): Promise<RecentActivityItem[]> {
    initializeSeedData();
    await simulatedDelay();

    const users = getCollection<User>(AAMS_STORAGE_KEYS.USERS);
    const applicants = getCollection<Applicant>(AAMS_STORAGE_KEYS.APPLICANTS);
    const programs = getCollection<Program>(AAMS_STORAGE_KEYS.PROGRAMS);
    const applications = getCollection<Application>(AAMS_STORAGE_KEYS.APPLICATIONS);
    const payments = getCollection<Payment>(AAMS_STORAGE_KEYS.PAYMENTS);
    const auditLogs = getCollection<AuditLog>(AAMS_STORAGE_KEYS.AUDIT_LOGS);

    const userById = new Map(users.map((u) => [u.id, u]));
    const applicantById = new Map(applicants.map((a) => [a.id, a]));
    const programById = new Map(programs.map((p) => [p.id, p]));
    const appById = new Map(applications.map((a) => [a.id, a]));

    const resolveApplicantName = (applicantId: string): string => {
      const applicant = applicantById.get(applicantId);
      const user = applicant ? userById.get(applicant.userId) : undefined;
      return user?.fullName ?? 'Applicant';
    };

    const items: RecentActivityItem[] = [];

    for (const app of applications) {
      const unitCode = programById.get(app.programId)?.unitCode ?? 'Program';
      const timestamp = app.updatedAt || app.submittedAt || '';
      if (!timestamp) continue;
      items.push({
        id: `app_${app.id}_${timestamp}`,
        timestamp,
        actorLabel: resolveApplicantName(app.applicantId),
        text: `Application ${app.applicationNo} (${unitCode}) · ${getStatusLabel(app.status)}`,
        source: 'APPLICATION',
      });
    }

    for (const payment of payments) {
      const timestamp = payment.paidAt || payment.updatedAt || payment.createdAt || '';
      if (!timestamp) continue;
      const app = appById.get(payment.applicationId);
      const appNo = app?.applicationNo ? ` for ${app.applicationNo}` : '';
      const ref = payment.transactionId || payment.invoiceNo || payment.id;
      items.push({
        id: `pay_${payment.id}_${timestamp}`,
        timestamp,
        actorLabel: resolveApplicantName(payment.applicantId),
        text: `Payment ${ref}${appNo} · BDT ${payment.amount.toLocaleString()} (${getStatusLabel(payment.status)})`,
        source: 'PAYMENT',
      });
    }

    for (const log of auditLogs) {
      if (!log.createdAt) continue;
      const actor = userById.get(log.actorUserId);
      items.push({
        id: `audit_${log.id}`,
        timestamp: log.createdAt,
        actorLabel: actor?.fullName ?? 'Admin',
        text: log.reason ? `${log.action} · ${log.reason}` : log.action,
        source: 'AUDIT',
      });
    }

    items.sort((a, b) => {
      const ta = new Date(a.timestamp).getTime();
      const tb = new Date(b.timestamp).getTime();
      return (Number.isNaN(tb) ? 0 : tb) - (Number.isNaN(ta) ? 0 : ta);
    });

    return items.slice(0, limit);
  },

  async getPendingTasks(cycleId: string): Promise<PendingTaskItem[]> {
    initializeSeedData();
    await simulatedDelay();

    const applications = getCollection<Application>(AAMS_STORAGE_KEYS.APPLICATIONS);
    const payments = getCollection<Payment>(AAMS_STORAGE_KEYS.PAYMENTS);
    const seatPlans = getCollection<SeatPlan>(AAMS_STORAGE_KEYS.SEAT_PLANS);
    const admitCards = getCollection<AdmitCard>(AAMS_STORAGE_KEYS.ADMIT_CARDS);
    const examMarks = getCollection<ExamMarks>(AAMS_STORAGE_KEYS.EXAM_MARKS);
    const results = getCollection<Result>(AAMS_STORAGE_KEYS.RESULTS);
    const meritLists = getCollection<MeritList>(AAMS_STORAGE_KEYS.MERIT_LISTS);
    const programs = getCollection<Program>(AAMS_STORAGE_KEYS.PROGRAMS);

    const cyclePrograms = cycleId
      ? programs.filter((p) => p.cycleId === cycleId)
      : programs;
    const cycleApps = cycleId
      ? applications.filter((app) => app.cycleId === cycleId)
      : applications;
    const cycleAppIds = new Set(cycleApps.map((app) => app.id));
    const cycleProgramIds = new Set(cyclePrograms.map((p) => p.id));

    const tasks: PendingTaskItem[] = [];

    // B5 & B6: Document Exceptions and Pending Payments task counts use server API in api mode;
    // other task counts stay local until later steps.
    let docExceptionsCount = cycleApps.filter((app) => app.status === 'DOC_EXCEPTION').length;
    let pendingPaymentsCount = payments.filter(
      (payment) => cycleAppIds.has(payment.applicationId) && payment.status === 'PENDING'
    ).length;

    if (isApiMode()) {
      const paymentQs = cycleId ? `cycleId=${encodeURIComponent(cycleId)}&limit=1` : 'limit=1';
      await Promise.all([
        apiRequest<{ total: number }>(
          '/api/admin/documents/exceptions?status=DOC_EXCEPTION&limit=1'
        )
          .then((res) => {
            docExceptionsCount = res.total;
          })
          .catch(() => {}),
        apiRequest<{ totals: { pendingCount: number } }>(`/api/admin/payments?${paymentQs}`)
          .then((res) => {
            pendingPaymentsCount = res.totals.pendingCount;
          })
          .catch(() => {}),
      ]);
    }

    if (docExceptionsCount > 0) {
      tasks.push({
        id: 'task_doc_exceptions',
        label: `${docExceptionsCount} document ${
          docExceptionsCount === 1 ? 'exception' : 'exceptions'
        } to review`,
        count: docExceptionsCount,
        to: '/admin/document-exceptions',
        actionLabel: 'Review',
      });
    }

    if (pendingPaymentsCount > 0) {
      tasks.push({
        id: 'task_pending_payments',
        label: `${pendingPaymentsCount} ${
          pendingPaymentsCount === 1 ? 'payment' : 'payments'
        } to verify`,
        count: pendingPaymentsCount,
        to: '/admin/applications-payments',
        actionLabel: 'Verify',
      });
    }

    const cycleAdmitCards = cycleId
      ? admitCards.filter((card) => card.cycleId === cycleId)
      : admitCards;
    const cardByAppId = new Set(cycleAdmitCards.map((card) => card.applicationId));
    let confirmedWithoutCardCount = cycleApps.filter(
      (app) => app.status === 'CONFIRMED' && !cardByAppId.has(app.id)
    ).length;

    const cycleSeatPlans = cycleId
      ? seatPlans.filter((seat) => seat.cycleId === cycleId)
      : seatPlans;
    const seatedAppIds = new Set(cycleSeatPlans.map((seat) => seat.applicationId));
    let cardsWithoutSeatsCount = cycleAdmitCards.filter(
      (card) => !seatedAppIds.has(card.applicationId)
    ).length;
    let unpublishedSeatsCount = cycleSeatPlans.filter((seat) => !seat.isPublished).length;

    if (isApiMode()) {
      const statuses = await Promise.all(
        cyclePrograms.map((p) =>
          apiRequest<{
            confirmedCount: number;
            admitCardsIssuedCount: number;
            seatsAllocatedCount: number;
            cardsWithoutSeatsCount: number;
            isPublished: boolean;
          }>(`/api/admin/seat-plans/${encodeURIComponent(p.id)}/status`).catch(() => null)
        )
      );
      let serverConfirmedNoCard = 0;
      let serverCardsNoSeat = 0;
      let serverUnpublishedSeats = 0;
      for (const st of statuses) {
        if (!st) continue;
        serverConfirmedNoCard += Math.max(0, st.confirmedCount - st.admitCardsIssuedCount);
        serverCardsNoSeat += st.cardsWithoutSeatsCount;
        if (st.seatsAllocatedCount > 0 && !st.isPublished) {
          serverUnpublishedSeats += st.seatsAllocatedCount;
        }
      }
      confirmedWithoutCardCount = serverConfirmedNoCard;
      cardsWithoutSeatsCount = serverCardsNoSeat;
      unpublishedSeatsCount = serverUnpublishedSeats;
    }

    if (confirmedWithoutCardCount > 0) {
      tasks.push({
        id: 'task_admit_cards',
        label: 'Admit cards not generated',
        count: confirmedWithoutCardCount,
        to: '/admin/seat-plan',
        actionLabel: 'Generate',
      });
    }

    if (cardsWithoutSeatsCount > 0) {
      tasks.push({
        id: 'task_seat_plan',
        label: 'Seat plan not generated',
        count: cardsWithoutSeatsCount,
        to: '/admin/seat-plan',
        actionLabel: 'Allocate',
      });
    }

    if (unpublishedSeatsCount > 0) {
      tasks.push({
        id: 'task_seat_publish',
        label: 'Seat plan not published',
        count: unpublishedSeatsCount,
        to: '/admin/seat-plan',
        actionLabel: 'Publish',
      });
    }

    const eligibleMarksApps = cycleApps.filter(
      (app) => app.status === 'SEAT_ASSIGNED' || app.status === 'RESULT_PUBLISHED'
    );
    const marksAppIds = new Set(examMarks.map((mark) => mark.applicationId));
    const missingMarksCount = eligibleMarksApps.filter(
      (app) => !marksAppIds.has(app.id)
    ).length;

    if (missingMarksCount > 0) {
      tasks.push({
        id: 'task_marks_entry',
        label: 'Marks not entered',
        count: missingMarksCount,
        to: '/admin/marks-entry',
        actionLabel: 'Enter Marks',
      });
    }

    const cycleResults = results.filter(
      (res) => cycleProgramIds.has(res.programId) || cycleAppIds.has(res.applicationId)
    );
    const resultAppIds = new Set(cycleResults.map((r) => r.applicationId));
    const enteredWithoutResultCount = eligibleMarksApps.filter(
      (app) => marksAppIds.has(app.id) && !resultAppIds.has(app.id)
    ).length;

    const outdatedProgramsCount = cyclePrograms.filter((prog) => {
      const ml = meritLists.find((m) => m.programId === prog.id);
      if (!ml || ml.isPublished) return false;
      const sigChanged =
        Boolean(ml.configSignature) &&
        ml.configSignature !== computeConfigSignature(prog.resultConfig);
      const marksChanged =
        Boolean(ml.marksUpdatedAt && ml.generatedAt) &&
        ml.marksUpdatedAt! >= ml.generatedAt;
      return sigChanged || marksChanged;
    }).length;

    const needsCalcCount = enteredWithoutResultCount + outdatedProgramsCount;
    if (needsCalcCount > 0) {
      tasks.push({
        id: 'task_results_calculate',
        label: 'Results not calculated',
        count: needsCalcCount,
        to: '/admin/results',
        actionLabel: 'Calculate',
      });
    }

    const unresolvedTieCount = new Set(
      cycleResults
        .filter((r) => r.tieStatus === 'MANUAL_REVIEW_REQUIRED' && r.tieGroupId)
        .map((r) => r.tieGroupId!)
    ).size;

    if (unresolvedTieCount > 0) {
      tasks.push({
        id: 'task_unresolved_ties',
        label: 'Unresolved ties',
        count: unresolvedTieCount,
        to: '/admin/results',
        actionLabel: 'Resolve Ties',
      });
    }

    const unpublishedResultsCount = cycleResults.filter((res) => !res.isPublished).length;
    if (unpublishedResultsCount > 0) {
      tasks.push({
        id: 'task_results_publish',
        label: 'Results not published',
        count: unpublishedResultsCount,
        to: '/admin/results',
        actionLabel: 'Publish',
      });
    }

    return tasks;
  },

  async getProgramOverview(cycleId: string): Promise<ProgramOverviewRow[]> {
    initializeSeedData();
    await simulatedDelay();

    const programs = getCollection<Program>(AAMS_STORAGE_KEYS.PROGRAMS);
    const applications = getCollection<Application>(AAMS_STORAGE_KEYS.APPLICATIONS);

    const cyclePrograms = cycleId
      ? programs.filter((program) => program.cycleId === cycleId)
      : programs;
    const cycleApps = cycleId
      ? applications.filter((app) => app.cycleId === cycleId)
      : applications;

    return cyclePrograms
      .map((program) => {
        const programApps = cycleApps.filter((app) => app.programId === program.id);
        const confirmedCount = programApps.filter((app) =>
          CONFIRMED_OR_LATER_STATUSES.has(app.status)
        ).length;

        return {
          id: program.id,
          unitCode: program.unitCode,
          name: program.name,
          totalSeats: program.totalSeats,
          applicationsCount: programApps.length,
          confirmedCount,
        };
      })
      .sort((a, b) => a.unitCode.localeCompare(b.unitCode));
  },
};
