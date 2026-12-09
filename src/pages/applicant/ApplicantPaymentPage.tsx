import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, CheckCircle2, CreditCard, Printer, Receipt } from 'lucide-react';
import {
  formatCurrencyBDT,
  PAYMENT_PROCESSING_DELAY_MS,
  SIMULATED_PAYMENT_METHODS,
} from '../../data/paymentRules';
import type { PaymentAttempt, PaymentReceipt } from '../../data/types';
import {
  Alert,
  Breadcrumb,
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  InfoRow,
  LoadingState,
  Modal,
  RadioGroup,
  StatusBadge,
  Table,
  useToast,
  type TableColumn,
} from '../../components';
import { ApiError } from '../../lib/apiClient';
import { applicantProfileService } from '../../services/applicantProfileService';
import { applicationService } from '../../services/applicationService';
import { authService } from '../../services/authService';
import { cycleService } from '../../services/cycleService';
import type { SimulatedGatewayOutcome } from '../../services/paymentGateway';
import { paymentService, type PaymentSummary } from '../../services/paymentService';

function formatDateTime(iso?: string): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function ApplicantPaymentPage() {
  const toast = useToast();
  const mountedRef = useRef(true);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [summary, setSummary] = useState<PaymentSummary | null>(null);
  const [applicantPhone, setApplicantPhone] = useState<string>('');

  const [selectedMethod, setSelectedMethod] = useState<string>(SIMULATED_PAYMENT_METHODS[0]);
  // DEV-ONLY: Simulator outcome toggle for Phase 1 payment prototype.
  const [simOutcome, setSimOutcome] = useState<SimulatedGatewayOutcome>('SUCCESS');

  const [confirmOpen, setConfirmOpen] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [paymentBannerError, setPaymentBannerError] = useState<string | null>(null);

  const [receiptOpen, setReceiptOpen] = useState(false);
  const [receiptLoading, setReceiptLoading] = useState(false);
  const [receiptError, setReceiptError] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<PaymentReceipt | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      document.body.classList.remove('aams-printing-receipt');
    };
  }, []);

  const loadPage = useCallback(async () => {
    setLoading(true);
    setError(null);
    setPaymentBannerError(null);

    try {
      const [currentUser, activeCycle] = await Promise.all([
        authService.getCurrentUser(),
        cycleService.getActiveCycle(),
      ]);
      if (!mountedRef.current) return;
      if (!currentUser) {
        setError('Unable to load your user session.');
        setLoading(false);
        return;
      }

      const applicant = await applicantProfileService.getApplicantByUserId(currentUser.id);
      if (!mountedRef.current) return;
      setApplicantPhone(currentUser.phone || applicant?.guardianPhone || '');
      if (!applicant) {
        setSummary(null);
        setLoading(false);
        return;
      }

      // Note: applicationService remains on localStorage until B4 is wired.
      const app = activeCycle
        ? await applicationService.getMyApplication(applicant.id, activeCycle.id)
        : null;
      if (!mountedRef.current) return;
      if (!app) {
        setSummary(null);
        setLoading(false);
        return;
      }

      let currentSummary = await paymentService.getPaymentSummary(app.id);
      if (!mountedRef.current) return;

      // Transition DOCUMENTS_VERIFIED -> PAYMENT_PENDING automatically on opening checkout when cycle is open
      if (
        currentSummary.application.status === 'DOCUMENTS_VERIFIED' &&
        currentSummary.cycleOpen &&
        !currentSummary.paidPayment
      ) {
        await paymentService.startCheckout(app.id);
        currentSummary = await paymentService.getPaymentSummary(app.id);
        if (!mountedRef.current) return;
      }

      setSummary(currentSummary);
      setLoading(false);
    } catch (err) {
      if (mountedRef.current) {
        setError(err instanceof Error ? err.message : 'Unable to load payment details.');
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    void loadPage();
  }, [loadPage]);

  const handleConfirmPay = async () => {
    if (!summary || processing) return;
    setConfirmOpen(false);
    setProcessing(true);
    setPaymentBannerError(null);

    try {
      await new Promise((resolve) => setTimeout(resolve, PAYMENT_PROCESSING_DELAY_MS));
      const result = await paymentService.simulatePayment(summary.application.id, {
        method: selectedMethod,
        outcome: simOutcome,
      });
      if (!mountedRef.current) return;

      const updatedSummary = await paymentService.getPaymentSummary(summary.application.id);
      if (!mountedRef.current) return;
      setSummary(updatedSummary);

      if (result.outcome === 'SUCCESS') {
        toast.success('Payment received. Your application is confirmed.');
      } else {
        const reason =
          result.payment.failureReason ||
          'Simulated payment failed. Please review and try again.';
        setPaymentBannerError(reason);
        toast.error('Payment failed. Please retry.');
      }
    } catch (err) {
      if (mountedRef.current) {
        const msg =
          err instanceof ApiError
            ? (err.fieldErrors?.method ?? err.message)
            : err instanceof Error
              ? err.message
              : 'Unable to process payment.';
        setPaymentBannerError(msg);
        toast.error(msg);
        if (err instanceof ApiError && err.code === 'CONFLICT') {
          try {
            const refreshed = await paymentService.getPaymentSummary(summary.application.id);
            if (mountedRef.current) setSummary(refreshed);
          } catch {
            // Keep existing banner error if refresh fails
          }
        }
      }
    } finally {
      if (mountedRef.current) {
        setProcessing(false);
      }
    }
  };

  const handleOpenReceipt = async (paymentId: string) => {
    setReceiptOpen(true);
    setReceiptLoading(true);
    setReceiptError(null);
    setReceipt(null);
    try {
      const data = await paymentService.getReceipt(paymentId);
      if (!mountedRef.current) return;
      setReceipt(data);
      setReceiptLoading(false);
    } catch (err) {
      if (mountedRef.current) {
        setReceiptError(
          err instanceof Error ? err.message : 'Unable to generate payment receipt.'
        );
        setReceiptLoading(false);
      }
    }
  };

  const handlePrintReceipt = () => {
    document.body.classList.add('aams-printing-receipt');
    const cleanup = () => {
      document.body.classList.remove('aams-printing-receipt');
      window.removeEventListener('afterprint', cleanup);
    };
    window.addEventListener('afterprint', cleanup);
    window.print();
    window.setTimeout(cleanup, 800);
  };

  const historyColumns: TableColumn<PaymentAttempt>[] = useMemo(
    () => [
      {
        key: 'attemptedAt',
        header: 'Date',
        tabular: true,
        sortable: true,
        render: (row) => (
          <span className="text-xs text-cou-text-muted tabular-nums">
            {formatDateTime(row.attemptedAt)}
          </span>
        ),
      },
      {
        key: 'invoiceNo',
        header: 'Invoice',
        tabular: true,
        render: () => (
          <span className="font-medium text-cou-text-main tabular-nums">
            {summary?.activePayment?.invoiceNo || summary?.paidPayment?.invoiceNo || '—'}
          </span>
        ),
      },
      {
        key: 'transactionId',
        header: 'Transaction ID',
        tabular: true,
        render: (row) => (
          <span className="font-mono text-xs text-cou-text-main tabular-nums">
            {row.transactionId || '—'}
          </span>
        ),
      },
      {
        key: 'method',
        header: 'Method',
        hideOnTablet: true,
        render: (row) => <span className="text-xs text-cou-text-main">{row.method}</span>,
      },
      {
        key: 'amount',
        header: 'Amount',
        align: 'right',
        tabular: true,
        render: (row) => (
          <span className="font-semibold text-cou-text-main tabular-nums">
            {formatCurrencyBDT(row.amount)}
          </span>
        ),
      },
      {
        key: 'status',
        header: 'Status',
        render: (row) => <StatusBadge status={row.status} />,
      },
      {
        key: 'action',
        header: 'Receipt',
        align: 'right',
        render: (row) =>
          row.status === 'PAID' && summary?.paidPayment ? (
            <Button
              type="button"
              variant="secondary"
              onClick={() => void handleOpenReceipt(summary.paidPayment!.id)}
              className="!min-h-[32px] !px-2.5 !py-1 text-xs"
            >
              <Receipt className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Receipt</span>
            </Button>
          ) : (
            <span className="text-xs text-cou-text-muted">—</span>
          ),
      },
    ],
    [summary]
  );

  if (loading) {
    return <LoadingState rows={5} label="Loading payment details..." />;
  }

  if (error) {
    return <ErrorState message={error} onRetry={() => void loadPage()} />;
  }

  if (!summary) {
    return (
      <div className="mx-auto max-w-[1040px] space-y-6">
        <header className="space-y-1.5">
          <Breadcrumb
            items={[
              { label: 'Applicant', to: '/applicant/dashboard' },
              { label: 'Payment' },
            ]}
          />
          <h1 className="text-2xl font-bold tracking-tight text-cou-text-main">
            Application Fee Payment
          </h1>
        </header>

        <Card banner="Payment Locked">
          <EmptyState
            title="Start and verify your application first"
            description="Complete eligibility verification, submit your application form, and verify your documents before paying the application fee."
            action={
              <Link
                to="/applicant/eligibility"
                className="inline-flex min-h-[44px] md:min-h-[40px] items-center gap-2 rounded-[4px] bg-cou-blue px-4 py-2 text-sm font-semibold text-white hover:bg-cou-blue-dark"
              >
                <span>Go to Eligibility &amp; Application</span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>
            }
          />
        </Card>
      </div>
    );
  }

  if (summary.isEarlierThanVerified) {
    const isDraft = summary.application.status === 'DRAFT';
    const targetRoute = isDraft ? '/applicant/application' : '/applicant/documents';
    const targetLabel = isDraft ? 'Complete Application' : 'Go to Document Upload';

    return (
      <div className="mx-auto max-w-[1040px] space-y-6">
        <header className="space-y-1.5">
          <Breadcrumb
            items={[
              { label: 'Applicant', to: '/applicant/dashboard' },
              { label: 'Payment' },
            ]}
          />
          <h1 className="text-2xl font-bold tracking-tight text-cou-text-main">
            Application Fee Payment
          </h1>
          <p className="text-sm text-cou-text-muted">
            Application {summary.application.applicationNo} · {summary.program.name}
          </p>
        </header>

        <Card banner="Payment Locked">
          <EmptyState
            title="Document verification required before payment"
            description={
              isDraft
                ? 'Your application is still in Draft status. Submit your application and verify your photo and signature first.'
                : 'Your photo and signature must pass verification before fee payment is unlocked.'
            }
            action={
              <Link
                to={targetRoute}
                className="inline-flex min-h-[44px] md:min-h-[40px] items-center gap-2 rounded-[4px] bg-cou-blue px-4 py-2 text-sm font-semibold text-white hover:bg-cou-blue-dark"
              >
                <span>{targetLabel}</span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>
            }
          />
        </Card>
      </div>
    );
  }

  const displayPayment = summary.paidPayment ?? summary.activePayment;
  const showPaySection = !summary.isConfirmedOrLater;
  const canSubmitPay = showPaySection && summary.cycleOpen && !processing;

  return (
    <div className="mx-auto max-w-[1040px] space-y-6 pb-20 md:pb-0">
      <header className="space-y-1.5">
        <Breadcrumb
          items={[
            { label: 'Applicant', to: '/applicant/dashboard' },
            { label: 'Payment' },
          ]}
        />
        <h1 className="text-2xl font-bold tracking-tight text-cou-text-main">
          Application Fee Payment
        </h1>
        <p className="text-sm text-cou-text-muted tabular-nums">
          Review your fee invoice and complete simulated payment before {summary.cycle.applicationEnd}.
        </p>
      </header>

      {!summary.cycleOpen && showPaySection && (
        <Alert
          variant="error"
          title="Payment Window Closed"
          message={
            summary.cycleClosedReason ??
            'The admission cycle application window is closed. Fee payment is currently blocked.'
          }
        />
      )}

      {summary.isConfirmedOrLater && summary.paidPayment && (
        <Alert
          variant="success"
          title="Payment Confirmed"
          message={`Your payment of ${formatCurrencyBDT(summary.paidPayment.amount)} (Transaction ID: ${summary.paidPayment.transactionId}) has been received. Your application is confirmed and your Admit Card will be available soon.`}
        />
      )}

      {(paymentBannerError ||
        (summary.application.status === 'PAYMENT_FAILED' &&
          displayPayment?.failureReason)) &&
        showPaySection && (
          <Alert
            variant="error"
            title="Last Payment Attempt Failed"
            message={
              paymentBannerError ||
              displayPayment?.failureReason ||
              'The payment could not be completed. Please try again.'
            }
          />
        )}

      {/* Payment Summary Card */}
      <Card banner="Payment Summary">
        <dl>
          <InfoRow label="Application No" value={summary.application.applicationNo} />
          <InfoRow
            label="Selected Unit"
            value={`${summary.program.name} (Unit ${summary.program.unitCode})`}
            tabular={false}
          />
          <InfoRow
            label="Application Fee"
            value={
              <span className="text-base font-bold text-cou-text-main tabular-nums">
                {formatCurrencyBDT(summary.feeAmount)}
              </span>
            }
          />
          <InfoRow
            label="Invoice No"
            value={displayPayment?.invoiceNo || 'Pending generation'}
          />
          {displayPayment?.transactionId && (
            <InfoRow label="Transaction ID" value={displayPayment.transactionId} />
          )}
          <InfoRow
            label="Payment Status"
            value={
              <StatusBadge
                status={
                  displayPayment?.status ??
                  (summary.application.status === 'PAYMENT_FAILED'
                    ? 'FAILED'
                    : 'PENDING')
                }
              />
            }
            tabular={false}
          />
          <InfoRow
            label="Payment Deadline"
            value={`Before ${summary.cycle.applicationEnd}`}
          />
        </dl>

        {summary.isConfirmedOrLater && summary.paidPayment && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-cou-border pt-4">
            <div className="flex items-center gap-2 text-xs font-medium text-cou-green-dark">
              <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>Paid on {formatDateTime(summary.paidPayment.paidAt)}</span>
            </div>
            <Button
              type="button"
              variant="primary-blue"
              onClick={() => void handleOpenReceipt(summary.paidPayment!.id)}
              className="w-full sm:w-auto"
            >
              <Receipt className="h-4 w-4" aria-hidden="true" />
              <span>Download Receipt</span>
            </Button>
          </div>
        )}
      </Card>

      {/* Pay Application Fee Card */}
      {showPaySection && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12 lg:items-start">
          <Card banner="Pay Application Fee" className="lg:col-span-8">
            <div className="space-y-5">
              <RadioGroup
                label="Choose Payment Method"
                name="simulated-payment-method"
                required
                disabled={!canSubmitPay}
                value={selectedMethod}
                onChange={setSelectedMethod}
                options={SIMULATED_PAYMENT_METHODS.map((method) => ({
                  value: method,
                  label: method,
                  description:
                    method === 'Mobile Banking (simulated)'
                      ? 'Instant simulated wallet checkout (bKash / Nagad prototype)'
                      : method === 'Card (simulated)'
                        ? 'Simulated Visa / Mastercard online debit or credit transaction'
                        : 'Simulated online bank transfer gateway',
                }))}
              />

              <div className="rounded-[4px] border border-cou-border bg-cou-bg-page p-4 space-y-2">
                <h3 className="text-xs font-bold uppercase tracking-wide text-cou-text-muted">
                  Fee Breakdown
                </h3>
                <div className="flex items-center justify-between text-sm text-cou-text-main">
                  <span>
                    Unit {summary.program.unitCode} Application Fee
                  </span>
                  <span className="font-medium tabular-nums">
                    {formatCurrencyBDT(summary.feeAmount)}
                  </span>
                </div>
                <div className="flex items-center justify-between text-sm text-cou-text-muted">
                  <span>Gateway Processing Charge</span>
                  <span className="tabular-nums">{formatCurrencyBDT(0)}</span>
                </div>
                <div className="flex items-center justify-between border-t border-cou-border pt-2 text-base font-bold text-cou-text-main">
                  <span>Total Payable</span>
                  <span className="tabular-nums">{formatCurrencyBDT(summary.feeAmount)}</span>
                </div>
              </div>

              {processing && (
                <div
                  role="status"
                  aria-live="polite"
                  className="flex items-center gap-3 rounded-[4px] border border-[#BAE6FD] bg-cou-blue-light px-4 py-3 text-sm font-medium text-cou-blue-dark"
                >
                  <span
                    aria-hidden="true"
                    className="h-4 w-4 animate-spin rounded-full border-2 border-cou-blue-dark border-t-transparent"
                  />
                  <span>Processing payment via {selectedMethod}... Please wait.</span>
                </div>
              )}

              <div className="hidden md:flex items-center justify-between gap-3 border-t border-cou-border pt-4">
                <p className="text-xs text-cou-text-muted">
                  Simulated Phase 1 checkout. No real financial charge is made.
                </p>
                <Button
                  type="button"
                  variant="apply-green"
                  disabled={!canSubmitPay}
                  loading={processing}
                  onClick={() => setConfirmOpen(true)}
                >
                  <CreditCard className="h-4 w-4" aria-hidden="true" />
                  <span>
                    {processing
                      ? 'Processing payment...'
                      : `Pay Now (${formatCurrencyBDT(summary.feeAmount)})`}
                  </span>
                </Button>
              </div>
            </div>
          </Card>

          {/* DEV-ONLY: Simulator Outcome Box */}
          <Card title="DEV-ONLY: Payment Outcome Simulator" className="lg:col-span-4">
            <div className="space-y-3">
              <p className="text-xs text-cou-text-muted">
                DEV-ONLY prototype control. Choose whether the simulated payment gateway will
                approve or decline this attempt.
              </p>
              <RadioGroup
                label="Simulated Gateway Result"
                name="dev-payment-outcome"
                disabled={processing}
                value={simOutcome}
                onChange={(val) => setSimOutcome(val as SimulatedGatewayOutcome)}
                options={[
                  {
                    value: 'SUCCESS',
                    label: 'SUCCESS (Approve Payment)',
                    description: 'Marks invoice PAID and confirms application.',
                  },
                  {
                    value: 'FAILURE',
                    label: 'FAILURE (Decline Payment)',
                    description: 'Marks invoice FAILED so you can test retry.',
                  },
                ]}
              />
            </div>
          </Card>
        </div>
      )}

      {/* Payment History Table */}
      <Card banner="Payment History">
        <Table
          caption="Application fee payment attempts"
          columns={historyColumns}
          rows={summary.attempts}
          rowKey={(row) => row.id}
          pagination
          pageSize={5}
          emptyTitle="No payment attempts recorded yet"
          emptyDescription="Your simulated or manually verified payment attempts will appear here."
        />
      </Card>

      {/* Sticky mobile Pay Now bar (<768px) */}
      {showPaySection && (
        <div className="fixed inset-x-0 bottom-0 z-30 border-t border-cou-border bg-white px-4 py-3 shadow-lg md:hidden">
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="text-[11px] font-medium text-cou-text-muted">Total Payable</p>
              <p className="text-base font-bold text-cou-text-main tabular-nums">
                {formatCurrencyBDT(summary.feeAmount)}
              </p>
            </div>
            <Button
              type="button"
              variant="apply-green"
              disabled={!canSubmitPay}
              loading={processing}
              onClick={() => setConfirmOpen(true)}
              className="min-h-[44px] flex-1 max-w-[220px]"
            >
              <CreditCard className="h-4 w-4" aria-hidden="true" />
              <span>{processing ? 'Processing...' : 'Pay Now'}</span>
            </Button>
          </div>
        </div>
      )}

      {/* Confirm Payment Dialog */}
      <ConfirmDialog
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        onConfirm={handleConfirmPay}
        title="Confirm Simulated Fee Payment"
        message={`Proceed to pay ${formatCurrencyBDT(summary.feeAmount)} for ${summary.application.applicationNo} using ${selectedMethod}?`}
        confirmLabel={`Pay ${formatCurrencyBDT(summary.feeAmount)}`}
        cancelLabel="Cancel"
        variant="primary"
        loading={processing}
      />

      {/* Printable Receipt Modal */}
      <Modal
        open={receiptOpen}
        onClose={() => setReceiptOpen(false)}
        title="Simulated Payment Receipt"
        size="lg"
        footer={
          <div className="aams-no-print flex w-full flex-wrap items-center justify-end gap-2.5">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setReceiptOpen(false)}
              className="w-full sm:w-auto"
            >
              Close
            </Button>
            {receipt && !receiptLoading && (
              <a
                href={`/payment-receipt.html?${new URLSearchParams({
                  cycle: summary.cycle.name,
                  receiptNo: receipt.invoiceNo,
                  date: new Date(receipt.paidAt).toLocaleDateString('en-US', {
                    day: '2-digit',
                    month: 'long',
                    year: 'numeric',
                  }),
                  name: receipt.applicantName,
                  unit: receipt.unitCode,
                  roll: receipt.applicationNo,
                  mobile: applicantPhone || '—',
                  transactionId: receipt.transactionId,
                  method: receipt.method,
                  paidAt: formatDateTime(receipt.paidAt),
                  description: `Application Fee - Unit ${receipt.unitCode}`,
                  fee: String(receipt.amount),
                  serviceCharge: '0',
                  status: receipt.status,
                }).toString()}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-[40px] w-full sm:w-auto items-center justify-center gap-2 rounded-[4px] border border-cou-border bg-white px-4 py-2 text-sm font-semibold text-cou-text-main hover:bg-cou-bg-muted"
              >
                <Receipt className="h-4 w-4 text-cou-blue" aria-hidden="true" />
                <span>A4 Print Sheet</span>
              </a>
            )}
            <Button
              type="button"
              variant="primary-blue"
              disabled={!receipt || receiptLoading}
              onClick={handlePrintReceipt}
              className="w-full sm:w-auto"
            >
              <Printer className="h-4 w-4" aria-hidden="true" />
              <span>Print / Save as PDF</span>
            </Button>
          </div>
        }
      >
        {receiptLoading ? (
          <LoadingState rows={4} label="Preparing simulated payment receipt..." />
        ) : receiptError ? (
          <ErrorState
            message={receiptError}
            onRetry={() => {
              if (summary.paidPayment) {
                void handleOpenReceipt(summary.paidPayment.id);
              }
            }}
          />
        ) : receipt ? (
          <div className="aams-print-receipt-root space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-cou-border pb-4">
              <div>
                <p className="text-xs font-bold uppercase tracking-wider text-cou-blue">
                  Automated Admission Management System (AAMS)
                </p>
                <h3 className="text-lg font-bold text-cou-text-main">
                  Admission Fee Payment Receipt
                </h3>
                <p className="mt-0.5 text-xs text-cou-text-muted">
                  {receipt.simulatedNote}
                </p>
              </div>
              <StatusBadge status={receipt.status} />
            </div>

            <Alert
              variant="info"
              title="Simulated payment receipt"
              message="This receipt confirms a simulated Phase 1 prototype payment transaction recorded in the local admission portal."
            />

            <dl className="rounded-[4px] border border-cou-border bg-white px-4 py-2">
              <InfoRow label="Invoice No" value={receipt.invoiceNo} />
              <InfoRow label="Transaction ID" value={receipt.transactionId} />
              <InfoRow label="Application No" value={receipt.applicationNo} />
              <InfoRow label="Applicant Name" value={receipt.applicantName} tabular={false} />
              <InfoRow label="Email" value={receipt.applicantEmail} tabular={false} />
              <InfoRow
                label="Admission Unit"
                value={`${receipt.programName} (Unit ${receipt.unitCode})`}
                tabular={false}
              />
              <InfoRow label="Payment Method" value={receipt.method} tabular={false} />
              <InfoRow
                label="Paid Amount"
                value={
                  <span className="font-bold text-cou-text-main tabular-nums">
                    {formatCurrencyBDT(receipt.amount)}
                  </span>
                }
              />
              <InfoRow label="Paid At" value={formatDateTime(receipt.paidAt)} />
            </dl>
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
