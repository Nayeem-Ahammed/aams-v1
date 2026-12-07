import crypto from 'node:crypto';
import {
  formatCurrencyBDT,
  generateManualTransactionId,
  MANUAL_PAYMENT_METHOD,
  MIN_ADMIN_PAYMENT_REASON_LENGTH,
  PAYMENT_LOCKED_STATUSES,
} from '../../src/data/paymentRules.ts';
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
  PublicProgram,
  PublicUser,
} from '../../src/data/types.ts';
import type {
  AdminApplicationFilters,
  AdminApplicationListItem,
  AdminPaymentAuditEntry,
  AdminPaymentFilters,
  AdminPaymentListItem,
  AdminPaymentSummaryTotals,
} from '../../src/services/adminPaymentService.ts';
import { toPublicUser, type ServerRepositories } from '../repositories/index.ts';
import { badRequest, conflict, notFound } from '../utils/AppError.ts';
import { withTransactionLock } from '../utils/mutex.ts';
import { toPublicProgram } from './programService.ts';

function getEffectivePaymentDate(payment: Payment): string {
  return payment.paidAt || payment.updatedAt || payment.createdAt || '';
}

function generateUniqueManualTxnId(existingPayments: Payment[]): string {
  const used = new Set<string>();
  for (const payment of existingPayments) {
    if (payment.transactionId) {
      used.add(payment.transactionId);
    }
    for (const attempt of payment.attempts ?? []) {
      if (attempt.transactionId) {
        used.add(attempt.transactionId);
      }
    }
  }

  let candidate = generateManualTransactionId();
  while (used.has(candidate)) {
    candidate = generateManualTransactionId();
  }
  return candidate;
}

