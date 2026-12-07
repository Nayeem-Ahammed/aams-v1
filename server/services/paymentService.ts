import crypto from 'node:crypto';
import {
  formatCurrencyBDT,
  generateGatewayTransactionId,
  INVOICE_NO_PREFIX,
  isSimulatedPaymentMethod,
  PAYMENT_ALLOWED_STATUSES,
  PAYMENT_CURRENCY,
  PAYMENT_LOCKED_STATUSES,
} from '../../src/data/paymentRules.ts';
import type {
  AdmissionCycle,
  Applicant,
  Application,
  Notification,
  Payment,
  PaymentAttempt,
  PaymentReceipt,
  PublicProgram,
  PublicUser,
} from '../../src/data/types.ts';
import { isCycleOpenForApplication } from '../../src/services/applicationService.ts';
import type { AppEnv } from '../config/env.ts';
import type { AuthenticatedRequestUser } from '../middleware/auth.ts';
import {
  toPublicUser,
  type InvoiceCounterRecord,
  type ServerRepositories,
} from '../repositories/index.ts';
import { badRequest, conflict, forbidden, notFound } from '../utils/AppError.ts';
import { withTransactionLock } from '../utils/mutex.ts';
import { serverPaymentGateway, type ServerGatewayOutcome } from './paymentGateway.ts';
import { toPublicProgram } from './programService.ts';

const inFlightApplicationPayments = new Set<string>();

function getPaymentTimestamp(payment: Payment): string {
  return payment.updatedAt || payment.paidAt || payment.createdAt || '';
}

