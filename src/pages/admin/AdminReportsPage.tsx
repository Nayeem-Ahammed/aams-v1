import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Download, Printer } from 'lucide-react';
import {
  Breadcrumb,
  Button,
  Card,
  DateInput,
  ErrorState,
  LoadingState,
  Select,
  StatCard,
  StatusBadge,
  Table,
  Tabs,
  type TableColumn,
} from '../../components';
import type { Program } from '../../data/types';
import {
  adminReportService,
  buildReportCsv,
  type ApplicationsSummaryReportRow,
  type MeritListReportRow,
  type PaymentReconciliationReport,
  type PaymentReconciliationRow,
  type SeatRosterReportRow,
  type UnitWiseApplicantReportRow,
} from '../../services/adminReportService';
import { cycleService } from '../../services/cycleService';
import { programService } from '../../services/programService';

type ReportTab =
  | 'unit_applicants'
  | 'payment_reconciliation'
  | 'seat_roster'
  | 'merit_list'
  | 'applications_summary';

function downloadCsv(filename: string, content: string): void {
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function AdminReportsPage() {
  const mountedRef = useRef(true);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [programs, setPrograms] = useState<Program[]>([]);

  const [tab, setTab] = useState<ReportTab>('unit_applicants');
  const [programId, setProgramId] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [dateFilter, setDateFilter] = useState<string>('');

  const [reportLoading, setReportLoading] = useState(false);
  const [reportError, setReportError] = useState<string | null>(null);

  const [applicantRows, setApplicantRows] = useState<UnitWiseApplicantReportRow[]>([]);
  const [paymentReport, setPaymentReport] = useState<PaymentReconciliationReport>({
    rows: [],
    paidCount: 0,
    paidTotalAmount: 0,
    pendingTotalAmount: 0,
    failedTotalAmount: 0,
  });
  const [seatRows, setSeatRows] = useState<SeatRosterReportRow[]>([]);
  const [meritRows, setMeritRows] = useState<MeritListReportRow[]>([]);
  const [summaryRows, setSummaryRows] = useState<ApplicationsSummaryReportRow[]>([]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      document.body.classList.remove('aams-printing-report');
    };
  }, []);

  const loadPrograms = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const cycle = await cycleService.getActiveCycle();
      const progs = await programService.getProgramsByCycle(cycle?.id);
      if (!mountedRef.current) return;
      setPrograms(progs);
      setLoading(false);
    } catch (err) {
      if (mountedRef.current) {
        setError(err instanceof Error ? err.message : 'Unable to load reports.');
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    void loadPrograms();
  }, [loadPrograms]);

  const loadReport = useCallback(async () => {
    setReportLoading(true);
    setReportError(null);
    const filters = {
      programId,
      status: statusFilter,
      date: dateFilter,
    };
    try {
      if (tab === 'unit_applicants') {
        const rows = await adminReportService.getUnitWiseApplicantsReport(filters);
        if (mountedRef.current) setApplicantRows(rows);
      } else if (tab === 'payment_reconciliation') {
        const rep = await adminReportService.getPaymentReconciliationReport(filters);
        if (mountedRef.current) setPaymentReport(rep);
      } else if (tab === 'seat_roster') {
        const rows = await adminReportService.getSeatRosterReport(filters);
        if (mountedRef.current) setSeatRows(rows);
      } else if (tab === 'merit_list') {
        const rows = await adminReportService.getMeritListReport(filters);
        if (mountedRef.current) setMeritRows(rows);
      } else {
        const rows = await adminReportService.getApplicationsSummaryReport(filters);
        if (mountedRef.current) setSummaryRows(rows);
      }
      if (mountedRef.current) setReportLoading(false);
    } catch (err) {
      if (mountedRef.current) {
        setReportError(err instanceof Error ? err.message : 'Failed to generate report.');
        setReportLoading(false);
      }
    }
  }, [tab, programId, statusFilter, dateFilter]);

  useEffect(() => {
    if (!loading) {
      void loadReport();
    }
  }, [loading, loadReport]);

  const handleTabChange = (nextTab: string) => {
    setTab(nextTab as ReportTab);
    setStatusFilter('ALL');
  };

  const handlePrint = () => {
    document.body.classList.add('aams-printing-report');
    const cleanup = () => {
      document.body.classList.remove('aams-printing-report');
      window.removeEventListener('afterprint', cleanup);
    };
    window.addEventListener('afterprint', cleanup);
    window.print();
    window.setTimeout(cleanup, 800);
  };

  const handleExportCsv = () => {
    if (tab === 'unit_applicants') {
      const csv = buildReportCsv(
        [
          'Application No',
          'Unit',
          'Program',
          'Applicant Name',
          'Email',
          'Phone',
          'SSC GPA',
          'HSC GPA',
          'Status',
          'Submitted Date',
        ],
        applicantRows.map((r) => [
          r.applicationNo,
          r.unitCode,
          r.programName,
          r.applicantName,
          r.email,
          r.phone,
          r.sscGpa.toFixed(2),
          r.hscGpa.toFixed(2),
          r.status,
          r.submittedAt,
        ])
      );
      downloadCsv('unit_wise_applicants_report.csv', csv);
    } else if (tab === 'payment_reconciliation') {
      const csv = buildReportCsv(
        [
          'Invoice No',
          'Transaction ID',
          'Application No',
          'Unit',
          'Applicant Name',
          'Method',
          'Amount (BDT)',
          'Status',
          'Date',
        ],
        paymentReport.rows.map((r) => [
          r.invoiceNo,
          r.transactionId,
          r.applicationNo,
          r.unitCode,
          r.applicantName,
          r.method,
          r.amount,
          r.status,
          r.paidAt,
        ])
      );
      downloadCsv('payment_reconciliation_report.csv', csv);
    } else if (tab === 'seat_roster') {
      const csv = buildReportCsv(
        [
          'Unit',
          'Roll Number',
          'Applicant Name',
          'Application No',
          'Center',
          'Building',
          'Room',
          'Seat',
          'Exam Date',
          'Exam Time',
          'Published',
        ],
        seatRows.map((r) => [
          r.unitCode,
          r.rollNumber,
          r.applicantName,
          r.applicationNo,
          r.centerName,
          r.buildingName,
          r.roomNumber,
          r.seatNumber,
          r.examDate,
          r.examTime,
          r.isPublished ? 'Yes' : 'No',
        ])
      );
      downloadCsv('seat_roster_report.csv', csv);
    } else if (tab === 'merit_list') {
      const csv = buildReportCsv(
        [
          'Unit',
          'Position',
          'Roll Number',
          'Applicant Name',
          'Application No',
          'Total Marks',
          'Grade',
          'GPA',
          'Tie Status',
          'Published',
        ],
        meritRows.map((r) => [
          r.unitCode,
          r.meritPosition ?? '—',
          r.rollNumber,
          r.applicantName,
          r.applicationNo,
          r.totalMarks,
          r.grade,
          r.gpa,
          r.tieStatus,
          r.isPublished ? 'Yes' : 'No',
        ])
      );
      downloadCsv('merit_list_report.csv', csv);
    } else {
      const csv = buildReportCsv(
        [
          'Unit',
          'Program Name',
          'Total Seats',
          'Total Applications',
          'Confirmed+',
          'Admit Cards',
          'Seats Allocated',
          'Results Published',
          'Total Collected (BDT)',
        ],
        summaryRows.map((r) => [
          r.unitCode,
          r.programName,
          r.totalSeats,
          r.totalApplications,
          r.confirmedOrLater,
          r.admitCardsIssued,
          r.seatsAllocated,
          r.resultsPublished,
          r.totalCollectedBdt,
        ])
      );
      downloadCsv('applications_summary_report.csv', csv);
    }
  };

  const activeRowCount = useMemo(() => {
    if (tab === 'unit_applicants') return applicantRows.length;
    if (tab === 'payment_reconciliation') return paymentReport.rows.length;
    if (tab === 'seat_roster') return seatRows.length;
    if (tab === 'merit_list') return meritRows.length;
    return summaryRows.length;
  }, [tab, applicantRows, paymentReport, seatRows, meritRows, summaryRows]);

  const statusOptions = useMemo(() => {
    if (tab === 'unit_applicants') {
      return [
        { value: 'ALL', label: 'All Statuses' },
        { value: 'SUBMITTED', label: 'Submitted' },
        { value: 'DOC_EXCEPTION', label: 'Doc Exception' },
        { value: 'DOCUMENTS_VERIFIED', label: 'Documents Verified' },
        { value: 'CONFIRMED', label: 'Confirmed' },
        { value: 'ADMIT_CARD_ISSUED', label: 'Admit Card Issued' },
        { value: 'SEAT_ASSIGNED', label: 'Seat Assigned' },
        { value: 'RESULT_PUBLISHED', label: 'Result Published' },
      ];
    }
    if (tab === 'payment_reconciliation') {
      return [
        { value: 'ALL', label: 'All Payment Statuses' },
        { value: 'PAID', label: 'Paid' },
        { value: 'PENDING', label: 'Pending' },
        { value: 'FAILED', label: 'Failed' },
      ];
    }
    if (tab === 'seat_roster') {
      return [
        { value: 'ALL', label: 'All Seat Plans' },
        { value: 'PUBLISHED', label: 'Published Only' },
        { value: 'ALLOCATED', label: 'Allocated (Unpublished)' },
      ];
    }
    if (tab === 'merit_list') {
      return [
        { value: 'ALL', label: 'All Merit Entries' },
        { value: 'PUBLISHED', label: 'Published Only' },
        { value: 'UNPUBLISHED', label: 'Unpublished Only' },
      ];
    }
    return [{ value: 'ALL', label: 'All Units' }];
  }, [tab]);

  const applicantCols: TableColumn<UnitWiseApplicantReportRow>[] = [
    {
      key: 'applicationNo',
      header: 'Application No',
      tabular: true,
      sortable: true,
      render: (r) => <span className="font-semibold">{r.applicationNo}</span>,
    },
    {
      key: 'unitCode',
      header: 'Unit',
      render: (r) => `Unit ${r.unitCode}`,
    },
    {
      key: 'applicantName',
      header: 'Applicant Name',
      sortable: true,
      render: (r) => r.applicantName,
    },
    {
      key: 'sscGpa',
      header: 'SSC / HSC GPA',
      tabular: true,
      hideOnTablet: true,
      render: (r) => `${r.sscGpa.toFixed(2)} / ${r.hscGpa.toFixed(2)}`,
    },
    {
      key: 'status',
      header: 'Status',
      render: (r) => <StatusBadge status={r.status} />,
    },
    {
      key: 'submittedAt',
      header: 'Date',
      tabular: true,
      render: (r) => r.submittedAt,
    },
  ];

  const paymentCols: TableColumn<PaymentReconciliationRow>[] = [
    {
      key: 'invoiceNo',
      header: 'Invoice No',
      tabular: true,
      render: (r) => <span className="font-semibold">{r.invoiceNo}</span>,
    },
    {
      key: 'transactionId',
      header: 'Transaction ID',
      tabular: true,
      hideOnTablet: true,
      render: (r) => r.transactionId,
    },
    {
      key: 'applicantName',
      header: 'Applicant',
      render: (r) => `${r.applicantName} (Unit ${r.unitCode})`,
    },
    {
      key: 'method',
      header: 'Method',
      hideOnTablet: true,
      render: (r) => r.method,
    },
    {
      key: 'amount',
      header: 'Amount (BDT)',
      align: 'right',
      tabular: true,
      render: (r) => r.amount.toLocaleString(),
    },
    {
      key: 'status',
      header: 'Status',
      render: (r) => <StatusBadge status={r.status} />,
    },
    {
      key: 'paidAt',
      header: 'Date',
      tabular: true,
      render: (r) => r.paidAt,
    },
  ];

  const seatCols: TableColumn<SeatRosterReportRow>[] = [
    {
      key: 'unitCode',
      header: 'Unit',
      render: (r) => `Unit ${r.unitCode}`,
    },
    {
      key: 'rollNumber',
      header: 'Roll',
      tabular: true,
      render: (r) => <span className="font-semibold">{r.rollNumber}</span>,
    },
    {
      key: 'applicantName',
      header: 'Applicant',
      render: (r) => r.applicantName,
    },
    {
      key: 'centerName',
      header: 'Center / Room',
      render: (r) => `${r.centerName} · Rm ${r.roomNumber}`,
    },
    {
      key: 'seatNumber',
      header: 'Seat #',
      align: 'right',
      tabular: true,
      render: (r) => r.seatNumber,
    },
    {
      key: 'isPublished',
      header: 'Visibility',
      render: (r) => (
        <StatusBadge status={r.isPublished ? 'PUBLISHED' : 'UNPUBLISHED'} />
      ),
    },
  ];

  const meritCols: TableColumn<MeritListReportRow>[] = [
    {
      key: 'unitCode',
      header: 'Unit',
      render: (r) => `Unit ${r.unitCode}`,
    },
    {
      key: 'meritPosition',
      header: 'Position',
      align: 'right',
      tabular: true,
      render: (r) => (
        <span className="font-bold text-cou-blue-dark">
          {r.meritPosition ?? '—'}
        </span>
      ),
    },
    {
      key: 'rollNumber',
      header: 'Roll',
      tabular: true,
      render: (r) => <span className="font-semibold">{r.rollNumber}</span>,
    },
    {
      key: 'applicantName',
      header: 'Applicant',
      render: (r) => r.applicantName,
    },
    {
      key: 'totalMarks',
      header: 'Total Marks',
      align: 'right',
      tabular: true,
      render: (r) => r.totalMarks,
    },
    {
      key: 'grade',
      header: 'Grade / GPA',
      tabular: true,
      hideOnTablet: true,
      render: (r) => (r.grade === '—' ? '—' : `${r.grade} (${r.gpa})`),
    },
    {
      key: 'isPublished',
      header: 'Published',
      render: (r) => (
        <StatusBadge status={r.isPublished ? 'PUBLISHED' : 'UNPUBLISHED'} />
      ),
    },
  ];

  const summaryCols: TableColumn<ApplicationsSummaryReportRow>[] = [
    {
      key: 'unitCode',
      header: 'Unit',
      render: (r) => <span className="font-semibold">Unit {r.unitCode}</span>,
    },
    {
      key: 'programName',
      header: 'Program',
      render: (r) => r.programName,
    },
    {
      key: 'totalSeats',
      header: 'Seats',
      align: 'right',
      tabular: true,
      render: (r) => r.totalSeats,
    },
    {
      key: 'totalApplications',
      header: 'Applications',
      align: 'right',
      tabular: true,
      render: (r) => r.totalApplications,
    },
    {
      key: 'confirmedOrLater',
      header: 'Confirmed+',
      align: 'right',
      tabular: true,
      render: (r) => r.confirmedOrLater,
    },
    {
      key: 'resultsPublished',
      header: 'Results Pub.',
      align: 'right',
      tabular: true,
      hideOnTablet: true,
      render: (r) => r.resultsPublished,
    },
    {
      key: 'totalCollectedBdt',
      header: 'Collected (BDT)',
      align: 'right',
      tabular: true,
      render: (r) => r.totalCollectedBdt.toLocaleString(),
    },
  ];

  if (loading) {
    return <LoadingState rows={5} label="Loading reports center..." />;
  }

  if (error) {
    return <ErrorState message={error} onRetry={() => void loadPrograms()} />;
  }

  return (
    <div className="mx-auto max-w-[1280px] space-y-6">
      <header className="aams-no-print flex flex-col gap-3 border-b border-cou-border pb-4 md:flex-row md:items-end md:justify-between">
        <div className="space-y-1.5">
          <Breadcrumb
            items={[
              { label: 'Admin', to: '/admin/dashboard' },
              { label: 'Reports' },
            ]}
          />
          <h1 className="text-2xl font-bold tracking-tight text-cou-text-main">
            Reports &amp; Reconciliation
          </h1>
          <p className="text-sm text-cou-text-muted">
            Filter, preview, print, and export CSV reports across applications, payments, seats, and merit lists.
          </p>
        </div>

        <div className="flex flex-wrap gap-2.5">
          <Button
            type="button"
            variant="secondary"
            disabled={activeRowCount === 0}
            onClick={handleExportCsv}
          >
            <Download className="h-4 w-4" aria-hidden="true" />
            <span>Export CSV</span>
          </Button>
          <Button
            type="button"
            variant="primary-blue"
            disabled={activeRowCount === 0}
            onClick={handlePrint}
          >
            <Printer className="h-4 w-4" aria-hidden="true" />
            <span>Print Report</span>
          </Button>
        </div>
      </header>

      <div className="aams-no-print">
        <Tabs
          activeId={tab}
          onChange={handleTabChange}
          ariaLabel="Report Categories"
          items={[
            { id: 'unit_applicants', label: 'Unit-wise Applicants' },
            { id: 'payment_reconciliation', label: 'Payment Reconciliation' },
            { id: 'seat_roster', label: 'Seat Roster' },
            { id: 'merit_list', label: 'Merit List' },
            { id: 'applications_summary', label: 'Applications Summary' },
          ]}
        />
      </div>

      {/* Filters */}
      <Card banner="Report Filters" className="aams-no-print">
        <div className="grid grid-cols-1 gap-3 md:grid-cols-4 md:items-end">
          <Select
            label="Unit / Program"
            value={programId}
            onChange={(e) => setProgramId(e.target.value)}
            options={[
              { value: 'ALL', label: 'All Units' },
              ...programs.map((p) => ({
                value: p.id,
                label: `Unit ${p.unitCode} — ${p.name}`,
              })),
            ]}
          />

          <Select
            label="Status Filter"
            disabled={tab === 'applications_summary'}
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            options={statusOptions}
          />

          <DateInput
            label="Date Filter (Optional)"
            disabled={tab === 'applications_summary'}
            value={dateFilter}
            onChange={(e) => setDateFilter(e.target.value)}
          />

          <Button
            type="button"
            variant="secondary"
            onClick={() => {
              setProgramId('ALL');
              setStatusFilter('ALL');
              setDateFilter('');
            }}
          >
            Clear Filters
          </Button>
        </div>
      </Card>

      <div className="aams-print-report-root space-y-5">
        {tab === 'payment_reconciliation' && (
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            <StatCard label="Paid Invoices" value={paymentReport.paidCount} />
            <StatCard
              label="Paid Total (BDT)"
              value={`BDT ${paymentReport.paidTotalAmount.toLocaleString()}`}
            />
            <StatCard
              label="Pending Total (BDT)"
              value={`BDT ${paymentReport.pendingTotalAmount.toLocaleString()}`}
            />
            <StatCard
              label="Failed Total (BDT)"
              value={`BDT ${paymentReport.failedTotalAmount.toLocaleString()}`}
            />
          </div>
        )}

        <Card banner="Report Preview">
          {reportError ? (
            <ErrorState message={reportError} onRetry={() => void loadReport()} />
          ) : tab === 'unit_applicants' ? (
            <Table
              loading={reportLoading}
              columns={applicantCols}
              rows={applicantRows}
              rowKey={(r) => r.applicationId}
              pagination
              pageSize={12}
              emptyTitle="No matching applicant records"
              emptyDescription="Adjust filters or submit unit applications to see report rows."
            />
          ) : tab === 'payment_reconciliation' ? (
            <Table
              loading={reportLoading}
              columns={paymentCols}
              rows={paymentReport.rows}
              rowKey={(r) => r.paymentId}
              pagination
              pageSize={12}
              emptyTitle="No matching payment records"
              emptyDescription="Payment invoices and transactions matching these filters will appear here."
            />
          ) : tab === 'seat_roster' ? (
            <Table
              loading={reportLoading}
              columns={seatCols}
              rows={seatRows}
              rowKey={(r) => r.seatPlanId}
              pagination
              pageSize={12}
              emptyTitle="No matching seat assignments"
              emptyDescription="Allocate exam seats for confirmed applicants to generate a seat roster."
            />
          ) : tab === 'merit_list' ? (
            <Table
              loading={reportLoading}
              columns={meritCols}
              rows={meritRows}
              rowKey={(r) => r.resultId}
              pagination
              pageSize={12}
              emptyTitle="No matching merit entries"
              emptyDescription="Calculate results for an admission unit to populate merit list rows."
            />
          ) : (
            <Table
              loading={reportLoading}
              columns={summaryCols}
              rows={summaryRows}
              rowKey={(r) => r.programId}
              emptyTitle="No unit summaries available"
              emptyDescription="Configure admission units to view aggregate summaries."
            />
          )}
        </Card>
      </div>
    </div>
  );
}
