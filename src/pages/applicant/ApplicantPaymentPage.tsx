import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  ArrowRight,
  CheckCircle2,
  CreditCard,
  Download,
  Receipt,
  User as UserIcon,
} from 'lucide-react';
import {
  formatCurrencyBDT,
  PAYMENT_PROCESSING_DELAY_MS,
  SIMULATED_PAYMENT_METHODS,
} from '../../data/paymentRules';
import type { Application, PaymentAttempt, PaymentReceipt, Program } from '../../data/types';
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
import { documentService } from '../../services/documentService';
import type { SimulatedGatewayOutcome } from '../../services/paymentGateway';
import { paymentService, type PaymentSummary } from '../../services/paymentService';
import { programService } from '../../services/programService';
import { downloadPaymentReceiptPdf } from '../../utils/paymentReceiptPdf';

const COU_LOGO_URL = '/assets/aistudio/cou-logo_1054cf99.png';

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

function formatReceiptDate(iso?: string): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleDateString('en-US', {
    day: '2-digit',
    month: 'long',
    year: 'numeric',
  });
}

function formatAmountNumber(value: number): string {
  const safe = Number.isFinite(value) ? value : 0;
  return safe.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function integerToWords(n: number): string {
  const ones = [
    '',
    'One',
    'Two',
    'Three',
    'Four',
    'Five',
    'Six',
    'Seven',
    'Eight',
    'Nine',
    'Ten',
    'Eleven',
    'Twelve',
    'Thirteen',
    'Fourteen',
    'Fifteen',
    'Sixteen',
    'Seventeen',
    'Eighteen',
    'Nineteen',
  ];
  const tens = [
    '',
    '',
    'Twenty',
    'Thirty',
    'Forty',
    'Fifty',
    'Sixty',
    'Seventy',
    'Eighty',
    'Ninety',
  ];

  const belowThousand = (num: number): string => {
    const parts: string[] = [];
    let rem = num;
    if (rem >= 100) {
      parts.push(`${ones[Math.floor(rem / 100)]} Hundred`);
      rem %= 100;
    }
    if (rem >= 20) {
      parts.push(tens[Math.floor(rem / 10)]);
      if (rem % 10 > 0) parts.push(ones[rem % 10]);
    } else if (rem > 0) {
      parts.push(ones[rem]);
    }
    return parts.join(' ');
  };

  if (n === 0) return 'Zero';
  const scales = ['', 'Thousand', 'Million', 'Billion'];
  const words: string[] = [];
  let scaleIdx = 0;
  let rem = Math.floor(Math.abs(n));

  while (rem > 0) {
    const chunk = rem % 1000;
    if (chunk > 0) {
      const chunkWords = belowThousand(chunk);
      words.unshift(scales[scaleIdx] ? `${chunkWords} ${scales[scaleIdx]}` : chunkWords);
    }
    rem = Math.floor(rem / 1000);
    scaleIdx += 1;
  }
  return words.join(' ');
}

function amountToWordsBDT(total: number): string {
  const safe = Number.isFinite(total) && total >= 0 ? total : 0;
  const whole = Math.floor(safe);
  const paisa = Math.round((safe - whole) * 100);
  if (paisa > 0) {
    return `${integerToWords(whole)} Taka and ${integerToWords(paisa)} Paisa Only`;
  }
  return `${integerToWords(whole)} Taka Only`;
}

export function ApplicantPaymentPage() {
  const toast = useToast();
  const mountedRef = useRef(true);
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedAppId = searchParams.get('applicationId') ?? undefined;
  const receiptPrintRef = useRef<HTMLDivElement | null>(null);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [applications, setApplications] = useState<Application[]>([]);
  const [programsById, setProgramsById] = useState<Record<string, Program>>({});
  const [summary, setSummary] = useState<PaymentSummary | null>(null);
  const [applicantPhone, setApplicantPhone] = useState<string>('');
  const [applicantPhotoUrl, setApplicantPhotoUrl] = useState<string | null>(null);
  const [logoLoadError, setLogoLoadError] = useState(false);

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
  const [pdfGenerating, setPdfGenerating] = useState(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      document.documentElement.classList.remove('aams-printing-receipt-html');
      document.body.classList.remove('aams-printing-receipt');
      document.getElementById('aams-direct-print-sheet')?.remove();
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

      const apps = activeCycle
        ? await applicationService.getApplicationsByApplicant(applicant.id, activeCycle.id)
        : await applicationService.getApplicationsByApplicant(applicant.id);
      if (!mountedRef.current) return;

      const progEntries = await Promise.all(
        Array.from(new Set(apps.map((a) => a.programId))).map(async (pid) => {
          const p = await programService.getProgramById(pid).catch(() => null);
          return p ? ([pid, p] as const) : null;
        })
      );
      if (!mountedRef.current) return;
      const progMap: Record<string, Program> = {};
      for (const entry of progEntries) {
        if (entry) progMap[entry[0]] = entry[1];
      }
      setApplications(apps);
      setProgramsById(progMap);

      const app =
        (requestedAppId ? apps.find((a) => a.id === requestedAppId) : undefined) ??
        apps.find((a) =>
          ['DOCUMENTS_VERIFIED', 'PAYMENT_PENDING', 'PAYMENT_FAILED'].includes(a.status)
        ) ??
        apps.find((a) =>
          ['CONFIRMED', 'ADMIT_CARD_ISSUED', 'SEAT_ASSIGNED', 'RESULT_PUBLISHED'].includes(
            a.status
          )
        ) ??
        apps.find((a) => a.status !== 'DRAFT') ??
        apps[0] ??
        null;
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

      let photoUrl: string | null = applicant.profilePhotoDataUrl || null;
      try {
        const checklist = await documentService.getDocumentChecklist(app.id);
        const photoItem = checklist.find((item) => item.docType === 'PHOTO');
        const docPhoto = photoItem?.previewDataUrl ?? photoItem?.document?.previewDataUrl ?? null;
        if (docPhoto) {
          photoUrl = docPhoto;
        }
      } catch {
        // Keep profilePhotoDataUrl fallback if checklist is unavailable
      }
      if (!mountedRef.current) return;

      setApplicantPhotoUrl(photoUrl);
      setSummary(currentSummary);
      setLoading(false);
    } catch (err) {
      if (mountedRef.current) {
        setError(err instanceof Error ? err.message : 'Unable to load payment details.');
        setLoading(false);
      }
    }
  }, [requestedAppId]);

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

  const handlePrintReceipt = async () => {
    if (!receipt || !summary || pdfGenerating) return;

    const inIframe = (() => {
      try {
        return window.self !== window.top;
      } catch {
        return true;
      }
    })();

    if (!inIframe) {
      const sourceNode = receiptPrintRef.current;
      if (sourceNode) {
        document.getElementById('aams-direct-print-sheet')?.remove();

        const printSheet = document.createElement('div');
        printSheet.id = 'aams-direct-print-sheet';
        printSheet.appendChild(sourceNode.cloneNode(true));
        document.body.appendChild(printSheet);

        document.documentElement.classList.add('aams-printing-receipt-html');
        document.body.classList.add('aams-printing-receipt');

        let cleaned = false;
        const cleanup = () => {
          if (cleaned) return;
          cleaned = true;
          document.documentElement.classList.remove('aams-printing-receipt-html');
          document.body.classList.remove('aams-printing-receipt');
          printSheet.remove();
          window.removeEventListener('afterprint', cleanup);
        };

        window.addEventListener('afterprint', cleanup);
        window.print();
        window.setTimeout(cleanup, 60000);
        return;
      }
    }

    setPdfGenerating(true);
    try {
      await downloadPaymentReceiptPdf({
        receipt,
        cycleName: summary.cycle.name,
        applicantPhone,
        logoUrl: COU_LOGO_URL,
        applicantPhotoUrl,
        formattedDate: formatReceiptDate(receipt.paidAt),
        formattedPaidAt: formatDateTime(receipt.paidAt),
        amountInWords: amountToWordsBDT(receipt.amount),
      });
      if (mountedRef.current) {
        toast.success('Payment receipt PDF downloaded.');
      }
    } catch (err) {
      if (mountedRef.current) {
        toast.error(
          err instanceof Error ? err.message : 'Unable to generate payment receipt PDF.'
        );
      }
    } finally {
      if (mountedRef.current) {
        setPdfGenerating(false);
      }
    }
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

  const unitSwitcher =
    applications.length > 1 ? (
      <div
        role="group"
        aria-label="Select application unit"
        className="flex flex-wrap items-center gap-2"
      >
        <span className="text-xs font-semibold text-cou-text-muted">Unit Application:</span>
        {applications.map((a) => {
          const p = programsById[a.programId];
          const active = summary?.application.id === a.id;
          return (
            <button
              key={a.id}
              type="button"
              onClick={() => setSearchParams({ applicationId: a.id })}
              className={`min-h-[34px] rounded-[4px] border px-3 py-1 text-xs font-semibold transition-colors cursor-pointer ${
                active
                  ? 'border-cou-blue bg-cou-blue text-white'
                  : 'border-cou-border bg-white text-cou-text-main hover:border-cou-blue hover:text-cou-blue'
              }`}
            >
              {p ? `Unit ${p.unitCode}` : a.applicationNo}
            </button>
          );
        })}
      </div>
    ) : null;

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

        {unitSwitcher}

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
    const appQuery = `?applicationId=${encodeURIComponent(summary.application.id)}`;
    const targetRoute = isDraft
      ? `/applicant/application${appQuery}`
      : `/applicant/documents${appQuery}`;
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

        {unitSwitcher}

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

      {unitSwitcher}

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

      {/* Printable A4 Payment Slip Modal */}
      <Modal
        open={receiptOpen}
        onClose={() => setReceiptOpen(false)}
        title="Payment Receipt"
        size="xl"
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
            <Button
              type="button"
              variant="primary-blue"
              loading={pdfGenerating}
              disabled={!receipt || receiptLoading || pdfGenerating}
              onClick={() => void handlePrintReceipt()}
              className="w-full sm:w-auto"
            >
              {!pdfGenerating && <Download className="h-4 w-4" aria-hidden="true" />}
              <span>{pdfGenerating ? 'Preparing PDF...' : 'Print / Save as PDF'}</span>
            </Button>
          </div>
        }
      >
        {receiptLoading ? (
          <LoadingState rows={4} label="Preparing payment receipt..." />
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
          <div ref={receiptPrintRef} className="aams-print-receipt-root">
            <section
              aria-label="Comilla University Payment Receipt"
              className="border-2 border-[#14213d] bg-white p-4 sm:p-7 text-[#14213d]"
            >
              {/* 1. Header Row: CoU Logo + Title + Applicant Photo */}
              <header className="grid grid-cols-[64px_1fr_64px] sm:grid-cols-[88px_1fr_80px] items-center gap-3 sm:gap-4 border-b-[1.5px] border-[#0b5d3b] pb-3.5">
                <div className="flex h-16 w-16 sm:h-[84px] sm:w-[84px] items-center justify-center">
                  {!logoLoadError ? (
                    <img
                      src={COU_LOGO_URL}
                      alt="Comilla University logo"
                      onError={() => setLogoLoadError(true)}
                      className="h-full w-full object-contain"
                    />
                  ) : (
                    <svg
                      viewBox="0 0 100 100"
                      role="img"
                      aria-label="Comilla University circular emblem"
                      className="h-full w-full"
                    >
                      <circle cx="50" cy="50" r="46" fill="#0b5d3b" />
                      <circle
                        cx="50"
                        cy="50"
                        r="40"
                        fill="none"
                        stroke="#ffffff"
                        strokeWidth="2"
                      />
                      <text
                        x="50"
                        y="57"
                        textAnchor="middle"
                        fill="#ffffff"
                        fontFamily="Georgia, 'Times New Roman', serif"
                        fontSize="26"
                        fontWeight="700"
                      >
                        CoU
                      </text>
                    </svg>
                  )}
                </div>

                <div className="text-center">
                  <h2 className="font-serif text-lg sm:text-[24px] font-bold leading-tight text-[#0b5d3b]">
                    Comilla University
                  </h2>
                  <p className="mt-1 font-serif text-xs sm:text-sm font-semibold text-[#14213d]">
                    Undergraduate Admission Test {summary.cycle.name}
                  </p>
                </div>

                <div className="flex h-20 w-16 sm:h-[94px] sm:w-[78px] shrink-0 items-center justify-center overflow-hidden border border-[#14213d] bg-[#f8fafc] justify-self-end">
                  {applicantPhotoUrl ? (
                    <img
                      src={applicantPhotoUrl}
                      alt={receipt.applicantName}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="flex flex-col items-center justify-center gap-1 p-1 text-center text-slate-400">
                      <UserIcon className="h-6 w-6" aria-hidden="true" />
                      <span className="text-[9px] font-medium leading-none">Photo</span>
                    </div>
                  )}
                </div>
              </header>

              {/* 2. Center Title Badge */}
              <div className="my-3.5 text-center">
                <span className="inline-block rounded-full border-[1.5px] border-[#0b5d3b] bg-white px-6 py-1 font-serif text-xs sm:text-sm font-bold tracking-wider text-[#0b5d3b]">
                  Payment Receipt
                </span>
              </div>

              {/* 3. Meta Row */}
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-y border-[#b8c4d4] px-2 py-2 text-xs sm:text-sm font-semibold text-[#14213d]">
                <span>
                  Receipt No :{' '}
                  <strong className="font-bold text-[#0b5d3b] tabular-nums">
                    {receipt.invoiceNo}
                  </strong>
                </span>
                <span>
                  Date :{' '}
                  <strong className="font-bold text-[#0b5d3b] tabular-nums">
                    {formatReceiptDate(receipt.paidAt)}
                  </strong>
                </span>
              </div>

              {/* 4. Applicant Details (2 Columns) */}
              <div className="mb-5 grid grid-cols-1 gap-x-8 gap-y-1 sm:grid-cols-2 text-xs sm:text-sm">
                <table className="w-full border-collapse">
                  <tbody>
                    <tr className="border-b border-dotted border-slate-500">
                      <th scope="row" className="w-24 py-1.5 text-left font-semibold">
                        Candidate
                      </th>
                      <td className="w-4 py-1.5 text-center font-semibold">:</td>
                      <td className="py-1.5 font-bold">{receipt.applicantName}</td>
                    </tr>
                    <tr className="border-b border-dotted border-slate-500">
                      <th scope="row" className="w-24 py-1.5 text-left font-semibold">
                        Application No
                      </th>
                      <td className="w-4 py-1.5 text-center font-semibold">:</td>
                      <td className="py-1.5 font-bold tabular-nums">{receipt.applicationNo}</td>
                    </tr>
                  </tbody>
                </table>

                <table className="w-full border-collapse">
                  <tbody>
                    <tr className="border-b border-dotted border-slate-500">
                      <th scope="row" className="w-20 py-1.5 text-left font-semibold">
                        Unit
                      </th>
                      <td className="w-4 py-1.5 text-center font-semibold">:</td>
                      <td className="py-1.5 font-bold">
                        Unit {receipt.unitCode} ({receipt.programName})
                      </td>
                    </tr>
                    <tr className="border-b border-dotted border-slate-500">
                      <th scope="row" className="w-20 py-1.5 text-left font-semibold">
                        Mobile
                      </th>
                      <td className="w-4 py-1.5 text-center font-semibold">:</td>
                      <td className="py-1.5 font-medium tabular-nums">{applicantPhone || '—'}</td>
                    </tr>
                  </tbody>
                </table>
              </div>

              {/* 5. Payment Details Box + PAID Stamp */}
              <section
                aria-label="Payment Details"
                className="relative mb-6 rounded-[3px] border border-[#bfd3c8] bg-[#f1f7f4] p-4 sm:p-5"
              >
                <h3 className="mb-3 border-b border-[#bfd3c8] pb-1.5 font-serif text-sm sm:text-base font-bold text-[#0b5d3b]">
                  Payment Details
                </h3>

                <table className="mb-4 w-full border-collapse text-xs sm:text-sm">
                  <tbody>
                    <tr>
                      <th scope="row" className="w-32 py-1 text-left font-semibold whitespace-nowrap">
                        Transaction ID
                      </th>
                      <td className="w-4 py-1 text-center font-semibold">:</td>
                      <td className="py-1 font-bold font-mono tabular-nums">
                        {receipt.transactionId}
                      </td>
                    </tr>
                    <tr>
                      <th scope="row" className="w-32 py-1 text-left font-semibold whitespace-nowrap">
                        Payment Method
                      </th>
                      <td className="w-4 py-1 text-center font-semibold">:</td>
                      <td className="py-1 font-medium">{receipt.method}</td>
                    </tr>
                    <tr>
                      <th scope="row" className="w-32 py-1 text-left font-semibold whitespace-nowrap">
                        Date &amp; Time
                      </th>
                      <td className="w-4 py-1 text-center font-semibold">:</td>
                      <td className="py-1 font-medium tabular-nums">
                        {formatDateTime(receipt.paidAt)}
                      </td>
                    </tr>
                    <tr>
                      <th scope="row" className="w-32 py-1 text-left font-semibold whitespace-nowrap">
                        Description
                      </th>
                      <td className="w-4 py-1 text-center font-semibold">:</td>
                      <td className="py-1 font-medium">
                        Application Fee - Unit {receipt.unitCode}
                      </td>
                    </tr>
                  </tbody>
                </table>

                <div className="mb-3 w-full sm:w-[64%] space-y-1 text-xs sm:text-sm">
                  <div className="flex items-baseline gap-2 py-0.5">
                    <span className="whitespace-nowrap font-medium">Application Fee</span>
                    <span className="flex-1 border-b border-dotted border-slate-500" aria-hidden="true" />
                    <span className="whitespace-nowrap font-semibold tabular-nums">
                      {formatAmountNumber(receipt.amount)}
                    </span>
                  </div>
                  <div className="flex items-baseline gap-2 py-0.5">
                    <span className="whitespace-nowrap font-medium">Service Charge</span>
                    <span className="flex-1 border-b border-dotted border-slate-500" aria-hidden="true" />
                    <span className="whitespace-nowrap font-semibold tabular-nums">0.00</span>
                  </div>
                  <div className="mt-1.5 flex items-baseline gap-2 border-t border-[#14213d] pt-1.5 text-sm sm:text-[15px] font-bold text-[#0b5d3b]">
                    <span className="whitespace-nowrap">Total Paid</span>
                    <span className="flex-1 border-b border-dotted border-[#0b5d3b]" aria-hidden="true" />
                    <span className="whitespace-nowrap tabular-nums">
                      BDT {formatAmountNumber(receipt.amount)}
                    </span>
                  </div>
                </div>

                <p className="text-xs italic font-medium text-[#14213d] sm:pr-32">
                  In words: {amountToWordsBDT(receipt.amount)}
                </p>

                <div
                  aria-label="Payment Status"
                  className="mt-3 inline-block -rotate-6 select-none rounded-[3px] border-[2.5px] border-[#0b5d3b] px-4 py-1 font-serif text-base sm:text-lg font-bold uppercase tracking-[0.16em] text-[#0b5d3b] opacity-80 sm:mt-0 sm:absolute sm:right-5 sm:bottom-4"
                >
                  {receipt.status}
                </div>
              </section>

              {/* 6. Footer Row */}
              <div className="mt-6 flex flex-wrap items-end justify-between gap-6">
                <div className="rounded-[3px] border border-[#14213d] bg-white px-3 py-2 text-[11px] leading-snug text-[#14213d]">
                  <p className="font-bold uppercase tracking-wider text-[#0b5d3b]">
                    Payment Verification
                  </p>
                  <p className="mt-0.5 font-mono tabular-nums">Receipt: {receipt.invoiceNo}</p>
                  <p className="font-mono tabular-nums">TXN ID: {receipt.transactionId}</p>
                </div>

                <div className="w-48 sm:w-56 text-center">
                  <div className="mb-1.5 border-t border-[#14213d]" />
                  <div className="text-xs font-bold text-[#14213d]">Authorized Signature</div>
                  <div className="mt-0.5 text-[11px] text-[#526075]">
                    Admission Office, Comilla University
                  </div>
                </div>
              </div>

              {/* 7. Bottom Note */}
              <p className="mt-5 border-t border-[#b8c4d4] pt-2.5 text-center text-[11px] italic text-[#526075]">
                This is a computer-generated receipt. Keep it with your admit card. The application
                fee is non-refundable.
              </p>
            </section>
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