export function flattenPaymentAttempts(payments: Payment[]): PaymentAttempt[] {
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

export function generateUniqueTransactionId(existingPayments: Payment[]): string {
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

  let candidate = generateGatewayTransactionId();
  while (used.has(candidate)) {
    candidate = generateGatewayTransactionId();
  }
  return candidate;
}

async function allocateNextInvoiceNo(
  repos: ServerRepositories,
  existingPayments: Payment[],
  cycle?: AdmissionCycle | null
): Promise<string> {
  const yearMatch =
    cycle?.applicationStart.match(/^(\d{4})/) ?? cycle?.academicYear.match(/^(\d{4})/);
  const year = yearMatch ? yearMatch[1] : String(new Date().getFullYear());
  const prefix = `${INVOICE_NO_PREFIX}-${year}-`;

  let maxFromPayments = 0;
  const used = new Set<string>();
  for (const payment of existingPayments) {
    if (!payment.invoiceNo) continue;
    used.add(payment.invoiceNo);
    if (payment.invoiceNo.startsWith(prefix)) {
      const parsed = Number.parseInt(payment.invoiceNo.slice(prefix.length), 10);
      if (!Number.isNaN(parsed) && parsed > maxFromPayments) {
        maxFromPayments = parsed;
      }
    }
  }

  const counterId = `inv_${year}`;
  const existingCounter = await repos.invoiceCounters.getById(counterId);
  let nextSeq = Math.max(existingCounter?.lastSeq ?? 0, maxFromPayments) + 1;
  let candidate = `${prefix}${String(nextSeq).padStart(6, '0')}`;
  while (used.has(candidate)) {
    nextSeq += 1;
    candidate = `${prefix}${String(nextSeq).padStart(6, '0')}`;
  }

  const updatedCounter: InvoiceCounterRecord = {
    id: counterId,
    year,
    lastSeq: nextSeq,
  };
  if (existingCounter) {
    await repos.invoiceCounters.update(counterId, updatedCounter);
  } else {
    await repos.invoiceCounters.insert(updatedCounter);
  }

  return candidate;
}

export interface ServerPaymentSummary {
  application: Application;
  program: PublicProgram;
  cycle: AdmissionCycle;
  existingPayment: Payment | null;
  canPay: boolean;
  blockReason: string | null;
  applicant: Applicant;
  user: PublicUser;
  feeAmount: number;
  currency: typeof PAYMENT_CURRENCY;
  cycleOpen: boolean;
  cycleClosedReason?: string;
  canStartOrPay: boolean;
  isConfirmedOrLater: boolean;
  isEarlierThanVerified: boolean;
  activePayment: Payment | null;
  paidPayment: Payment | null;
  attempts: PaymentAttempt[];
}

export const serverPaymentService = {
  async getPaymentSummary(
    repos: ServerRepositories,
    applicationId: string,
    actor: AuthenticatedRequestUser
  ): Promise<ServerPaymentSummary> {
    const application = await repos.applications.getById(applicationId);
    if (!application) {
      throw notFound('Application not found.');
    }

    if (actor.role !== 'ADMIN' && application.applicantId !== actor.applicantId) {
      throw forbidden('Access denied: you can only view payment details for your own application.');
    }

    const [program, cycle, applicant, allPayments] = await Promise.all([
      repos.programs.getById(application.programId),
      repos.cycles.getById(application.cycleId),
      repos.applicants.getById(application.applicantId),
      repos.payments.find((p) => p.applicationId === applicationId),
    ]);

    if (!program) {
      throw notFound('Selected admission unit was not found.');
    }
    if (!cycle) {
      throw notFound('Admission cycle not found.');
    }
    if (!applicant) {
      throw notFound('Applicant record not found.');
    }

    const user = await repos.users.getById(applicant.userId);
    if (!user) {
      throw notFound('Applicant user account not found.');
    }

    const appPayments = [...allPayments].sort((a, b) =>
      getPaymentTimestamp(b).localeCompare(getPaymentTimestamp(a))
    );
    const paidPayment = appPayments.find((p) => p.status === 'PAID') ?? null;
    const activePayment = paidPayment ?? appPayments[0] ?? null;

    const cycleWindow = isCycleOpenForApplication(cycle);
    const isConfirmedOrLater = PAYMENT_LOCKED_STATUSES.includes(application.status);
    const isAllowedStatus = PAYMENT_ALLOWED_STATUSES.includes(application.status);
    const isEarlierThanVerified = !isConfirmedOrLater && !isAllowedStatus;
    const canPay = isAllowedStatus && cycleWindow.open && !paidPayment;

    let blockReason: string | null = null;
    if (paidPayment || isConfirmedOrLater) {
      blockReason = 'Application payment is already confirmed.';
    } else if (!isAllowedStatus) {
      blockReason = 'Documents must be verified before starting application fee payment.';
    } else if (!cycleWindow.open) {
      blockReason = cycleWindow.reason ?? 'Admission cycle is closed for payment.';
    }

    return {
      application,
      program: toPublicProgram(program),
      cycle,
      existingPayment: activePayment,
      canPay,
      blockReason,
      applicant,
      user: toPublicUser(user),
      feeAmount: program.applicationFee,
      currency: PAYMENT_CURRENCY,
      cycleOpen: cycleWindow.open,
      cycleClosedReason: cycleWindow.reason,
      canStartOrPay: canPay,
      isConfirmedOrLater,
      isEarlierThanVerified,
      activePayment,
      paidPayment,
      attempts: flattenPaymentAttempts(appPayments),
    };
  },

  async startCheckout(
    repos: ServerRepositories,
    applicationId: string,
    actor: AuthenticatedRequestUser
  ): Promise<{ payment: Payment; application: Application; created: boolean }> {
    return withTransactionLock(`payment:app:${applicationId}`, async () => {
      return repos.store.withSnapshotRollback(
        ['payments', 'applications', 'notifications', 'invoiceCounters'],
        async () => {
          const app = await repos.applications.getById(applicationId);
          if (!app) {
            throw notFound('Application not found.');
          }
          if (app.applicantId !== actor.applicantId) {
            throw forbidden('Access denied: you can only pay for your own application.');
          }

          if (PAYMENT_LOCKED_STATUSES.includes(app.status)) {
            throw conflict('Application payment is already confirmed.');
          }
          if (!PAYMENT_ALLOWED_STATUSES.includes(app.status)) {
            throw conflict('Documents must be verified before starting application fee payment.');
          }

          const cycle = await repos.cycles.getById(app.cycleId);
          const windowCheck = isCycleOpenForApplication(cycle);
          if (!windowCheck.open || !cycle) {
            throw badRequest(
              windowCheck.reason ?? 'Admission cycle is closed for payment.',
              'CYCLE_CLOSED'
            );
          }

          const program = await repos.programs.getById(app.programId);
          if (!program) {
            throw notFound('Selected admission unit was not found.');
          }

          const applicant = await repos.applicants.getById(app.applicantId);
          if (!applicant) {
            throw notFound('Applicant record not found.');
          }

          const allPayments = await repos.payments.list();
          const existingForApp = allPayments.filter((p) => p.applicationId === applicationId);
          const existingPaid = existingForApp.find((p) => p.status === 'PAID');
          if (existingPaid) {
            throw conflict('A paid payment already exists for this application.');
          }

          const now = new Date().toISOString();
          const existingPending = existingForApp.find((p) => p.status === 'PENDING');
          if (existingPending) {
            const savedPayment =
              existingPending.amount !== program.applicationFee
                ? await repos.payments.update(existingPending.id, {
                    amount: program.applicationFee,
                    updatedAt: now,
                  })
                : existingPending;

            const savedApp =
              app.status !== 'PAYMENT_PENDING'
                ? await repos.applications.update(applicationId, {
                    status: 'PAYMENT_PENDING',
                    updatedAt: now,
                  })
                : app;

            return { payment: savedPayment, application: savedApp, created: false };
          }

          // Reuse an existing FAILED invoice so retry does not create duplicate invoices
          const existingFailed = existingForApp.find((p) => p.status === 'FAILED');
          if (existingFailed) {
            const savedPayment = await repos.payments.update(existingFailed.id, {
              amount: program.applicationFee,
              status: 'PENDING',
              failureReason: undefined,
              updatedAt: now,
            });
            const savedApp = await repos.applications.update(applicationId, {
              status: 'PAYMENT_PENDING',
              updatedAt: now,
            });
            return { payment: savedPayment, application: savedApp, created: false };
          }

          const invoiceNo = await allocateNextInvoiceNo(repos, allPayments, cycle);
          const newPayment: Payment = {
            id: `pay_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`,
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

          const savedPayment = await repos.payments.insert(newPayment);
          const savedApp = await repos.applications.update(applicationId, {
            status: 'PAYMENT_PENDING',
            updatedAt: now,
          });

          const invoiceNotification: Notification = {
            id: `notif_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`,
            userId: applicant.userId,
            title: 'Payment invoice generated',
            message: `Invoice ${invoiceNo} for ${formatCurrencyBDT(program.applicationFee)} (Unit ${program.unitCode}) has been generated for application ${app.applicationNo}.`,
            isRead: false,
            createdAt: now,
          };
          await repos.notifications.insert(invoiceNotification);

          return { payment: savedPayment, application: savedApp, created: true };
        }
      );
    });
  },

  async payApplicationFee(
    repos: ServerRepositories,
    appEnv: AppEnv,
    applicationId: string,
    actor: AuthenticatedRequestUser,
    input: { method: string; outcome?: ServerGatewayOutcome }
  ): Promise<{
    payment: Payment;
    application: Application;
    outcome: ServerGatewayOutcome;
  }> {
    const method = input.method?.trim();
    if (!method || !isSimulatedPaymentMethod(method)) {
      throw badRequest('Please choose a valid payment method.', 'VALIDATION_ERROR', {
        method: 'Please choose a valid simulated payment method.',
      });
    }

    if (inFlightApplicationPayments.has(applicationId)) {
      throw conflict('A payment is already in progress for this application.');
    }

    inFlightApplicationPayments.add(applicationId);
    try {
      return await withTransactionLock(`payment:app:${applicationId}`, async () => {
        // Pre-check before calling simulated payment gateway
        const initialApp = await repos.applications.getById(applicationId);
        if (!initialApp) {
          throw notFound('Application not found.');
        }
        if (initialApp.applicantId !== actor.applicantId) {
          throw forbidden('Access denied: you can only pay for your own application.');
        }
        if (PAYMENT_LOCKED_STATUSES.includes(initialApp.status)) {
          throw conflict('Application payment is already confirmed.');
        }
        if (!PAYMENT_ALLOWED_STATUSES.includes(initialApp.status)) {
          throw conflict('Documents must be verified before completing application fee payment.');
        }

        const initialCycle = await repos.cycles.getById(initialApp.cycleId);
        const initialCycleCheck = isCycleOpenForApplication(initialCycle);
        if (!initialCycleCheck.open || !initialCycle) {
          throw badRequest(
            initialCycleCheck.reason ?? 'Admission cycle is closed for payment.',
            'CYCLE_CLOSED'
          );
        }

        const initialProgram = await repos.programs.getById(initialApp.programId);
        if (!initialProgram) {
          throw notFound('Selected admission unit was not found.');
        }

        const initialPayments = await repos.payments.list();
        const preExistingPaid = initialPayments.find(
          (p) => p.applicationId === applicationId && p.status === 'PAID'
        );
        if (preExistingPaid) {
          throw conflict('Duplicate payment rejected: this application is already paid.');
        }

        const existingInvoice =
          initialPayments.find(
            (p) => p.applicationId === applicationId && p.status === 'PENDING'
          ) ??
          initialPayments.find(
            (p) => p.applicationId === applicationId && p.status === 'FAILED'
          );

        const initiated = await serverPaymentGateway.initiate(
          {
            invoiceNo: existingInvoice?.invoiceNo || 'PENDING',
            amount: initialProgram.applicationFee,
            currency: PAYMENT_CURRENCY,
            method,
            outcome: input.outcome,
          },
          appEnv
        );

        const verified = await serverPaymentGateway.verify(
          {
            gatewaySessionId: initiated.gatewaySessionId,
            transactionId: initiated.transactionId,
            outcome: initiated.outcome,
          },
          appEnv
        );

        return repos.store.withSnapshotRollback(
          ['payments', 'applications', 'notifications', 'invoiceCounters'],
          async () => {
            // Final re-check of status and existing PAID payment immediately before commit
            const app = await repos.applications.getById(applicationId);
            if (!app) {
              throw notFound('Application not found.');
            }
            if (app.applicantId !== actor.applicantId) {
              throw forbidden('Access denied: you can only pay for your own application.');
            }
            if (PAYMENT_LOCKED_STATUSES.includes(app.status)) {
              throw conflict('Duplicate payment rejected: application is already confirmed.');
            }
            if (!PAYMENT_ALLOWED_STATUSES.includes(app.status)) {
              throw conflict('Application status is no longer eligible for payment.');
            }

            const cycle = await repos.cycles.getById(app.cycleId);
            const cycleCheck = isCycleOpenForApplication(cycle);
            if (!cycleCheck.open || !cycle) {
              throw badRequest(
                cycleCheck.reason ?? 'Admission cycle is closed for payment.',
                'CYCLE_CLOSED'
              );
            }

            const program = await repos.programs.getById(app.programId);
            if (!program) {
              throw notFound('Selected admission unit was not found.');
            }

            const applicant = await repos.applicants.getById(app.applicantId);
            if (!applicant) {
              throw notFound('Applicant record not found.');
            }

            const allPayments = await repos.payments.list();
            const alreadyPaid = allPayments.find(
              (p) => p.applicationId === applicationId && p.status === 'PAID'
            );
            if (alreadyPaid) {
              throw conflict('Duplicate payment rejected: a paid payment already exists.');
            }

            // PROTOTYPE: Failed payment retries are unlimited (no attempt cap) on the same invoice.
            const now = new Date().toISOString();
            const targetInvoice =
              allPayments.find(
                (p) => p.applicationId === applicationId && p.status === 'PENDING'
              ) ??
              allPayments.find(
                (p) => p.applicationId === applicationId && p.status === 'FAILED'
              );

            const uniqueTransactionId = generateUniqueTransactionId(allPayments);
            const invoiceNo =
              targetInvoice?.invoiceNo || (await allocateNextInvoiceNo(repos, allPayments, cycle));

            const attemptRecord: PaymentAttempt = {
              id: `att_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`,
              method,
              transactionId: uniqueTransactionId,
              status: verified.verified ? 'PAID' : 'FAILED',
              amount: program.applicationFee,
              attemptedAt: now,
              failureReason: verified.verified ? undefined : verified.failureReason,
            };

            let savedPayment: Payment;
            if (targetInvoice) {
              savedPayment = await repos.payments.update(targetInvoice.id, {
                invoiceNo,
                amount: program.applicationFee,
                method,
                transactionId: uniqueTransactionId,
                status: verified.verified ? 'PAID' : 'FAILED',
                paidAt: verified.verified ? now : '',
                failureReason: verified.verified ? undefined : verified.failureReason,
                attempts: [attemptRecord, ...(targetInvoice.attempts ?? [])],
                updatedAt: now,
              });
            } else {
              savedPayment = await repos.payments.insert({
                id: `pay_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`,
                applicationId,
                applicantId: app.applicantId,
                invoiceNo,
                amount: program.applicationFee,
                method,
                transactionId: uniqueTransactionId,
                status: verified.verified ? 'PAID' : 'FAILED',
                paidAt: verified.verified ? now : '',
                failureReason: verified.verified ? undefined : verified.failureReason,
                attempts: [attemptRecord],
                createdAt: now,
                updatedAt: now,
              });
            }

            // CONFIRMED records payment verification only (never creates roll number, admit card, or seat).
            const savedApp = await repos.applications.update(applicationId, {
              status: verified.verified ? 'CONFIRMED' : 'PAYMENT_FAILED',
              updatedAt: now,
            });

            const notification: Notification = verified.verified
              ? {
                  id: `notif_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`,
                  userId: applicant.userId,
                  title: 'Payment received, application confirmed',
                  message: `Payment of ${formatCurrencyBDT(program.applicationFee)} (Transaction ${uniqueTransactionId}) received for ${app.applicationNo}. Your application is now confirmed.`,
                  isRead: false,
                  createdAt: now,
                }
              : {
                  id: `notif_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`,
                  userId: applicant.userId,
                  title: 'Payment failed, please retry',
                  message: `Payment attempt for ${app.applicationNo} (${invoiceNo}) failed: ${verified.failureReason ?? 'Transaction declined'}. Please retry before ${cycle.applicationEnd}.`,
                  isRead: false,
                  createdAt: now,
                };
            await repos.notifications.insert(notification);

            return {
              payment: savedPayment,
              application: savedApp,
              outcome: initiated.outcome,
            };
          }
        );
      });
    } finally {
      inFlightApplicationPayments.delete(applicationId);
    }
  },

  async getMyPayments(
    repos: ServerRepositories,
    applicantId: string
  ): Promise<{ payments: Payment[]; attempts: PaymentAttempt[] }> {
    const payments = await repos.payments.find((p) => p.applicantId === applicantId);
    const sorted = [...payments].sort((a, b) =>
      getPaymentTimestamp(b).localeCompare(getPaymentTimestamp(a))
    );
    return {
      payments: sorted,
      attempts: flattenPaymentAttempts(sorted),
    };
  },

  async getReceipt(
    repos: ServerRepositories,
    paymentId: string,
    actor: AuthenticatedRequestUser
  ): Promise<PaymentReceipt> {
    const payment = await repos.payments.getById(paymentId);
    if (!payment) {
      throw notFound('Payment record not found.');
    }

    if (actor.role !== 'ADMIN' && payment.applicantId !== actor.applicantId) {
      throw forbidden('Access denied: you can only view receipts for your own payments.');
    }

    if (payment.status !== 'PAID') {
      throw conflict('Payment receipt is only available for completed paid transactions.');
    }

    const application = await repos.applications.getById(payment.applicationId);
    if (!application) {
      throw notFound('Associated application not found.');
    }

    const [program, applicant] = await Promise.all([
      repos.programs.getById(application.programId),
      repos.applicants.getById(payment.applicantId),
    ]);
    const user = applicant ? await repos.users.getById(applicant.userId) : null;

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
      simulatedNote: 'Simulated payment receipt',
    };
  },
};
