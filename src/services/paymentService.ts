import {
  formatCurrencyBDT,
  generateInvoiceNo,
  isSimulatedPaymentMethod,
  PAYMENT_ALLOWED_STATUSES,
  PAYMENT_CURRENCY,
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
  AdmissionCycle,
  Applicant,
  Application,
  Notification,
  Payment,
  PaymentAttempt,
  PaymentReceipt,
  Program,
  PublicProgram,
  PublicUser,
  User,
} from '../data/types';
import { isCycleOpenForApplication } from './applicationService';
import { assertApplicantOwnership, assertApplicationOwnership } from './ownership';
import {
  simulatedPaymentGateway,
  type SimulatedGatewayOutcome,
} from './paymentGateway';

export interface PaymentSummary {
  application: Application;
  program: Program | PublicProgram;
  cycle: AdmissionCycle;
  applicant: Applicant;
  user: User | PublicUser;
  feeAmount: number;
  currency: 'BDT';
  cycleOpen: boolean;
  cycleClosedReason?: string;
  canStartOrPay: boolean;
  isConfirmedOrLater: boolean;
  isEarlierThanVerified: boolean;
  activePayment: Payment | null;
  paidPayment: Payment | null;
  attempts: PaymentAttempt[];
}

export interface SimulatePaymentInput {
  method: string;
  outcome: SimulatedGatewayOutcome;
}

export interface SimulatePaymentResult {
  payment: Payment;
  application: Application;
  outcome: SimulatedGatewayOutcome;
}

const inFlightApplicationPayments = new Set<string>();