function escapeCsvCellSafe(value: string | number): string {
  let str = String(value ?? '');
  // Neutralize spreadsheet formula prefixes (=, +, -, @, tab, CR) on non-numeric strings
  if (typeof value !== 'number' && /^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\n\r']/.test(str) && str.startsWith("'")) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export interface AdminUnitPaymentTotals {
  unitCode: string;
  programName: string;
  totalCollected: number;
  paidCount: number;
  pendingCount: number;
  failedCount: number;
}

export interface ServerAdminPaymentTotals extends AdminPaymentSummaryTotals {
  byUnit: Record<string, AdminUnitPaymentTotals>;
}

export interface ServerAdminPaymentFilters extends AdminPaymentFilters {
  unitId?: string;
  method?: string;
  cycleId?: string;
  page?: number;
  limit?: number;
  sort?: string;
}

export interface ServerAdminPaymentDetail {
  payment: Payment;
  attempts: PaymentAttempt[];
  application: Application;
  applicant: Applicant;
  user: PublicUser;
  program: PublicProgram | null;
  logs: AdminPaymentAuditEntry[];
}

export interface ServerAdminApplicationDetail {
  application: Application;
  applicant: Applicant;
  user: PublicUser;
  program: PublicProgram | null;
  academicRecord: AcademicRecord | null;
  latestPayment: Payment | null;
}

async function queryFilteredPayments(
  repos: ServerRepositories,
  filters: ServerAdminPaymentFilters
): Promise<{
  rows: AdminPaymentListItem[];
  totals: ServerAdminPaymentTotals;
}> {
  const search = (filters.search ?? '').trim().toLowerCase();
  const statusFilter = filters.status ?? 'ALL';
  const unitFilter = (filters.unitId ?? filters.unitCode ?? 'ALL').trim();
  const methodFilter = (filters.method ?? 'ALL').trim();
  const dateFrom = (filters.dateFrom ?? '').trim();
  const dateTo = (filters.dateTo ?? '').trim();
  const cycleId = (filters.cycleId ?? '').trim();
  const sort = (filters.sort ?? 'date_desc').trim();

  const [payments, applications, applicants, users, programs] = await Promise.all([
    repos.payments.list(),
    repos.applications.list(),
    repos.applicants.list(),
    repos.users.list(),
    repos.programs.list(),
  ]);

  const appById = new Map(applications.map((a) => [a.id, a]));
  const applicantById = new Map(applicants.map((a) => [a.id, a]));
  const userById = new Map(users.map((u) => [u.id, u]));
  const programById = new Map(programs.map((p) => [p.id, p]));

  const rows: Array<AdminPaymentListItem & { programId?: string; cycleId?: string }> =
    payments.map((payment) => {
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
        programId: program?.id,
        cycleId: app?.cycleId,
      };
    });

  const filtered = rows.filter((row) => {
    if (cycleId && row.cycleId !== cycleId) return false;
    if (statusFilter !== 'ALL' && row.status !== statusFilter) return false;
    if (unitFilter && unitFilter !== 'ALL') {
      if (row.programId !== unitFilter && row.unitCode !== unitFilter) {
        return false;
      }
    }
    if (methodFilter && methodFilter !== 'ALL') {
      if (row.method.toLowerCase() !== methodFilter.toLowerCase()) {
        return false;
      }
    }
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
  });

  filtered.sort((a, b) => {
    if (sort === 'date_asc') {
      return a.effectiveDate.localeCompare(b.effectiveDate);
    }
    if (sort === 'amount_desc') {
      return b.amount - a.amount || b.effectiveDate.localeCompare(a.effectiveDate);
    }
    if (sort === 'amount_asc') {
      return a.amount - b.amount || b.effectiveDate.localeCompare(a.effectiveDate);
    }
    return b.effectiveDate.localeCompare(a.effectiveDate);
  });

  let totalCollected = 0;
  let paidCount = 0;
  let pendingCount = 0;
  let failedCount = 0;
  const byUnit: Record<string, AdminUnitPaymentTotals> = {};

  for (const row of filtered) {
    if (!byUnit[row.unitCode]) {
      byUnit[row.unitCode] = {
        unitCode: row.unitCode,
        programName: row.programName,
        totalCollected: 0,
        paidCount: 0,
        pendingCount: 0,
        failedCount: 0,
      };
    }
    const unitStats = byUnit[row.unitCode];
    if (row.status === 'PAID') {
      paidCount += 1;
      totalCollected += row.amount;
      unitStats.paidCount += 1;
      unitStats.totalCollected += row.amount;
    } else if (row.status === 'PENDING') {
      pendingCount += 1;
      unitStats.pendingCount += 1;
    } else if (row.status === 'FAILED') {
      failedCount += 1;
      unitStats.failedCount += 1;
    }
  }

  const publicRows: AdminPaymentListItem[] = filtered.map(
    ({ programId: _pid, cycleId: _cid, ...rest }) => rest
  );

  return {
    rows: publicRows,
    totals: {
      totalCollected,
      paidCount,
      pendingCount,
      failedCount,
      byUnit,
    },
  };
}

