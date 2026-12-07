import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Download } from 'lucide-react';
import {
  formatCurrencyBDT,
  MIN_ADMIN_PAYMENT_REASON_LENGTH,
} from '../../data/paymentRules';
import type { ApplicationStatus, PaymentStatus, Program } from '../../data/types';
import {
  Alert,
  Breadcrumb,
  Button,
  Card,
  ConfirmDialog,
  DateInput,
  ErrorState,
  InfoRow,
  LoadingState,
  Modal,
  SearchInput,
  Select,
  StatCard,
  StatusBadge,
  Table,
  Tabs,
  useToast,
  type TableColumn,
} from '../../components';
import { isApiMode } from '../../config/dataSource';
import { ApiError } from '../../lib/apiClient';
import {
  adminPaymentService,
  buildPaymentsCsv,
  getExportPaymentsCsvUrl,
  type AdminApplicationDetail,
  type AdminApplicationListItem,
  type AdminPaymentDetail,
  type AdminPaymentListItem,
  type AdminPaymentSummaryTotals,
} from '../../services/adminPaymentService';
import { authService } from '../../services/authService';
import { cycleService } from '../../services/cycleService';
import { programService } from '../../services/programService';

type PageTabId = 'applications' | 'payments';

const APPLICATION_STATUS_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'ALL', label: 'All Statuses' },
  { value: 'DRAFT', label: 'Draft' },
  { value: 'SUBMITTED', label: 'Submitted' },
  { value: 'DOC_EXCEPTION', label: 'Document Exception' },
  { value: 'DOCUMENTS_REJECTED', label: 'Documents Rejected' },
  { value: 'DOCUMENTS_VERIFIED', label: 'Documents Verified' },
  { value: 'PAYMENT_PENDING', label: 'Payment Pending' },
  { value: 'PAYMENT_FAILED', label: 'Payment Failed' },
  { value: 'CONFIRMED', label: 'Confirmed' },
  { value: 'ADMIT_CARD_ISSUED', label: 'Admit Card Issued' },
  { value: 'SEAT_ASSIGNED', label: 'Seat Assigned' },
  { value: 'RESULT_PUBLISHED', label: 'Result Published' },
];

const PAYMENT_STATUS_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'ALL', label: 'All Payment Statuses' },
  { value: 'PAID', label: 'Paid' },
  { value: 'PENDING', label: 'Pending' },
  { value: 'FAILED', label: 'Failed' },
];

