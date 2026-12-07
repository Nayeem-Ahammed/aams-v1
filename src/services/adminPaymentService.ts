import {
  formatCurrencyBDT,
  generateManualTransactionId,
  MANUAL_PAYMENT_METHOD,
  MIN_ADMIN_PAYMENT_REASON_LENGTH,
  PAYMENT_LOCKED_STATUSES,
} from '../data/paymentRules';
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
import { isApiMode } from '../config/dataSource';
import { apiRequest } from '../lib/apiClient';
import type {
  AcademicRecord,
  Applicant,
  Application,
  ApplicationStatus,
  AuditLog,
  Notification,
  Payment,
  PaymentAttempt,
  PaymentStatus,
  Program,
  PublicProgram,
  PublicUser,
  User,
} from '../data/types';
import { assertAdminAccess } from './ownership';

export interface AdminApplicationFilters {
  search?: string;
  status?: ApplicationStatus | 'ALL';
  unitCode?: string | 'ALL';
}

export interface AdminApplicationListItem {
  applicationId: string;
  applicationNo: string;
  applicantId: string;
  applicantName: string;
  applicantEmail: string;
  unitCode: string;
  programName: string;
  status: ApplicationStatus;
  submittedAt?: string;
  updatedAt: string;
}

export interface AdminApplicationDetail {
  application: Application;
  applicant: Applicant;
  user: User | PublicUser;
  program: Program | PublicProgram | null;
  academicRecord: AcademicRecord | null;
  latestPayment: Payment | null;
}

export interface AdminPaymentFilters {
  search?: string;
  status?: PaymentStatus | 'ALL';
  unitCode?: string | 'ALL';
  dateFrom?: string;
  dateTo?: string;
}

export interface AdminPaymentListItem {
  paymentId: string;
  invoiceNo: string;
  transactionId: string;
  applicationId: string;
  applicationNo: string;
  applicantId: string;
  applicantName: string;
  applicantEmail: string;
  unitCode: string;
  programName: string;
  amount: number;
  method: string;
  status: PaymentStatus;
  paidAt: string;
  createdAt: string;
  updatedAt: string;
  effectiveDate: string;
}

export interface AdminPaymentAuditEntry extends AuditLog {
  actorName: string;
}

export interface AdminPaymentDetail {
  payment: Payment;
  attempts: PaymentAttempt[];
  applicant: Applicant;
  user: User | PublicUser;
  application: Application;
  program: Program | PublicProgram | null;
  auditLogs: AdminPaymentAuditEntry[];
}

export interface AdminPaymentSummaryTotals {
  totalCollected: number;
  paidCount: number;
  pendingCount: number;
  failedCount: number;
}

function commitAdminPaymentAtomically(
  writes: Array<{ key: string; value: unknown[] }>
): void {
  const snapshots = writes.map(({ key }) => ({
    key,
    prevRaw: getStorageItem(key),
  }));

  try {
    writes.forEach(({ key, value }) => {
      setCollection(key, value);
    });
  } catch (err) {
    snapshots.forEach(({ key, prevRaw }) => {
      if (prevRaw !== null) setStorageItem(key, prevRaw);
      else removeStorageItem(key);
    });
    throw err;
  }
}

function getEffectivePaymentDate(payment: Payment): string {
  return payment.paidAt || payment.updatedAt || payment.createdAt || '';
}