export const serverAdminPaymentService = {
  async listApplications(
    repos: ServerRepositories,
    filters: AdminApplicationFilters & { unitId?: string } = {}
  ): Promise<AdminApplicationListItem[]> {
    const search = (filters.search ?? '').trim().toLowerCase();
    const statusFilter = filters.status ?? 'ALL';
    const unitFilter = (filters.unitId ?? filters.unitCode ?? 'ALL').trim();

    const [applications, applicants, users, programs] = await Promise.all([
      repos.applications.list(),
      repos.applicants.list(),
      repos.users.list(),
      repos.programs.list(),
    ]);

    const applicantById = new Map(applicants.map((a) => [a.id, a]));
    const userById = new Map(users.map((u) => [u.id, u]));
    const programById = new Map(programs.map((p) => [p.id, p]));

    const rows = applications.map((app) => {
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
        programId: program?.id,
      };
    });

    return rows
      .filter((row) => {
        if (statusFilter !== 'ALL' && row.status !== (statusFilter as ApplicationStatus)) {
          return false;
        }
        if (unitFilter && unitFilter !== 'ALL') {
          if (row.programId !== unitFilter && row.unitCode !== unitFilter) {
            return false;
          }
        }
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
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .map(({ programId: _pid, ...rest }) => rest);
  },

  async getApplicationDetail(
    repos: ServerRepositories,
    applicationId: string
  ): Promise<ServerAdminApplicationDetail> {
    const application = await repos.applications.getById(applicationId);
    if (!application) {
      throw notFound('Application not found.');
    }

    const applicant = await repos.applicants.getById(application.applicantId);
    if (!applicant) {
      throw notFound('Applicant record not found.');
    }

    const user = await repos.users.getById(applicant.userId);
    if (!user) {
      throw notFound('Applicant user account not found.');
    }

    const [program, records, payments] = await Promise.all([
      repos.programs.getById(application.programId),
      repos.academicRecords.find((r) => r.applicantId === applicant.id),
      repos.payments.find((p) => p.applicationId === applicationId),
    ]);

    const sortedPayments = [...payments].sort((a, b) =>
      getEffectivePaymentDate(b).localeCompare(getEffectivePaymentDate(a))
    );

    return {
      application,
      applicant,
      user: toPublicUser(user),
      program: program ? toPublicProgram(program) : null,
      academicRecord: records[0] ?? null,
      latestPayment: sortedPayments[0] ?? null,
    };
  },

  async listPayments(
    repos: ServerRepositories,
    filters: ServerAdminPaymentFilters = {}
  ): Promise<{
    payments: AdminPaymentListItem[];
    totals: ServerAdminPaymentTotals;
    total: number;
    page: number;
    limit: number;
  }> {
    const page = Math.max(1, filters.page ?? 1);
    const limit = Math.min(100, Math.max(1, filters.limit ?? 50));

    const { rows, totals } = await queryFilteredPayments(repos, filters);
    const offset = (page - 1) * limit;
    const paginated = rows.slice(offset, offset + limit);

    return {
      payments: paginated,
      totals,
      total: rows.length,
      page,
      limit,
    };
  },

  async exportPaymentsCsv(
    repos: ServerRepositories,
    filters: ServerAdminPaymentFilters = {}
  ): Promise<string> {
    const { rows } = await queryFilteredPayments(repos, filters);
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
    const lines = [headers.map(escapeCsvCellSafe).join(',')];

    for (const row of rows) {
      lines.push(
        [
          row.invoiceNo,
          row.transactionId || '',
          row.applicationNo,
          row.applicantName,
          row.applicantEmail,
          row.unitCode,
          row.amount,
          row.method === '—' ? '' : row.method,
          row.status,
          row.effectiveDate,
        ]
          .map(escapeCsvCellSafe)
          .join(',')
      );
    }

    return lines.join('\n');
  },

  async getPaymentDetail(
    repos: ServerRepositories,
    paymentId: string
  ): Promise<ServerAdminPaymentDetail> {
    const payment = await repos.payments.getById(paymentId);
    if (!payment) {
      throw notFound('Payment record not found.');
    }

    const application = await repos.applications.getById(payment.applicationId);
    if (!application) {
      throw notFound('Associated application not found.');
    }

    const applicant = await repos.applicants.getById(payment.applicantId);
    if (!applicant) {
      throw notFound('Applicant record not found.');
    }

    const user = await repos.users.getById(applicant.userId);
    if (!user) {
      throw notFound('Applicant user account not found.');
    }

    const [program, allUsers, auditLogs] = await Promise.all([
      repos.programs.getById(application.programId),
      repos.users.list(),
      repos.auditLogs.find(
        (log) => log.entityType === 'PAYMENT' && log.entityId === paymentId
      ),
    ]);

    const userById = new Map(allUsers.map((u) => [u.id, u]));
    const logs: AdminPaymentAuditEntry[] = [...auditLogs]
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
      application,
      applicant,
      user: toPublicUser(user),
      program: program ? toPublicProgram(program) : null,
      logs,
    };
  },

  async markPaidManually(
    repos: ServerRepositories,
    paymentId: string,
    adminUserId: string,
    reason: string
  ): Promise<{ payment: Payment; application: Application }> {
    const trimmedReason = reason.trim();
    if (trimmedReason.length < MIN_ADMIN_PAYMENT_REASON_LENGTH) {
      throw badRequest(
        `Reason must be at least ${MIN_ADMIN_PAYMENT_REASON_LENGTH} characters.`,
        'VALIDATION_ERROR',
        {
          reason: `Reason must be at least ${MIN_ADMIN_PAYMENT_REASON_LENGTH} characters.`,
        }
      );
    }

    const existingPayment = await repos.payments.getById(paymentId);
    if (!existingPayment) {
      throw notFound('Payment record not found.');
    }

    return withTransactionLock(`payment:app:${existingPayment.applicationId}`, async () => {
      return repos.store.withSnapshotRollback(
        ['payments', 'applications', 'auditLogs', 'notifications'],
        async () => {
          const allPayments = await repos.payments.list();
          const payment = allPayments.find((p) => p.id === paymentId);
          if (!payment) {
            throw notFound('Payment record not found.');
          }
          if (payment.status === 'PAID') {
            throw conflict('Cannot modify: this payment is already marked as PAID.');
          }

          const app = await repos.applications.getById(payment.applicationId);
          if (!app) {
            throw notFound('Associated application not found.');
          }
          if (PAYMENT_LOCKED_STATUSES.includes(app.status)) {
            throw conflict('Application is already confirmed.');
          }

          const alreadyPaidOther = allPayments.find(
            (p) => p.applicationId === app.id && p.id !== paymentId && p.status === 'PAID'
          );
          if (alreadyPaidOther) {
            throw conflict('Another PAID payment already exists for this application.');
          }

          const applicant = await repos.applicants.getById(app.applicantId);
          const now = new Date().toISOString();
          const manualTxnId = generateUniqueManualTxnId(allPayments);

          const beforeSnapshot = JSON.stringify({
            paymentStatus: payment.status,
            method: payment.method,
            transactionId: payment.transactionId,
            applicationStatus: app.status,
          });

          const manualAttempt: PaymentAttempt = {
            id: `att_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`,
            method: MANUAL_PAYMENT_METHOD,
            transactionId: manualTxnId,
            status: 'PAID',
            amount: payment.amount,
            attemptedAt: now,
            markedByAdminId: adminUserId,
            note: trimmedReason,
          };

          const updatedPayment = await repos.payments.update(paymentId, {
            method: MANUAL_PAYMENT_METHOD,
            transactionId: manualTxnId,
            status: 'PAID',
            paidAt: now,
            failureReason: undefined,
            attempts: [manualAttempt, ...(payment.attempts ?? [])],
            updatedAt: now,
          });

          // CONFIRMED records payment verification only (no roll number, admit card, or seat).
          const updatedApp = await repos.applications.update(app.id, {
            status: 'CONFIRMED',
            updatedAt: now,
          });

          const afterSnapshot = JSON.stringify({
            paymentStatus: updatedPayment.status,
            method: updatedPayment.method,
            transactionId: updatedPayment.transactionId,
            applicationStatus: updatedApp.status,
          });

          const auditEntry: AuditLog = {
            id: `audit_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`,
            actorUserId: adminUserId,
            entityType: 'PAYMENT',
            entityId: paymentId,
            action: 'MARK_PAYMENT_PAID_MANUAL',
            reason: trimmedReason,
            beforeSnapshot,
            afterSnapshot,
            createdAt: now,
          };
          await repos.auditLogs.insert(auditEntry);

          if (applicant) {
            const notif: Notification = {
              id: `notif_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`,
              userId: applicant.userId,
              title: 'Payment received, application confirmed',
              message: `Your fee payment of ${formatCurrencyBDT(updatedPayment.amount)} (${manualTxnId}) for ${app.applicationNo} was manually verified by Admission Office. Your application is confirmed.`,
              isRead: false,
              createdAt: now,
            };
            await repos.notifications.insert(notif);
          }

          return { payment: updatedPayment, application: updatedApp };
        }
      );
    });
  },

  async markFailed(
    repos: ServerRepositories,
    paymentId: string,
    adminUserId: string,
    reason: string
  ): Promise<{ payment: Payment; application: Application }> {
    const trimmedReason = reason.trim();
    if (trimmedReason.length < MIN_ADMIN_PAYMENT_REASON_LENGTH) {
      throw badRequest(
        `Reason must be at least ${MIN_ADMIN_PAYMENT_REASON_LENGTH} characters.`,
        'VALIDATION_ERROR',
        {
          reason: `Reason must be at least ${MIN_ADMIN_PAYMENT_REASON_LENGTH} characters.`,
        }
      );
    }

    const existingPayment = await repos.payments.getById(paymentId);
    if (!existingPayment) {
      throw notFound('Payment record not found.');
    }

    return withTransactionLock(`payment:app:${existingPayment.applicationId}`, async () => {
      return repos.store.withSnapshotRollback(
        ['payments', 'applications', 'auditLogs', 'notifications'],
        async () => {
          const payment = await repos.payments.getById(paymentId);
          if (!payment) {
            throw notFound('Payment record not found.');
          }
          if (payment.status === 'PAID') {
            throw conflict('Cannot mark failed: this payment is already PAID.');
          }

          const app = await repos.applications.getById(payment.applicationId);
          if (!app) {
            throw notFound('Associated application not found.');
          }
          if (PAYMENT_LOCKED_STATUSES.includes(app.status)) {
            throw conflict('Cannot mark failed: application is already confirmed.');
          }

          const applicant = await repos.applicants.getById(app.applicantId);
          const now = new Date().toISOString();

          const beforeSnapshot = JSON.stringify({
            paymentStatus: payment.status,
            failureReason: payment.failureReason,
            applicationStatus: app.status,
          });

          const failedAttempt: PaymentAttempt = {
            id: `att_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`,
            method: payment.method || 'Admin Verification',
            transactionId: payment.transactionId || '—',
            status: 'FAILED',
            amount: payment.amount,
            attemptedAt: now,
            failureReason: trimmedReason,
            markedByAdminId: adminUserId,
            note: trimmedReason,
          };

          const updatedPayment = await repos.payments.update(paymentId, {
            status: 'FAILED',
            paidAt: '',
            failureReason: trimmedReason,
            attempts: [failedAttempt, ...(payment.attempts ?? [])],
            updatedAt: now,
          });

          const updatedApp = await repos.applications.update(app.id, {
            status: 'PAYMENT_FAILED',
            updatedAt: now,
          });

          const afterSnapshot = JSON.stringify({
            paymentStatus: updatedPayment.status,
            failureReason: trimmedReason,
            applicationStatus: updatedApp.status,
          });

          const auditEntry: AuditLog = {
            id: `audit_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`,
            actorUserId: adminUserId,
            entityType: 'PAYMENT',
            entityId: paymentId,
            action: 'MARK_PAYMENT_FAILED',
            reason: trimmedReason,
            beforeSnapshot,
            afterSnapshot,
            createdAt: now,
          };
          await repos.auditLogs.insert(auditEntry);

          if (applicant) {
            const notif: Notification = {
              id: `notif_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`,
              userId: applicant.userId,
              title: 'Payment failed, please retry',
              message: `Payment ${payment.invoiceNo || payment.id} for ${app.applicationNo} was marked as failed: ${trimmedReason}. Please retry payment.`,
              isRead: false,
              createdAt: now,
            };
            await repos.notifications.insert(notif);
          }

          return { payment: updatedPayment, application: updatedApp };
        }
      );
    });
  },
};