function formatDateTime(iso?: string): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function AdminApplicationsPaymentsPage() {
  const toast = useToast();
  const mountedRef = useRef(true);

  const [activeTab, setActiveTab] = useState<PageTabId>('applications');
  const [programs, setPrograms] = useState<Program[]>([]);
  const [activeCycleId, setActiveCycleId] = useState<string | undefined>(undefined);

  // Applications tab state
  const [appSearch, setAppSearch] = useState('');
  const [appStatus, setAppStatus] = useState<ApplicationStatus | 'ALL'>('ALL');
  const [appUnit, setAppUnit] = useState<string>('ALL');
  const [appRows, setAppRows] = useState<AdminApplicationListItem[]>([]);
  const [appLoading, setAppLoading] = useState(true);
  const [appError, setAppError] = useState<string | null>(null);

  const [appDetailOpen, setAppDetailOpen] = useState(false);
  const [appDetailLoading, setAppDetailLoading] = useState(false);
  const [appDetailError, setAppDetailError] = useState<string | null>(null);
  const [appDetail, setAppDetail] = useState<AdminApplicationDetail | null>(null);

  // Payments tab state
  const [paySearch, setPaySearch] = useState('');
  const [payStatus, setPayStatus] = useState<PaymentStatus | 'ALL'>('ALL');
  const [payUnit, setPayUnit] = useState<string>('ALL');
  const [payDateFrom, setPayDateFrom] = useState('');
  const [payDateTo, setPayDateTo] = useState('');
  const [payRows, setPayRows] = useState<AdminPaymentListItem[]>([]);
  const [payTotals, setPayTotals] = useState<AdminPaymentSummaryTotals>({
    totalCollected: 0,
    paidCount: 0,
    pendingCount: 0,
    failedCount: 0,
  });
  const [payLoading, setPayLoading] = useState(true);
  const [payError, setPayError] = useState<string | null>(null);

  const [payDetailOpen, setPayDetailOpen] = useState(false);
  const [payDetailLoading, setPayDetailLoading] = useState(false);
  const [payDetailError, setPayDetailError] = useState<string | null>(null);
  const [payDetail, setPayDetail] = useState<AdminPaymentDetail | null>(null);

  const [markPaidOpen, setMarkPaidOpen] = useState(false);
  const [markFailedOpen, setMarkFailedOpen] = useState(false);
  const [actionLoading, setActionLoading] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    const loadMeta = async () => {
      const cycle = await cycleService.getActiveCycle();
      if (!mountedRef.current) return;
      if (cycle) {
        setActiveCycleId(cycle.id);
        const list = await programService.getProgramsByCycle(cycle.id);
        if (mountedRef.current) setPrograms(list);
      }
    };
    void loadMeta();
  }, []);

  const loadApplications = useCallback(async () => {
    setAppLoading(true);
    setAppError(null);
    try {
      const rows = await adminPaymentService.listApplications({
        search: appSearch,
        status: appStatus,
        unitCode: appUnit,
      });
      if (!mountedRef.current) return;
      setAppRows(rows);
      setAppLoading(false);
    } catch (err) {
      if (mountedRef.current) {
        setAppError(err instanceof Error ? err.message : 'Unable to load applications.');
        setAppLoading(false);
      }
    }
  }, [appSearch, appStatus, appUnit]);

  const loadPayments = useCallback(async () => {
    setPayLoading(true);
    setPayError(null);
    try {
      const [rows, totals] = await Promise.all([
        adminPaymentService.listPayments({
          search: paySearch,
          status: payStatus,
          unitCode: payUnit,
          dateFrom: payDateFrom,
          dateTo: payDateTo,
        }),
        adminPaymentService.getPaymentSummaryTotals(activeCycleId),
      ]);
      if (!mountedRef.current) return;
      setPayRows(rows);
      setPayTotals(totals);
      setPayLoading(false);
    } catch (err) {
      if (mountedRef.current) {
        setPayError(err instanceof Error ? err.message : 'Unable to load payments.');
        setPayLoading(false);
      }
    }
  }, [paySearch, payStatus, payUnit, payDateFrom, payDateTo, activeCycleId]);

  useEffect(() => {
    void loadApplications();
  }, [loadApplications]);

  useEffect(() => {
    void loadPayments();
  }, [loadPayments]);

  const openApplicationDetail = async (applicationId: string) => {
    setAppDetailOpen(true);
    setAppDetailLoading(true);
    setAppDetailError(null);
    try {
      const detail = await adminPaymentService.getApplicationDetail(applicationId);
      if (!mountedRef.current) return;
      setAppDetail(detail);
      setAppDetailLoading(false);
    } catch (err) {
      if (mountedRef.current) {
        setAppDetailError(
          err instanceof Error ? err.message : 'Unable to load application details.'
        );
        setAppDetailLoading(false);
      }
    }
  };

  const openPaymentDetail = async (paymentId: string) => {
    setPayDetailOpen(true);
    setPayDetailLoading(true);
    setPayDetailError(null);
    setActionError(null);
    try {
      const detail = await adminPaymentService.getPaymentDetail(paymentId);
      if (!mountedRef.current) return;
      setPayDetail(detail);
      setPayDetailLoading(false);
    } catch (err) {
      if (mountedRef.current) {
        setPayDetailError(
          err instanceof Error ? err.message : 'Unable to load payment details.'
        );
        setPayDetailLoading(false);
      }
    }
  };

  const handleConfirmMarkPaid = async (reason?: string) => {
    if (!payDetail) return;
    setActionLoading(true);
    setActionError(null);
    try {
      const adminUser = await authService.getCurrentUser();
      if (!adminUser) throw new Error('Admin session expired. Please sign in again.');
      await adminPaymentService.markPaidManually(
        payDetail.payment.id,
        adminUser.id,
        reason ?? ''
      );
      if (!mountedRef.current) return;
      setMarkPaidOpen(false);
      toast.success(
        `Marked ${payDetail.payment.invoiceNo || payDetail.payment.id} as Paid manually.`
      );
      await Promise.all([
        openPaymentDetail(payDetail.payment.id),
        loadPayments(),
        loadApplications(),
      ]);
    } catch (err) {
      if (mountedRef.current) {
        setMarkPaidOpen(false);
        const msg =
          err instanceof ApiError
            ? (err.fieldErrors?.reason ?? err.message)
            : err instanceof Error
              ? err.message
              : 'Failed to mark payment paid.';
        setActionError(msg);
        toast.error(msg);
      }
    } finally {
      if (mountedRef.current) setActionLoading(false);
    }
  };

  const handleConfirmMarkFailed = async (reason?: string) => {
    if (!payDetail) return;
    setActionLoading(true);
    setActionError(null);
    try {
      const adminUser = await authService.getCurrentUser();
      if (!adminUser) throw new Error('Admin session expired. Please sign in again.');
      await adminPaymentService.markFailed(
        payDetail.payment.id,
        adminUser.id,
        reason ?? ''
      );
      if (!mountedRef.current) return;
      setMarkFailedOpen(false);
      toast.success(
        `Marked ${payDetail.payment.invoiceNo || payDetail.payment.id} as Failed.`
      );
      await Promise.all([
        openPaymentDetail(payDetail.payment.id),
        loadPayments(),
        loadApplications(),
      ]);
    } catch (err) {
      if (mountedRef.current) {
        setMarkFailedOpen(false);
        const msg =
          err instanceof ApiError
            ? (err.fieldErrors?.reason ?? err.message)
            : err instanceof Error
              ? err.message
              : 'Failed to update payment.';
        setActionError(msg);
        toast.error(msg);
      }
    } finally {
      if (mountedRef.current) setActionLoading(false);
    }
  };

  const handleExportCsv = async () => {
    const fileName = `aams-payments-${new Date().toISOString().slice(0, 10)}.csv`;

    if (isApiMode()) {
      try {
        const url = getExportPaymentsCsvUrl({
          search: paySearch,
          status: payStatus,
          unitCode: payUnit,
          dateFrom: payDateFrom,
          dateTo: payDateTo,
        });
        const res = await fetch(url, { credentials: 'include' });
        if (!res.ok) {
          throw new Error('Unable to export CSV from server.');
        }
        const blob = await res.blob();
        const objectUrl = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = objectUrl;
        link.setAttribute('download', fileName);
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        URL.revokeObjectURL(objectUrl);
        toast.success(`Exported ${payRows.length} payment record(s) to CSV.`);
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Unable to export CSV.');
      }
      return;
    }

    const csv = buildPaymentsCsv(payRows);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', fileName);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    toast.success(`Exported ${payRows.length} payment record(s) to CSV.`);
  };

  const unitOptions = useMemo(() => {
    const sorted = [...programs].sort((a, b) => a.unitCode.localeCompare(b.unitCode));
    return [
      { value: 'ALL', label: 'All Units' },
      ...sorted.map((p) => ({
        value: p.unitCode,
        label: `Unit ${p.unitCode} — ${p.name}`,
      })),
    ];
  }, [programs]);

  const applicationColumns: TableColumn<AdminApplicationListItem>[] = useMemo(
    () => [
      {
        key: 'applicationNo',
        header: 'App No',
        tabular: true,
        sortable: true,
        render: (row) => (
          <span className="font-semibold text-cou-text-main tabular-nums">
            {row.applicationNo}
          </span>
        ),
      },
      {
        key: 'applicantName',
        header: 'Applicant',
        sortable: true,
        render: (row) => <span className="text-cou-text-main">{row.applicantName}</span>,
      },
      {
        key: 'unitCode',
        header: 'Unit',
        sortable: true,
        render: (row) => <span className="font-medium text-cou-text-main">{row.unitCode}</span>,
      },
      {
        key: 'status',
        header: 'Status',
        sortable: true,
        render: (row) => <StatusBadge status={row.status} />,
      },
      {
        key: 'submittedAt',
        header: 'Submitted',
        tabular: true,
        sortable: true,
        hideOnTablet: true,
        render: (row) => (
          <span className="text-xs text-cou-text-muted tabular-nums">
            {formatDateTime(row.submittedAt)}
          </span>
        ),
      },
      {
        key: 'updatedAt',
        header: 'Updated',
        align: 'right',
        tabular: true,
        sortable: true,
        render: (row) => (
          <span className="text-xs text-cou-text-muted tabular-nums">
            {formatDateTime(row.updatedAt)}
          </span>
        ),
      },
    ],
    []
  );

  const paymentColumns: TableColumn<AdminPaymentListItem>[] = useMemo(
    () => [
      {
        key: 'invoiceNo',
        header: 'Invoice',
        tabular: true,
        sortable: true,
        render: (row) => (
          <span className="font-semibold text-cou-text-main tabular-nums">
            {row.invoiceNo}
          </span>
        ),
      },
      {
        key: 'transactionId',
        header: 'Transaction ID',
        tabular: true,
        hideOnTablet: true,
        render: (row) => (
          <span className="font-mono text-xs text-cou-text-muted tabular-nums">
            {row.transactionId || '—'}
          </span>
        ),
      },
      {
        key: 'applicantName',
        header: 'Applicant',
        sortable: true,
        render: (row) => <span className="text-cou-text-main">{row.applicantName}</span>,
      },
      {
        key: 'unitCode',
        header: 'Unit',
        sortable: true,
        render: (row) => <span className="font-medium text-cou-text-main">{row.unitCode}</span>,
      },
      {
        key: 'amount',
        header: 'Amount',
        align: 'right',
        tabular: true,
        sortable: true,
        render: (row) => (
          <span className="font-semibold text-cou-text-main tabular-nums">
            {formatCurrencyBDT(row.amount)}
          </span>
        ),
      },
      {
        key: 'method',
        header: 'Method',
        hideOnTablet: true,
        render: (row) => <span className="text-xs text-cou-text-muted">{row.method}</span>,
      },
      {
        key: 'status',
        header: 'Status',
        sortable: true,
        render: (row) => <StatusBadge status={row.status} />,
      },
      {
        key: 'effectiveDate',
        header: 'Date',
        align: 'right',
        tabular: true,
        sortable: true,
        render: (row) => (
          <span className="text-xs text-cou-text-muted tabular-nums">
            {formatDateTime(row.effectiveDate)}
          </span>
        ),
      },
    ],
    []
  );

  const canModifySelectedPayment =
    payDetail?.payment.status === 'PENDING' || payDetail?.payment.status === 'FAILED';

  return (
    <div className="mx-auto max-w-[1280px] space-y-6">
      <header className="space-y-1.5">
        <Breadcrumb
          items={[
            { label: 'Admin', to: '/admin/dashboard' },
            { label: 'Applications & Payments' },
          ]}
        />
        <h1 className="text-2xl font-bold tracking-tight text-cou-text-main">
          Applications &amp; Payments
        </h1>
        <p className="text-sm text-cou-text-muted">
          Review submitted applications, inspect payment invoices and attempts, and perform audited
          manual payment verification when needed.
        </p>
      </header>

      <Tabs
        ariaLabel="Applications and Payments sections"
        activeId={activeTab}
        onChange={(id) => setActiveTab(id as PageTabId)}
        items={[
          { id: 'applications', label: 'Applications', count: appRows.length },
          { id: 'payments', label: 'Payments', count: payRows.length },
        ]}
      />

      {activeTab === 'applications' ? (
        <Card banner="Submitted & Active Applications">
          <div className="space-y-4">
            <div className="grid grid-cols-1 gap-3 md:grid-cols-12">
              <div className="md:col-span-5">
                <SearchInput
                  value={appSearch}
                  onChange={setAppSearch}
                  placeholder="Search application no, applicant, email..."
                  ariaLabel="Search applications"
                />
              </div>
              <div className="md:col-span-4">
                <Select
                  label="Status"
                  value={appStatus}
                  onChange={(e) =>
                    setAppStatus(e.target.value as ApplicationStatus | 'ALL')
                  }
                  options={APPLICATION_STATUS_OPTIONS}
                />
              </div>
              <div className="md:col-span-3">
                <Select
                  label="Unit"
                  value={appUnit}
                  onChange={(e) => setAppUnit(e.target.value)}
                  options={unitOptions}
                />
              </div>
            </div>

            <Table
              caption="Admission applications"
              columns={applicationColumns}
              rows={appRows}
              rowKey={(row) => row.applicationId}
              loading={appLoading}
              error={appError}
              onRetry={() => void loadApplications()}
              pagination
              pageSize={10}
              onRowClick={(row) => void openApplicationDetail(row.applicationId)}
              emptyTitle="No matching applications"
              emptyDescription="No applications match your current search or filter criteria."
            />
          </div>
        </Card>
      ) : (
        <div className="space-y-5">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard
              label="Total Collected"
              value={formatCurrencyBDT(payTotals.totalCollected)}
            />
            <StatCard label="Paid" value={payTotals.paidCount} />
            <StatCard label="Pending" value={payTotals.pendingCount} />
            <StatCard label="Failed" value={payTotals.failedCount} />
          </div>

          <Card banner="Fee Payment Ledger">
            <div className="space-y-4">
              <div className="grid grid-cols-1 gap-3 md:grid-cols-12 md:items-end">
                <div className="md:col-span-4">
                  <SearchInput
                    value={paySearch}
                    onChange={setPaySearch}
                    placeholder="Search invoice, transaction ID, applicant..."
                    ariaLabel="Search payments"
                  />
                </div>
                <div className="md:col-span-2">
                  <Select
                    label="Status"
                    value={payStatus}
                    onChange={(e) =>
                      setPayStatus(e.target.value as PaymentStatus | 'ALL')
                    }
                    options={PAYMENT_STATUS_OPTIONS}
                  />
                </div>
                <div className="md:col-span-2">
                  <Select
                    label="Unit"
                    value={payUnit}
                    onChange={(e) => setPayUnit(e.target.value)}
                    options={unitOptions}
                  />
                </div>
                <div className="md:col-span-2">
                  <DateInput
                    label="From Date"
                    value={payDateFrom}
                    onChange={(e) => setPayDateFrom(e.target.value)}
                  />
                </div>
                <div className="md:col-span-2">
                  <DateInput
                    label="To Date"
                    value={payDateTo}
                    onChange={(e) => setPayDateTo(e.target.value)}
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-cou-border pt-3">
                <p className="text-xs text-cou-text-muted tabular-nums">
                  Showing {payRows.length} payment record{payRows.length === 1 ? '' : 's'}
                </p>
                <Button
                  type="button"
                  variant="secondary"
                  disabled={payLoading || payRows.length === 0}
                  onClick={() => void handleExportCsv()}
                  className="w-full sm:w-auto"
                >
                  <Download className="h-4 w-4" aria-hidden="true" />
                  <span>Export CSV</span>
                </Button>
              </div>

              <Table
                caption="Payment transactions and invoices"
                columns={paymentColumns}
                rows={payRows}
                rowKey={(row) => row.paymentId}
                loading={payLoading}
                error={payError}
                onRetry={() => void loadPayments()}
                pagination
                pageSize={10}
                onRowClick={(row) => void openPaymentDetail(row.paymentId)}
                emptyTitle="No matching payment records"
                emptyDescription="Payment invoices and simulated or manual transactions will appear here."
              />
            </div>
          </Card>
        </div>
      )}

      {/* Read-only Application Detail Modal */}
      <Modal
        open={appDetailOpen}
        onClose={() => setAppDetailOpen(false)}
        title={
          appDetail
            ? `Application Details · ${appDetail.application.applicationNo}`
            : 'Application Details'
        }
        size="lg"
        footer={
          <Button
            type="button"
            variant="secondary"
            onClick={() => setAppDetailOpen(false)}
            className="w-full sm:w-auto"
          >
            Close
          </Button>
        }
      >
        {appDetailLoading ? (
          <LoadingState rows={4} label="Loading application details..." />
        ) : appDetailError ? (
          <ErrorState
            message={appDetailError}
            onRetry={() => {
              if (appDetail?.application.id) {
                void openApplicationDetail(appDetail.application.id);
              }
            }}
          />
        ) : appDetail ? (
          <div className="space-y-5">
            <dl>
              <InfoRow label="Application No" value={appDetail.application.applicationNo} />
              <InfoRow label="Applicant Name" value={appDetail.user.fullName} tabular={false} />
              <InfoRow label="Email" value={appDetail.user.email} tabular={false} />
              <InfoRow label="Phone" value={appDetail.user.phone} />
              <InfoRow
                label="Selected Unit"
                value={
                  appDetail.program
                    ? `${appDetail.program.name} (Unit ${appDetail.program.unitCode})`
                    : appDetail.application.programId
                }
                tabular={false}
              />
              <InfoRow
                label="Status"
                value={<StatusBadge status={appDetail.application.status} />}
                tabular={false}
              />
              <InfoRow
                label="Submitted At"
                value={formatDateTime(appDetail.application.submittedAt)}
              />
              <InfoRow
                label="Last Updated"
                value={formatDateTime(appDetail.application.updatedAt)}
              />
            </dl>

            <div className="space-y-2">
              <h3 className="border-b border-cou-border pb-2 text-sm font-bold text-cou-text-main">
                Payment Summary
              </h3>
              {appDetail.latestPayment ? (
                <dl>
                  <InfoRow
                    label="Invoice No"
                    value={appDetail.latestPayment.invoiceNo || appDetail.latestPayment.id}
                  />
                  <InfoRow
                    label="Transaction ID"
                    value={appDetail.latestPayment.transactionId || '—'}
                  />
                  <InfoRow
                    label="Amount"
                    value={formatCurrencyBDT(appDetail.latestPayment.amount)}
                  />
                  <InfoRow
                    label="Method"
                    value={appDetail.latestPayment.method || '—'}
                    tabular={false}
                  />
                  <InfoRow
                    label="Payment Status"
                    value={<StatusBadge status={appDetail.latestPayment.status} />}
                    tabular={false}
                  />
                </dl>
              ) : (
                <p className="text-xs text-cou-text-muted">
                  No payment invoice has been generated for this application yet.
                </p>
              )}
            </div>
          </div>
        ) : null}
      </Modal>

      {/* Payment Detail & Manual Override Modal */}
      <Modal
        open={payDetailOpen}
        onClose={() => {
          if (!actionLoading) setPayDetailOpen(false);
        }}
        title={
          payDetail
            ? `Payment Details · ${payDetail.payment.invoiceNo || payDetail.payment.id}`
            : 'Payment Details'
        }
        size="lg"
        footer={
          canModifySelectedPayment ? (
            <>
              <Button
                type="button"
                variant="secondary"
                disabled={actionLoading}
                onClick={() => setPayDetailOpen(false)}
                className="w-full sm:w-auto"
              >
                Close
              </Button>
              <Button
                type="button"
                variant="danger"
                disabled={actionLoading || payDetailLoading}
                onClick={() => setMarkFailedOpen(true)}
                className="w-full sm:w-auto"
              >
                Mark as Failed
              </Button>
              <Button
                type="button"
                variant="apply-green"
                disabled={actionLoading || payDetailLoading}
                onClick={() => setMarkPaidOpen(true)}
                className="w-full sm:w-auto"
              >
                Mark as Paid (manual)
              </Button>
            </>
          ) : (
            <Button
              type="button"
              variant="secondary"
              onClick={() => setPayDetailOpen(false)}
              className="w-full sm:w-auto"
            >
              Close
            </Button>
          )
        }
      >
        {payDetailLoading ? (
          <LoadingState rows={4} label="Loading payment details..." />
        ) : payDetailError ? (
          <ErrorState
            message={payDetailError}
            onRetry={() => {
              if (payDetail?.payment.id) {
                void openPaymentDetail(payDetail.payment.id);
              }
            }}
          />
        ) : payDetail ? (
          <div className="space-y-5">
            {actionError && <Alert variant="error" message={actionError} />}

            {payDetail.payment.status === 'FAILED' && payDetail.payment.failureReason && (
              <Alert
                variant="warning"
                title="Failure Reason"
                message={payDetail.payment.failureReason}
              />
            )}

            <dl>
              <InfoRow
                label="Invoice No"
                value={payDetail.payment.invoiceNo || payDetail.payment.id}
              />
              <InfoRow
                label="Transaction ID"
                value={payDetail.payment.transactionId || '—'}
              />
              <InfoRow
                label="Amount"
                value={
                  <span className="font-bold text-cou-text-main tabular-nums">
                    {formatCurrencyBDT(payDetail.payment.amount)}
                  </span>
                }
              />
              <InfoRow
                label="Method"
                value={payDetail.payment.method || '—'}
                tabular={false}
              />
              <InfoRow
                label="Payment Status"
                value={<StatusBadge status={payDetail.payment.status} />}
                tabular={false}
              />
              <InfoRow label="Application No" value={payDetail.application.applicationNo} />
              <InfoRow label="Applicant Name" value={payDetail.user.fullName} tabular={false} />
              <InfoRow label="Email" value={payDetail.user.email} tabular={false} />
              <InfoRow
                label="Selected Unit"
                value={
                  payDetail.program
                    ? `${payDetail.program.name} (Unit ${payDetail.program.unitCode})`
                    : payDetail.application.programId
                }
                tabular={false}
              />
              <InfoRow
                label="Application Status"
                value={<StatusBadge status={payDetail.application.status} />}
                tabular={false}
              />
              <InfoRow label="Paid At" value={formatDateTime(payDetail.payment.paidAt)} />
            </dl>

            <div className="space-y-2">
              <h3 className="border-b border-cou-border pb-2 text-sm font-bold text-cou-text-main">
                Payment Attempts ({payDetail.attempts.length})
              </h3>
              {payDetail.attempts.length === 0 ? (
                <p className="text-xs text-cou-text-muted">
                  No gateway or manual attempts recorded on this invoice yet.
                </p>
              ) : (
                <ul className="divide-y divide-cou-border rounded-[4px] border border-cou-border bg-white px-3">
                  {payDetail.attempts.map((att) => (
                    <li key={att.id} className="py-2.5 text-xs space-y-1">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-cou-text-main">
                          {att.method} ·{' '}
                          <span className="font-mono tabular-nums">{att.transactionId}</span>
                        </span>
                        <div className="flex items-center gap-2">
                          <StatusBadge status={att.status} />
                          <time
                            dateTime={att.attemptedAt}
                            className="text-cou-text-muted tabular-nums"
                          >
                            {formatDateTime(att.attemptedAt)}
                          </time>
                        </div>
                      </div>
                      {att.failureReason && (
                        <p className="text-cou-red">{att.failureReason}</p>
                      )}
                      {att.note && (
                        <p className="text-cou-text-muted">Admin note: {att.note}</p>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {payDetail.auditLogs.length > 0 && (
              <div className="space-y-2">
                <h3 className="border-b border-cou-border pb-2 text-sm font-bold text-cou-text-main">
                  Admin Audit Trail
                </h3>
                <ul className="divide-y divide-cou-border rounded-[4px] border border-cou-border bg-white px-3">
                  {payDetail.auditLogs.map((log) => (
                    <li key={log.id} className="py-2.5 text-xs space-y-1">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-cou-text-main">
                          {log.actorName} · {log.action.replace(/_/g, ' ')}
                        </span>
                        <time
                          dateTime={log.createdAt}
                          className="text-cou-text-muted tabular-nums"
                        >
                          {formatDateTime(log.createdAt)}
                        </time>
                      </div>
                      <p className="text-cou-text-muted">Reason: {log.reason}</p>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        ) : null}
      </Modal>

      {/* Mark as Paid Manually ConfirmDialog */}
      <ConfirmDialog
        open={markPaidOpen}
        onClose={() => setMarkPaidOpen(false)}
        onConfirm={handleConfirmMarkPaid}
        title="Mark Payment as Paid (Manual)"
        message={`Confirm manual verification for ${
          payDetail?.payment.invoiceNo || 'this invoice'
        } (${formatCurrencyBDT(payDetail?.payment.amount ?? 0)})? This assigns a manual transaction reference and confirms application ${
          payDetail?.application.applicationNo ?? ''
        }.`}
        confirmLabel="Confirm Mark Paid"
        cancelLabel="Cancel"
        variant="primary"
        requireReason
        minReasonLength={MIN_ADMIN_PAYMENT_REASON_LENGTH}
        reasonLabel="Verification Reason"
        reasonPlaceholder="Enter bank receipt / deposit slip verification details (min 10 characters)..."
        loading={actionLoading}
      />

      {/* Mark as Failed ConfirmDialog */}
      <ConfirmDialog
        open={markFailedOpen}
        onClose={() => setMarkFailedOpen(false)}
        onConfirm={handleConfirmMarkFailed}
        title="Mark Payment as Failed"
        message={`Mark ${
          payDetail?.payment.invoiceNo || 'this invoice'
        } as Failed and prompt the applicant to retry payment?`}
        confirmLabel="Confirm Mark Failed"
        cancelLabel="Cancel"
        variant="danger"
        requireReason
        minReasonLength={MIN_ADMIN_PAYMENT_REASON_LENGTH}
        reasonLabel="Failure Reason"
        reasonPlaceholder="Explain clearly why the payment verification failed (min 10 characters)..."
        loading={actionLoading}
      />
    </div>
  );
}