function escapeCsvCell(value: string | number): string {
  const str = String(value ?? '');
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function buildPaymentsCsv(rows: AdminPaymentListItem[]): string {
  const headers = [
    'Invoice No',
    'Transaction ID',
    'Application No',
    'Applicant Name',
    'Email',
    'Unit',
    'Amount (BDT)',
    'Method',
    'Status',
    'Date',
  ];
  const lines = [headers.map(escapeCsvCell).join(',')];

  for (const row of rows) {
    lines.push(
      [
        row.invoiceNo,
        row.transactionId || '—',
        row.applicationNo,
        row.applicantName,
        row.applicantEmail,
        row.unitCode,
        row.amount,
        row.method || '—',
        row.status,
        row.effectiveDate,
      ]
        .map(escapeCsvCell)
        .join(',')
    );
  }
  return lines.join('\n');
}

export function buildAdminPaymentsQueryString(
  filters: AdminPaymentFilters & { cycleId?: string; page?: number; limit?: number } = {}
): string {
  const params = new URLSearchParams();
  if (filters.status && filters.status !== 'ALL') params.set('status', filters.status);
  if (filters.unitCode && filters.unitCode !== 'ALL') params.set('unitId', filters.unitCode);
  if (filters.dateFrom) params.set('from', filters.dateFrom);
  if (filters.dateTo) params.set('to', filters.dateTo);
  if (filters.search?.trim()) params.set('search', filters.search.trim());
  if (filters.cycleId) params.set('cycleId', filters.cycleId);
  if (filters.page !== undefined) params.set('page', String(filters.page));
  if (filters.limit !== undefined) params.set('limit', String(filters.limit));
  return params.toString();
}

export function getExportPaymentsCsvUrl(filters: AdminPaymentFilters = {}): string {
  const qs = buildAdminPaymentsQueryString(filters);
  return `/api/admin/payments/export.csv${qs ? `?${qs}` : ''}`;
}

export const adminPaymentService = {
  async listApplications(
    filters: AdminApplicationFilters = {}
  ): Promise<AdminApplicationListItem[]> {
    if (isApiMode()) {
      const params = new URLSearchParams();
      if (filters.search?.trim()) params.set('search', filters.search.trim());
      if (filters.status && filters.status !== 'ALL') params.set('status', filters.status);
      if (filters.unitCode && filters.unitCode !== 'ALL') params.set('unitId', filters.unitCode);
      const qs = params.toString();
      const res = await apiRequest<{ applications: AdminApplicationListItem[] }>(
        `/api/admin/applications${qs ? `?${qs}` : ''}`
      );
      return res.applications;
    }

    initializeSeedData();
    await simulatedDelay(90);
    assertAdminAccess();

    const search = (filters.search ?? '').trim().toLowerCase();
    const statusFilter = filters.status ?? 'ALL';
    const unitFilter = filters.unitCode ?? 'ALL';

    const applications = getCollection<Application>(AAMS_STORAGE_KEYS.APPLICATIONS);
    const applicants = getCollection<Applicant>(AAMS_STORAGE_KEYS.APPLICANTS);
    const users = getCollection<User>(AAMS_STORAGE_KEYS.USERS);
    const programs = getCollection<Program>(AAMS_STORAGE_KEYS.PROGRAMS);

    const applicantById = new Map(applicants.map((a) => [a.id, a]));
    const userById = new Map(users.map((u) => [u.id, u]));
    const programById = new Map(programs.map((p) => [p.id, p]));

    const rows: AdminApplicationListItem[] = applications.map((app) => {
      const applicant = applicantById.get(app.applicantId);
      const user = applicant ? userById.get(applicant.userId) : undefined;
      const program = programById.get(app.programId);

      return {
        applicationId: app.id,
        applicationNo: app.applicationNo,
        applicantId: app.applicantId,
        applicantName: user?.fullName ?? 'Unknown Applicant',
        applicantEmail: user?.email ?? '—',
        unitCode: program?.unitCode ?? '—',
        programName: program?.name ?? 'Program',
        status: app.status,
        submittedAt: app.submittedAt,
        updatedAt: app.updatedAt,
      };
    });

    return rows
      .filter((row) => {
        if (statusFilter !== 'ALL' && row.status !== statusFilter) return false;
        if (unitFilter !== 'ALL' && row.unitCode !== unitFilter) return false;
        if (search) {
          const hit =
            row.applicationNo.toLowerCase().includes(search) ||
            row.applicantName.toLowerCase().includes(search) ||
            row.applicantEmail.toLowerCase().includes(search) ||
            row.unitCode.toLowerCase().includes(search);
          if (!hit) return false;
        }
        return true;
      })
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  },

  async getApplicationDetail(applicationId: string): Promise<AdminApplicationDetail> {
    if (isApiMode()) {
      return apiRequest<AdminApplicationDetail>(
        `/api/admin/applications/${encodeURIComponent(applicationId)}`
      );
    }

    initializeSeedData();
    await simulatedDelay(80);
    assertAdminAccess();

    const applications = getCollection<Application>(AAMS_STORAGE_KEYS.APPLICATIONS);
    const application = applications.find((a) => a.id === applicationId);
    if (!application) {
      throw new Error('Application not found.');
    }

    const applicants = getCollection<Applicant>(AAMS_STORAGE_KEYS.APPLICANTS);
    const applicant = applicants.find((a) => a.id === application.applicantId);
    if (!applicant) {
      throw new Error('Applicant record not found.');
    }

    const users = getCollection<User>(AAMS_STORAGE_KEYS.USERS);
    const user = users.find((u) => u.id === applicant.userId);
    if (!user) {
      throw new Error('Applicant user account not found.');
    }

    const programs = getCollection<Program>(AAMS_STORAGE_KEYS.PROGRAMS);
    const program = programs.find((p) => p.id === application.programId) ?? null;

    const records = getCollection<AcademicRecord>(AAMS_STORAGE_KEYS.ACADEMIC_RECORDS);
    const academicRecord =
      records.find((r) => r.applicantId === applicant.id) ?? null;

    const payments = getCollection<Payment>(AAMS_STORAGE_KEYS.PAYMENTS)
      .filter((p) => p.applicationId === applicationId)
      .sort((a, b) => getEffectivePaymentDate(b).localeCompare(getEffectivePaymentDate(a)));

    return {
      application,
      applicant,
      user,
      program,
      academicRecord,
      latestPayment: payments[0] ?? null,
    };
  },

  async listPayments(
    filters: AdminPaymentFilters = {}
  ): Promise<AdminPaymentListItem[]> {
    if (isApiMode()) {
      const qs = buildAdminPaymentsQueryString({ ...filters, limit: 100 });
      const res = await apiRequest<{ payments: AdminPaymentListItem[] }>(
        `/api/admin/payments${qs ? `?${qs}` : ''}`
      );
      return res.payments;
    }

    initializeSeedData();
    await simulatedDelay(90);
    assertAdminAccess();

    const search = (filters.search ?? '').trim().toLowerCase();
    const statusFilter = filters.status ?? 'ALL';
    const unitFilter = filters.unitCode ?? 'ALL';
    const dateFrom = (filters.dateFrom ?? '').trim();
    const dateTo = (filters.dateTo ?? '').trim();

    const payments = getCollection<Payment>(AAMS_STORAGE_KEYS.PAYMENTS);
    const applications = getCollection<Application>(AAMS_STORAGE_KEYS.APPLICATIONS);
    const applicants = getCollection<Applicant>(AAMS_STORAGE_KEYS.APPLICANTS);
    const users = getCollection<User>(AAMS_STORAGE_KEYS.USERS);
    const programs = getCollection<Program>(AAMS_STORAGE_KEYS.PROGRAMS);

    const appById = new Map(applications.map((a) => [a.id, a]));
    const applicantById = new Map(applicants.map((a) => [a.id, a]));
    const userById = new Map(users.map((u) => [u.id, u]));
    const programById = new Map(programs.map((p) => [p.id, p]));

    const rows: AdminPaymentListItem[] = payments.map((payment) => {
      const app = appById.get(payment.applicationId);
      const applicant = applicantById.get(payment.applicantId);
      const user = applicant ? userById.get(applicant.userId) : undefined;
      const program = app ? programById.get(app.programId) : undefined;
      const effectiveDate = getEffectivePaymentDate(payment);

      return {
        paymentId: payment.id,
        invoiceNo: payment.invoiceNo || payment.id,
        transactionId: payment.transactionId || '',
        applicationId: payment.applicationId,
        applicationNo: app?.applicationNo ?? '—',
        applicantId: payment.applicantId,
        applicantName: user?.fullName ?? 'Unknown Applicant',
        applicantEmail: user?.email ?? '—',
        unitCode: program?.unitCode ?? '—',
        programName: program?.name ?? 'Program',
        amount: payment.amount,
        method: payment.method || '—',
        status: payment.status,
        paidAt: payment.paidAt,
        createdAt: payment.createdAt || '',
        updatedAt: payment.updatedAt || '',
        effectiveDate,
      };
    });

    return rows
      .filter((row) => {
        if (statusFilter !== 'ALL' && row.status !== statusFilter) return false;
        if (unitFilter !== 'ALL' && row.unitCode !== unitFilter) return false;

        if (dateFrom || dateTo) {
          const day = row.effectiveDate.slice(0, 10);
          if (dateFrom && (!day || day < dateFrom)) return false;
          if (dateTo && (!day || day > dateTo)) return false;
        }

        if (search) {
          const hit =
            row.invoiceNo.toLowerCase().includes(search) ||
            row.transactionId.toLowerCase().includes(search) ||
            row.applicationNo.toLowerCase().includes(search) ||
            row.applicantName.toLowerCase().includes(search) ||
            row.applicantEmail.toLowerCase().includes(search) ||
            row.unitCode.toLowerCase().includes(search);
          if (!hit) return false;
        }
        return true;
      })
      .sort((a, b) => b.effectiveDate.localeCompare(a.effectiveDate));
  },

  async getPaymentSummaryTotals(
    cycleId?: string
  ): Promise<AdminPaymentSummaryTotals> {
    if (isApiMode()) {
      const qs = buildAdminPaymentsQueryString({ cycleId, limit: 1 });
      const res = await apiRequest<{ totals: AdminPaymentSummaryTotals }>(
        `/api/admin/payments${qs ? `?${qs}` : ''}`
      );
      return res.totals;
    }

    initializeSeedData();
    await simulatedDelay(70);
    assertAdminAccess();

    const payments = getCollection<Payment>(AAMS_STORAGE_KEYS.PAYMENTS);
    const applications = getCollection<Application>(AAMS_STORAGE_KEYS.APPLICATIONS);

    const cycleAppIds = cycleId
      ? new Set(
          applications.filter((app) => app.cycleId === cycleId).map((app) => app.id)
        )
      : null;

    const scoped = cycleAppIds
      ? payments.filter((p) => cycleAppIds.has(p.applicationId))
      : payments;

    let totalCollected = 0;
    let paidCount = 0;
    let pendingCount = 0;
    let failedCount = 0;

    for (const payment of scoped) {
      if (payment.status === 'PAID') {
        paidCount += 1;
        totalCollected += payment.amount;
      } else if (payment.status === 'PENDING') {
        pendingCount += 1;
      } else if (payment.status === 'FAILED') {
        failedCount += 1;
      }
    }

    return {
      totalCollected,
      paidCount,
      pendingCount,
      failedCount,
    };
  },

  async getPaymentDetail(paymentId: string): Promise<AdminPaymentDetail> {
    if (isApiMode()) {
      const res = await apiRequest<{
        payment: Payment;
        attempts: PaymentAttempt[];
        applicant: Applicant;
        user: PublicUser;
        application: Application;
        program: PublicProgram | null;
        logs: AdminPaymentAuditEntry[];
      }>(`/api/admin/payments/${encodeURIComponent(paymentId)}`);
      return {
        payment: res.payment,
        attempts: res.attempts,
        applicant: res.applicant,
        user: res.user,
        application: res.application,
        program: res.program,
        auditLogs: res.logs,
      };
    }

    initializeSeedData();
    await simulatedDelay(80);
    assertAdminAccess();

    const payments = getCollection<Payment>(AAMS_STORAGE_KEYS.PAYMENTS);
    const payment = payments.find((p) => p.id === paymentId);
    if (!payment) {
      throw new Error('Payment record not found.');
    }

    const applications = getCollection<Application>(AAMS_STORAGE_KEYS.APPLICATIONS);
    const application = applications.find((a) => a.id === payment.applicationId);
    if (!application) {
      throw new Error('Associated application not found.');
    }

    const applicants = getCollection<Applicant>(AAMS_STORAGE_KEYS.APPLICANTS);
    const applicant = applicants.find((a) => a.id === payment.applicantId);
    if (!applicant) {
      throw new Error('Applicant record not found.');
    }

    const users = getCollection<User>(AAMS_STORAGE_KEYS.USERS);
    const user = users.find((u) => u.id === applicant.userId);
    if (!user) {
      throw new Error('Applicant user account not found.');
    }

    const programs = getCollection<Program>(AAMS_STORAGE_KEYS.PROGRAMS);
    const program = programs.find((p) => p.id === application.programId) ?? null;

    const userById = new Map(users.map((u) => [u.id, u]));
    const auditLogs: AdminPaymentAuditEntry[] = getCollection<AuditLog>(
      AAMS_STORAGE_KEYS.AUDIT_LOGS
    )
      .filter((log) => log.entityType === 'PAYMENT' && log.entityId === paymentId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((log) => ({
        ...log,
        actorName: userById.get(log.actorUserId)?.fullName ?? 'Admin',
      }));

    return {
      payment,
      attempts: [...(payment.attempts ?? [])].sort((a, b) =>
        b.attemptedAt.localeCompare(a.attemptedAt)
      ),
      applicant,
      user,
      application,
      program,
      auditLogs,
    };
  },

  async markPaidManually(
    paymentId: string,
    adminUserId: string,
    reason: string
  ): Promise<{ payment: Payment; application: Application }> {
    if (isApiMode()) {
      return apiRequest<{ payment: Payment; application: Application }>(
        `/api/admin/payments/${encodeURIComponent(paymentId)}/mark-paid`,
        {
          method: 'POST',
          body: JSON.stringify({ reason }),
        }
      );
    }

    initializeSeedData();
    await simulatedDelay(120);
    assertAdminAccess();

    const users = getCollection<User>(AAMS_STORAGE_KEYS.USERS);
    const adminUser = users.find((u) => u.id === adminUserId && u.role === 'ADMIN');
    if (!adminUser) {
      throw new Error('Valid Admin user account is required for manual verification.');
    }

    const trimmedReason = reason.trim();
    if (trimmedReason.length < MIN_ADMIN_PAYMENT_REASON_LENGTH) {
      throw new Error(
        `Reason must be at least ${MIN_ADMIN_PAYMENT_REASON_LENGTH} characters.`
      );
    }

    const payments = getCollection<Payment>(AAMS_STORAGE_KEYS.PAYMENTS);
    const payment = payments.find((p) => p.id === paymentId);
    if (!payment) {
      throw new Error('Payment record not found.');
    }
    if (payment.status === 'PAID') {
      throw new Error('Cannot modify: this payment is already marked as PAID.');
    }

    const applications = getCollection<Application>(AAMS_STORAGE_KEYS.APPLICATIONS);
    const app = applications.find((a) => a.id === payment.applicationId);
    if (!app) {
      throw new Error('Associated application not found.');
    }
    if (PAYMENT_LOCKED_STATUSES.includes(app.status)) {
      throw new Error('Application is already confirmed.');
    }

    const alreadyPaidOther = payments.find(
      (p) => p.applicationId === app.id && p.id !== paymentId && p.status === 'PAID'
    );
    if (alreadyPaidOther) {
      throw new Error('Another PAID payment already exists for this application.');
    }

    const applicants = getCollection<Applicant>(AAMS_STORAGE_KEYS.APPLICANTS);
    const applicant = applicants.find((a) => a.id === app.applicantId);
    const auditLogs = getCollection<AuditLog>(AAMS_STORAGE_KEYS.AUDIT_LOGS);
    const notifications = getCollection<Notification>(AAMS_STORAGE_KEYS.NOTIFICATIONS);

    const now = new Date().toISOString();
    const manualTxnId = generateManualTransactionId();

    const beforeSnapshot = JSON.stringify({
      paymentStatus: payment.status,
      method: payment.method,
      transactionId: payment.transactionId,
      applicationStatus: app.status,
    });

    const manualAttempt: PaymentAttempt = {
      id: `att_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      method: MANUAL_PAYMENT_METHOD,
      transactionId: manualTxnId,
      status: 'PAID',
      amount: payment.amount,
      attemptedAt: now,
      markedByAdminId: adminUser.id,
      note: trimmedReason,
    };

    const updatedPayment: Payment = {
      ...payment,
      method: MANUAL_PAYMENT_METHOD,
      transactionId: manualTxnId,
      status: 'PAID',
      paidAt: now,
      failureReason: undefined,
      attempts: [manualAttempt, ...(payment.attempts ?? [])],
      updatedAt: now,
    };

    const updatedApp: Application = {
      ...app,
      status: 'CONFIRMED',
      updatedAt: now,
    };

    const afterSnapshot = JSON.stringify({
      paymentStatus: updatedPayment.status,
      method: updatedPayment.method,
      transactionId: updatedPayment.transactionId,
      applicationStatus: updatedApp.status,
    });

    const auditEntry: AuditLog = {
      id: `audit_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      actorUserId: adminUser.id,
      entityType: 'PAYMENT',
      entityId: paymentId,
      action: 'MARK_PAYMENT_PAID_MANUAL',
      reason: trimmedReason,
      beforeSnapshot,
      afterSnapshot,
      createdAt: now,
    };

    const nextNotifications = [...notifications];
    if (applicant) {
      nextNotifications.unshift({
        id: `notif_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        userId: applicant.userId,
        title: 'Payment received, application confirmed',
        message: `Your fee payment of ${formatCurrencyBDT(updatedPayment.amount)} (${manualTxnId}) for ${app.applicationNo} was manually verified by Admission Office. Your application is confirmed.`,
        isRead: false,
        createdAt: now,
      });
    }

    commitAdminPaymentAtomically([
      {
        key: AAMS_STORAGE_KEYS.PAYMENTS,
        value: payments.map((p) => (p.id === paymentId ? updatedPayment : p)),
      },
      {
        key: AAMS_STORAGE_KEYS.APPLICATIONS,
        value: applications.map((a) => (a.id === app.id ? updatedApp : a)),
      },
      {
        key: AAMS_STORAGE_KEYS.AUDIT_LOGS,
        value: [auditEntry, ...auditLogs],
      },
      {
        key: AAMS_STORAGE_KEYS.NOTIFICATIONS,
        value: nextNotifications,
      },
    ]);

    return { payment: updatedPayment, application: updatedApp };
  },

  async markFailed(
    paymentId: string,
    adminUserId: string,
    reason: string
  ): Promise<{ payment: Payment; application: Application }> {
    if (isApiMode()) {
      return apiRequest<{ payment: Payment; application: Application }>(
        `/api/admin/payments/${encodeURIComponent(paymentId)}/mark-failed`,
        {
          method: 'POST',
          body: JSON.stringify({ reason }),
        }
      );
    }

    initializeSeedData();
    await simulatedDelay(120);
    assertAdminAccess();

    const users = getCollection<User>(AAMS_STORAGE_KEYS.USERS);
    const adminUser = users.find((u) => u.id === adminUserId && u.role === 'ADMIN');
    if (!adminUser) {
      throw new Error('Valid Admin user account is required to mark payment failed.');
    }

    const trimmedReason = reason.trim();
    if (trimmedReason.length < MIN_ADMIN_PAYMENT_REASON_LENGTH) {
      throw new Error(
        `Reason must be at least ${MIN_ADMIN_PAYMENT_REASON_LENGTH} characters.`
      );
    }

    const payments = getCollection<Payment>(AAMS_STORAGE_KEYS.PAYMENTS);
    const payment = payments.find((p) => p.id === paymentId);
    if (!payment) {
      throw new Error('Payment record not found.');
    }
    if (payment.status === 'PAID') {
      throw new Error('Cannot mark failed: this payment is already PAID.');
    }

    const applications = getCollection<Application>(AAMS_STORAGE_KEYS.APPLICATIONS);
    const app = applications.find((a) => a.id === payment.applicationId);
    if (!app) {
      throw new Error('Associated application not found.');
    }
    if (PAYMENT_LOCKED_STATUSES.includes(app.status)) {
      throw new Error('Cannot mark failed: application is already confirmed.');
    }

    const applicants = getCollection<Applicant>(AAMS_STORAGE_KEYS.APPLICANTS);
    const applicant = applicants.find((a) => a.id === app.applicantId);
    const auditLogs = getCollection<AuditLog>(AAMS_STORAGE_KEYS.AUDIT_LOGS);
    const notifications = getCollection<Notification>(AAMS_STORAGE_KEYS.NOTIFICATIONS);

    const now = new Date().toISOString();
    const beforeSnapshot = JSON.stringify({
      paymentStatus: payment.status,
      failureReason: payment.failureReason,
      applicationStatus: app.status,
    });

    const failedAttempt: PaymentAttempt = {
      id: `att_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      method: payment.method || 'Admin Verification',
      transactionId: payment.transactionId || '—',
      status: 'FAILED',
      amount: payment.amount,
      attemptedAt: now,
      failureReason: trimmedReason,
      markedByAdminId: adminUser.id,
      note: trimmedReason,
    };

    const updatedPayment: Payment = {
      ...payment,
      status: 'FAILED',
      paidAt: '',
      failureReason: trimmedReason,
      attempts: [failedAttempt, ...(payment.attempts ?? [])],
      updatedAt: now,
    };

    const updatedApp: Application = {
      ...app,
      status: 'PAYMENT_FAILED',
      updatedAt: now,
    };

    const afterSnapshot = JSON.stringify({
      paymentStatus: updatedPayment.status,
      failureReason: trimmedReason,
      applicationStatus: updatedApp.status,
    });

    const auditEntry: AuditLog = {
      id: `audit_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      actorUserId: adminUser.id,
      entityType: 'PAYMENT',
      entityId: paymentId,
      action: 'MARK_PAYMENT_FAILED',
      reason: trimmedReason,
      beforeSnapshot,
      afterSnapshot,
      createdAt: now,
    };

    const nextNotifications = [...notifications];
    if (applicant) {
      nextNotifications.unshift({
        id: `notif_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        userId: applicant.userId,
        title: 'Payment failed, please retry',
        message: `Payment ${payment.invoiceNo || payment.id} for ${app.applicationNo} was marked as failed: ${trimmedReason}. Please retry payment.`,
        isRead: false,
        createdAt: now,
      });
    }

    commitAdminPaymentAtomically([
      {
        key: AAMS_STORAGE_KEYS.PAYMENTS,
        value: payments.map((p) => (p.id === paymentId ? updatedPayment : p)),
      },
      {
        key: AAMS_STORAGE_KEYS.APPLICATIONS,
        value: applications.map((a) => (a.id === app.id ? updatedApp : a)),
      },
      {
        key: AAMS_STORAGE_KEYS.AUDIT_LOGS,
        value: [auditEntry, ...auditLogs],
      },
      {
        key: AAMS_STORAGE_KEYS.NOTIFICATIONS,
        value: nextNotifications,
      },
    ]);

    return { payment: updatedPayment, application: updatedApp };
  },
};