function commitPaymentCollectionsAtomically(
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

function getPaymentTimestamp(payment: Payment): string {
  return payment.updatedAt || payment.paidAt || payment.createdAt || '';
}

function flattenAttempts(payments: Payment[]): PaymentAttempt[] {
  const all: PaymentAttempt[] = [];
  for (const payment of payments) {
    if (payment.attempts && payment.attempts.length > 0) {
      all.push(...payment.attempts);
    } else if (payment.transactionId || payment.paidAt) {
      all.push({
        id: `att_legacy_${payment.id}`,
        method: payment.method || 'Simulated Gateway',
        transactionId: payment.transactionId || '—',
        status: payment.status,
        amount: payment.amount,
        attemptedAt: payment.paidAt || payment.updatedAt || payment.createdAt || '',
        failureReason: payment.failureReason,
      });
    }
  }
  return all.sort((a, b) => b.attemptedAt.localeCompare(a.attemptedAt));
}

export const paymentService = {
  async getPaymentSummary(applicationId: string): Promise<PaymentSummary> {
    if (isApiMode()) {
      return apiRequest<PaymentSummary>(
        `/api/applications/${encodeURIComponent(applicationId)}/payment-summary`
      );
    }

    initializeSeedData();
    await simulatedDelay(90);
    assertApplicationOwnership(applicationId);

    const applications = getCollection<Application>(AAMS_STORAGE_KEYS.APPLICATIONS);
    const application = applications.find((a) => a.id === applicationId);
    if (!application) {
      throw new Error('Application not found.');
    }

    const programs = getCollection<Program>(AAMS_STORAGE_KEYS.PROGRAMS);
    const program = programs.find((p) => p.id === application.programId);
    if (!program) {
      throw new Error('Selected admission unit was not found.');
    }

    const cycles = getCollection<AdmissionCycle>(AAMS_STORAGE_KEYS.CYCLES);
    const cycle = cycles.find((c) => c.id === application.cycleId);
    if (!cycle) {
      throw new Error('Admission cycle not found.');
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

    const appPayments = getCollection<Payment>(AAMS_STORAGE_KEYS.PAYMENTS)
      .filter((p) => p.applicationId === applicationId)
      .sort((a, b) => getPaymentTimestamp(b).localeCompare(getPaymentTimestamp(a)));

    const paidPayment = appPayments.find((p) => p.status === 'PAID') ?? null;
    const activePayment = paidPayment ?? appPayments[0] ?? null;

    const cycleWindow = isCycleOpenForApplication(cycle);
    const isConfirmedOrLater = PAYMENT_LOCKED_STATUSES.includes(application.status);
    const isAllowedStatus = PAYMENT_ALLOWED_STATUSES.includes(application.status);
    const isEarlierThanVerified = !isConfirmedOrLater && !isAllowedStatus;

    return {
      application,
      program,
      cycle,
      applicant,
      user,
      feeAmount: program.applicationFee,
      currency: PAYMENT_CURRENCY,
      cycleOpen: cycleWindow.open,
      cycleClosedReason: cycleWindow.reason,
      canStartOrPay: isAllowedStatus && cycleWindow.open && !paidPayment,
      isConfirmedOrLater,
      isEarlierThanVerified,
      activePayment,
      paidPayment,
      attempts: flattenAttempts(appPayments),
    };
  },

  async startCheckout(applicationId: string): Promise<Payment> {
    if (isApiMode()) {
      const res = await apiRequest<{ payment: Payment }>(
        `/api/applications/${encodeURIComponent(applicationId)}/payments/checkout`,
        { method: 'POST' }
      );
      return res.payment;
    }

    initializeSeedData();
    await simulatedDelay(100);
    assertApplicationOwnership(applicationId);

    const applications = getCollection<Application>(AAMS_STORAGE_KEYS.APPLICATIONS);
    const app = applications.find((a) => a.id === applicationId);
    if (!app) {
      throw new Error('Application not found.');
    }

    if (PAYMENT_LOCKED_STATUSES.includes(app.status)) {
      throw new Error('Application payment is already confirmed.');
    }
    if (!PAYMENT_ALLOWED_STATUSES.includes(app.status)) {
      throw new Error(
        'Documents must be verified before starting application fee payment.'
      );
    }

    const cycles = getCollection<AdmissionCycle>(AAMS_STORAGE_KEYS.CYCLES);
    const cycle = cycles.find((c) => c.id === app.cycleId) ?? null;
    const windowCheck = isCycleOpenForApplication(cycle);
    if (!windowCheck.open || !cycle) {
      throw new Error(windowCheck.reason ?? 'Admission cycle is closed for payment.');
    }

    const programs = getCollection<Program>(AAMS_STORAGE_KEYS.PROGRAMS);
    const program = programs.find((p) => p.id === app.programId);
    if (!program) {
      throw new Error('Selected admission unit was not found.');
    }

    const applicants = getCollection<Applicant>(AAMS_STORAGE_KEYS.APPLICANTS);
    const applicant = applicants.find((a) => a.id === app.applicantId);
    if (!applicant) {
      throw new Error('Applicant record not found.');
    }

    const payments = getCollection<Payment>(AAMS_STORAGE_KEYS.PAYMENTS);
    const existingForApp = payments.filter((p) => p.applicationId === applicationId);
    const existingPaid = existingForApp.find((p) => p.status === 'PAID');
    if (existingPaid) {
      throw new Error('A paid payment already exists for this application.');
    }

    const now = new Date().toISOString();
    const existingPending = existingForApp.find((p) => p.status === 'PENDING');
    if (existingPending) {
      if (app.status !== 'PAYMENT_PENDING') {
        const updatedApp: Application = {
          ...app,
          status: 'PAYMENT_PENDING',
          updatedAt: now,
        };
        commitPaymentCollectionsAtomically([
          {
            key: AAMS_STORAGE_KEYS.APPLICATIONS,
            value: applications.map((a) => (a.id === applicationId ? updatedApp : a)),
          },
        ]);
      }
      return existingPending;
    }

    // Reuse an existing FAILED invoice if present so no duplicate invoices are created on retry
    const existingFailed = existingForApp.find((p) => p.status === 'FAILED');
    if (existingFailed) {
      const updatedPayment: Payment = {
        ...existingFailed,
        amount: program.applicationFee,
        status: 'PENDING',
        failureReason: undefined,
        updatedAt: now,
      };
      const updatedApp: Application = {
        ...app,
        status: 'PAYMENT_PENDING',
        updatedAt: now,
      };
      commitPaymentCollectionsAtomically([
        {
          key: AAMS_STORAGE_KEYS.PAYMENTS,
          value: payments.map((p) => (p.id === existingFailed.id ? updatedPayment : p)),
        },
        {
          key: AAMS_STORAGE_KEYS.APPLICATIONS,
          value: applications.map((a) => (a.id === applicationId ? updatedApp : a)),
        },
      ]);
      return updatedPayment;
    }

    const invoiceNo = generateInvoiceNo(payments, cycle);
    const newPayment: Payment = {
      id: `pay_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      applicationId,
      applicantId: app.applicantId,
      invoiceNo,
      amount: program.applicationFee,
      method: '',
      transactionId: '',
      status: 'PENDING',
      paidAt: '',
      attempts: [],
      createdAt: now,
      updatedAt: now,
    };

    const updatedApp: Application = {
      ...app,
      status: 'PAYMENT_PENDING',
      updatedAt: now,
    };

    const notifications = getCollection<Notification>(AAMS_STORAGE_KEYS.NOTIFICATIONS);
    const invoiceNotification: Notification = {
      id: `notif_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      userId: applicant.userId,
      title: 'Payment invoice generated',
      message: `Invoice ${invoiceNo} for ${formatCurrencyBDT(program.applicationFee)} (Unit ${program.unitCode}) has been generated for application ${app.applicationNo}.`,
      isRead: false,
      createdAt: now,
    };

    commitPaymentCollectionsAtomically([
      { key: AAMS_STORAGE_KEYS.PAYMENTS, value: [newPayment, ...payments] },
      {
        key: AAMS_STORAGE_KEYS.APPLICATIONS,
        value: applications.map((a) => (a.id === applicationId ? updatedApp : a)),
      },
      {
        key: AAMS_STORAGE_KEYS.NOTIFICATIONS,
        value: [invoiceNotification, ...notifications],
      },
    ]);

    return newPayment;
  },

  async simulatePayment(
    applicationId: string,
    input: SimulatePaymentInput
  ): Promise<SimulatePaymentResult> {
    if (isApiMode()) {
      return apiRequest<SimulatePaymentResult>(
        `/api/applications/${encodeURIComponent(applicationId)}/payments/pay`,
        {
          method: 'POST',
          // Never send amount from client; fee is computed exclusively on the server.
          body: JSON.stringify({
            method: input.method,
            outcome: input.outcome,
          }),
        }
      );
    }

    if (inFlightApplicationPayments.has(applicationId)) {
      throw new Error('A payment is already in progress for this application.');
    }

    inFlightApplicationPayments.add(applicationId);
    try {
      initializeSeedData();
      assertApplicationOwnership(applicationId);

      const method = input.method?.trim();
      if (!method || !isSimulatedPaymentMethod(method)) {
        throw new Error('Please choose a valid payment method.');
      }

      const outcome: SimulatedGatewayOutcome = input.outcome;
      if (outcome !== 'SUCCESS' && outcome !== 'FAILURE') {
        throw new Error('Invalid simulated payment outcome.');
      }

      // Pre-check before calling simulated gateway
      const initialApps = getCollection<Application>(AAMS_STORAGE_KEYS.APPLICATIONS);
      const initialApp = initialApps.find((a) => a.id === applicationId);
      if (!initialApp) {
        throw new Error('Application not found.');
      }
      if (PAYMENT_LOCKED_STATUSES.includes(initialApp.status)) {
        throw new Error('Application payment is already confirmed.');
      }
      if (!PAYMENT_ALLOWED_STATUSES.includes(initialApp.status)) {
        throw new Error(
          'Documents must be verified before completing application fee payment.'
        );
      }

      const initialCycles = getCollection<AdmissionCycle>(AAMS_STORAGE_KEYS.CYCLES);
      const initialCycle =
        initialCycles.find((c) => c.id === initialApp.cycleId) ?? null;
      const initialCycleCheck = isCycleOpenForApplication(initialCycle);
      if (!initialCycleCheck.open || !initialCycle) {
        throw new Error(
          initialCycleCheck.reason ?? 'Admission cycle is closed for payment.'
        );
      }

      const initialPrograms = getCollection<Program>(AAMS_STORAGE_KEYS.PROGRAMS);
      const initialProgram = initialPrograms.find((p) => p.id === initialApp.programId);
      if (!initialProgram) {
        throw new Error('Selected admission unit was not found.');
      }

      const initialPayments = getCollection<Payment>(AAMS_STORAGE_KEYS.PAYMENTS);
      const preExistingPaid = initialPayments.find(
        (p) => p.applicationId === applicationId && p.status === 'PAID'
      );
      if (preExistingPaid) {
        throw new Error('Duplicate payment rejected: this application is already paid.');
      }

      const existingInvoice =
        initialPayments.find(
          (p) => p.applicationId === applicationId && p.status === 'PENDING'
        ) ??
        initialPayments.find(
          (p) => p.applicationId === applicationId && p.status === 'FAILED'
        );

      const provisionalInvoiceNo =
        existingInvoice?.invoiceNo || generateInvoiceNo(initialPayments, initialCycle);

      await simulatedDelay(140);

      const initiated = await simulatedPaymentGateway.initiate({
        invoiceNo: provisionalInvoiceNo,
        amount: initialProgram.applicationFee,
        currency: PAYMENT_CURRENCY,
        method,
        outcome,
      });

      const verified = await simulatedPaymentGateway.verify({
        gatewaySessionId: initiated.gatewaySessionId,
        transactionId: initiated.transactionId,
        outcome,
      });

      // Re-read storage right before commit to guard against concurrent duplicate writes
      const applications = getCollection<Application>(AAMS_STORAGE_KEYS.APPLICATIONS);
      const app = applications.find((a) => a.id === applicationId);
      if (!app) {
        throw new Error('Application not found.');
      }
      if (PAYMENT_LOCKED_STATUSES.includes(app.status)) {
        throw new Error('Duplicate payment rejected: application is already confirmed.');
      }
      if (!PAYMENT_ALLOWED_STATUSES.includes(app.status)) {
        throw new Error('Application status is no longer eligible for payment.');
      }

      const cycles = getCollection<AdmissionCycle>(AAMS_STORAGE_KEYS.CYCLES);
      const cycle = cycles.find((c) => c.id === app.cycleId) ?? null;
      const cycleCheck = isCycleOpenForApplication(cycle);
      if (!cycleCheck.open || !cycle) {
        throw new Error(cycleCheck.reason ?? 'Admission cycle is closed for payment.');
      }

      const programs = getCollection<Program>(AAMS_STORAGE_KEYS.PROGRAMS);
      const program = programs.find((p) => p.id === app.programId);
      if (!program) {
        throw new Error('Selected admission unit was not found.');
      }

      const applicants = getCollection<Applicant>(AAMS_STORAGE_KEYS.APPLICANTS);
      const applicant = applicants.find((a) => a.id === app.applicantId);
      if (!applicant) {
        throw new Error('Applicant record not found.');
      }

      const payments = getCollection<Payment>(AAMS_STORAGE_KEYS.PAYMENTS);
      const alreadyPaid = payments.find(
        (p) => p.applicationId === applicationId && p.status === 'PAID'
      );
      if (alreadyPaid) {
        throw new Error('Duplicate payment rejected: a paid payment already exists.');
      }

      // PROTOTYPE: Failed payment retries are not capped in Phase 1.
      const now = new Date().toISOString();
      const targetInvoice =
        payments.find(
          (p) => p.applicationId === applicationId && p.status === 'PENDING'
        ) ??
        payments.find(
          (p) => p.applicationId === applicationId && p.status === 'FAILED'
        );

      const attemptRecord: PaymentAttempt = {
        id: `att_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        method,
        transactionId: verified.transactionId,
        status: verified.verified ? 'PAID' : 'FAILED',
        amount: program.applicationFee,
        attemptedAt: now,
        failureReason: verified.verified ? undefined : verified.failureReason,
      };

      const invoiceNo =
        targetInvoice?.invoiceNo || generateInvoiceNo(payments, cycle);

      const updatedPayment: Payment = targetInvoice
        ? {
            ...targetInvoice,
            invoiceNo,
            amount: program.applicationFee,
            method,
            transactionId: verified.transactionId,
            status: verified.verified ? 'PAID' : 'FAILED',
            paidAt: verified.verified ? now : '',
            failureReason: verified.verified ? undefined : verified.failureReason,
            attempts: [attemptRecord, ...(targetInvoice.attempts ?? [])],
            updatedAt: now,
          }
        : {
            id: `pay_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            applicationId,
            applicantId: app.applicantId,
            invoiceNo,
            amount: program.applicationFee,
            method,
            transactionId: verified.transactionId,
            status: verified.verified ? 'PAID' : 'FAILED',
            paidAt: verified.verified ? now : '',
            failureReason: verified.verified ? undefined : verified.failureReason,
            attempts: [attemptRecord],
            createdAt: now,
            updatedAt: now,
          };

      const nextPayments = targetInvoice
        ? payments.map((p) => (p.id === targetInvoice.id ? updatedPayment : p))
        : [updatedPayment, ...payments];

      const updatedApp: Application = {
        ...app,
        status: verified.verified ? 'CONFIRMED' : 'PAYMENT_FAILED',
        updatedAt: now,
      };
      const nextApplications = applications.map((a) =>
        a.id === applicationId ? updatedApp : a
      );

      const notifications = getCollection<Notification>(AAMS_STORAGE_KEYS.NOTIFICATIONS);
      const notification: Notification = verified.verified
        ? {
            id: `notif_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            userId: applicant.userId,
            title: 'Payment received, application confirmed',
            message: `Payment of ${formatCurrencyBDT(program.applicationFee)} (Transaction ${verified.transactionId}) received for ${app.applicationNo}. Your application is now confirmed.`,
            isRead: false,
            createdAt: now,
          }
        : {
            id: `notif_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            userId: applicant.userId,
            title: 'Payment failed, please retry',
            message: `Payment attempt for ${app.applicationNo} (${invoiceNo}) failed: ${verified.failureReason ?? 'Transaction declined'}. Please retry before ${cycle.applicationEnd}.`,
            isRead: false,
            createdAt: now,
          };

      commitPaymentCollectionsAtomically([
        { key: AAMS_STORAGE_KEYS.PAYMENTS, value: nextPayments },
        { key: AAMS_STORAGE_KEYS.APPLICATIONS, value: nextApplications },
        { key: AAMS_STORAGE_KEYS.NOTIFICATIONS, value: [notification, ...notifications] },
      ]);

      return {
        payment: updatedPayment,
        application: updatedApp,
        outcome,
      };
    } finally {
      inFlightApplicationPayments.delete(applicationId);
    }
  },

  async getMyPayments(applicantId: string): Promise<Payment[]> {
    if (isApiMode()) {
      const res = await apiRequest<{ payments: Payment[] }>('/api/applicant/payments');
      return res.payments;
    }

    initializeSeedData();
    await simulatedDelay(70);
    assertApplicantOwnership(applicantId);

    const payments = getCollection<Payment>(AAMS_STORAGE_KEYS.PAYMENTS);
    return payments
      .filter((p) => p.applicantId === applicantId)
      .sort((a, b) => getPaymentTimestamp(b).localeCompare(getPaymentTimestamp(a)));
  },

  async getReceipt(paymentId: string): Promise<PaymentReceipt> {
    if (isApiMode()) {
      const res = await apiRequest<{ receipt: PaymentReceipt }>(
        `/api/payments/${encodeURIComponent(paymentId)}/receipt`
      );
      return res.receipt;
    }

    initializeSeedData();
    await simulatedDelay(70);

    const payments = getCollection<Payment>(AAMS_STORAGE_KEYS.PAYMENTS);
    const payment = payments.find((p) => p.id === paymentId);
    if (!payment) {
      throw new Error('Payment record not found.');
    }

    assertApplicantOwnership(payment.applicantId);

    if (payment.status !== 'PAID') {
      throw new Error('Payment receipt is only available for completed paid transactions.');
    }

    const applications = getCollection<Application>(AAMS_STORAGE_KEYS.APPLICATIONS);
    const application = applications.find((a) => a.id === payment.applicationId);
    if (!application) {
      throw new Error('Associated application not found.');
    }

    const programs = getCollection<Program>(AAMS_STORAGE_KEYS.PROGRAMS);
    const program = programs.find((p) => p.id === application.programId);

    const applicants = getCollection<Applicant>(AAMS_STORAGE_KEYS.APPLICANTS);
    const applicant = applicants.find((a) => a.id === payment.applicantId);
    const users = getCollection<User>(AAMS_STORAGE_KEYS.USERS);
    const user = applicant ? users.find((u) => u.id === applicant.userId) : undefined;

    return {
      paymentId: payment.id,
      invoiceNo: payment.invoiceNo || payment.id,
      transactionId: payment.transactionId,
      applicationNo: application.applicationNo,
      applicantName: user?.fullName ?? 'Applicant',
      applicantEmail: user?.email ?? '—',
      unitCode: program?.unitCode ?? '—',
      programName: program?.name ?? 'Admission Unit',
      amount: payment.amount,
      currency: PAYMENT_CURRENCY,
      method: payment.method,
      paidAt: payment.paidAt,
      status: 'PAID',
      simulatedNote: 'Simulated payment receipt (Phase 1 Prototype)',
    };
  },
};
