import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import type { AdmissionCycle, ApplicationStatus } from '../../data/types';
import { cycleService } from '../../services/cycleService';
import {
  APPLICATION_STATUS_ORDER,
  adminDashboardService,
  type AdminDashboardSummary,
  type PendingTaskItem,
  type ProgramOverviewRow,
  type RecentActivityItem,
} from '../../services/adminDashboardService';
import { AcademicDataManagementSection } from '../../components/admin/AcademicDataManagementSection';
import { LegacyDataImportSection } from '../../components/admin/LegacyDataImportSection';
import { Card } from '../../components/Card';
import { EmptyState } from '../../components/EmptyState';
import { ErrorState } from '../../components/ErrorState';
import { LoadingState } from '../../components/LoadingState';
import { StatCard } from '../../components/StatCard';
import { getStatusLabel } from '../../components/StatusBadge';
import { Table, type TableColumn } from '../../components/Table';

interface AsyncSlice<T> {
  data: T;
  loading: boolean;
  error: string | null;
}

const STATUS_BAR_COLORS: Record<ApplicationStatus, string> = {
  DRAFT: 'bg-slate-400',
  SUBMITTED: 'bg-cou-blue',
  DOC_EXCEPTION: 'bg-cou-amber',
  DOCUMENTS_REJECTED: 'bg-cou-red',
  DOCUMENTS_VERIFIED: 'bg-cou-green',
  PAYMENT_PENDING: 'bg-cou-amber',
  PAYMENT_FAILED: 'bg-cou-red',
  CONFIRMED: 'bg-cou-green',
  ADMIT_CARD_ISSUED: 'bg-cou-green',
  SEAT_ASSIGNED: 'bg-cou-green',
  RESULT_PUBLISHED: 'bg-cou-blue-dark',
};

const UNIT_OVERVIEW_COLUMNS: TableColumn<ProgramOverviewRow>[] = [
  {
    key: 'unitCode',
    header: 'Unit',
    sortable: true,
    render: (row) => <span className="font-semibold text-cou-text-main">{row.unitCode}</span>,
  },
  {
    key: 'name',
    header: 'Name',
    sortable: true,
    render: (row) => <span className="text-cou-text-main">{row.name}</span>,
  },
  {
    key: 'totalSeats',
    header: 'Seats',
    align: 'right',
    tabular: true,
    sortable: true,
    hideOnTablet: true,
    render: (row) => row.totalSeats.toLocaleString(),
  },
  {
    key: 'applicationsCount',
    header: 'Applications',
    align: 'right',
    tabular: true,
    sortable: true,
    render: (row) => row.applicationsCount.toLocaleString(),
  },
  {
    key: 'confirmedCount',
    header: 'Confirmed',
    align: 'right',
    tabular: true,
    sortable: true,
    render: (row) => row.confirmedCount.toLocaleString(),
  },
];

function formatEventTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function AdminDashboardPage() {
  const mountedRef = useRef(true);
  const [cycle, setCycle] = useState<AdmissionCycle | null>(null);
  const [cycleLoading, setCycleLoading] = useState(true);
  const [cycleError, setCycleError] = useState<string | null>(null);

  const [summaryState, setSummaryState] = useState<AsyncSlice<AdminDashboardSummary | null>>({
    data: null,
    loading: true,
    error: null,
  });
  const [tasksState, setTasksState] = useState<AsyncSlice<PendingTaskItem[]>>({
    data: [],
    loading: true,
    error: null,
  });
  const [programsState, setProgramsState] = useState<AsyncSlice<ProgramOverviewRow[]>>({
    data: [],
    loading: true,
    error: null,
  });
  const [activityState, setActivityState] = useState<AsyncSlice<RecentActivityItem[]>>({
    data: [],
    loading: true,
    error: null,
  });

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const loadSummary = useCallback(async (cycleId: string) => {
    setSummaryState((prev) => ({ ...prev, loading: true, error: null }));
    try {
      const data = await adminDashboardService.getSummary(cycleId);
      if (mountedRef.current) {
        setSummaryState({ data, loading: false, error: null });
      }
    } catch {
      if (mountedRef.current) {
        setSummaryState((prev) => ({
          ...prev,
          loading: false,
          error: 'Failed to load cycle summary.',
        }));
      }
    }
  }, []);

  const loadTasks = useCallback(async (cycleId: string) => {
    setTasksState((prev) => ({ ...prev, loading: true, error: null }));
    try {
      const data = await adminDashboardService.getPendingTasks(cycleId);
      if (mountedRef.current) {
        setTasksState({ data, loading: false, error: null });
      }
    } catch {
      if (mountedRef.current) {
        setTasksState((prev) => ({
          ...prev,
          loading: false,
          error: 'Failed to load pending tasks.',
        }));
      }
    }
  }, []);

  const loadPrograms = useCallback(async (cycleId: string) => {
    setProgramsState((prev) => ({ ...prev, loading: true, error: null }));
    try {
      const data = await adminDashboardService.getProgramOverview(cycleId);
      if (mountedRef.current) {
        setProgramsState({ data, loading: false, error: null });
      }
    } catch {
      if (mountedRef.current) {
        setProgramsState((prev) => ({
          ...prev,
          loading: false,
          error: 'Failed to load unit overview.',
        }));
      }
    }
  }, []);

  const loadActivity = useCallback(async () => {
    setActivityState((prev) => ({ ...prev, loading: true, error: null }));
    try {
      const data = await adminDashboardService.getRecentActivity(8);
      if (mountedRef.current) {
        setActivityState({ data, loading: false, error: null });
      }
    } catch {
      if (mountedRef.current) {
        setActivityState((prev) => ({
          ...prev,
          loading: false,
          error: 'Failed to load recent activity.',
        }));
      }
    }
  }, []);

  const loadDashboard = useCallback(async () => {
    setCycleLoading(true);
    setCycleError(null);
    setSummaryState({ data: null, loading: true, error: null });
    setTasksState({ data: [], loading: true, error: null });
    setProgramsState({ data: [], loading: true, error: null });
    setActivityState({ data: [], loading: true, error: null });

    try {
      const activeCycle = await cycleService.getActiveCycle();
      if (!mountedRef.current) return;

      setCycle(activeCycle);
      setCycleLoading(false);

      const cycleId = activeCycle?.id ?? '';
      await Promise.all([
        loadSummary(cycleId),
        loadTasks(cycleId),
        loadPrograms(cycleId),
        loadActivity(),
      ]);
    } catch {
      if (!mountedRef.current) return;
      setCycleLoading(false);
      setCycleError('Unable to load active admission cycle.');
      setSummaryState({ data: null, loading: false, error: 'Failed to load cycle summary.' });
      setTasksState({ data: [], loading: false, error: 'Failed to load pending tasks.' });
      setProgramsState({ data: [], loading: false, error: 'Failed to load unit overview.' });
      setActivityState({ data: [], loading: false, error: 'Failed to load recent activity.' });
    }
  }, [loadActivity, loadPrograms, loadSummary, loadTasks]);

  useEffect(() => {
    void loadDashboard();
  }, [loadDashboard]);

  const activeCycleId = cycle?.id ?? '';
  const summary = summaryState.data;
  const maxStatusCount = summary
    ? Math.max(1, ...APPLICATION_STATUS_ORDER.map((status) => summary.applicationsByStatus[status] ?? 0))
    : 1;

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <header className="flex flex-col gap-1 sm:flex-row sm:items-baseline sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-cou-text-main">
            Admin Dashboard
          </h1>
          <p className="mt-1 text-sm text-cou-text-muted tabular-nums">
            {cycleLoading
              ? 'Loading active cycle...'
              : cycle
                ? `Admission Cycle: ${cycle.name} · ${getStatusLabel(cycle.status)}`
                : 'No active admission cycle configured'}
          </p>
        </div>
      </header>

      {cycleError && <ErrorState message={cycleError} onRetry={() => void loadDashboard()} />}

      {/* Overview Section */}
      <section aria-labelledby="overview-section-heading" className="space-y-4">
        <div className="cou-section-banner">
          <h2 id="overview-section-heading" className="text-base font-semibold text-white">
            Overview
          </h2>
        </div>

        {summaryState.loading ? (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {Array.from({ length: 8 }).map((_, idx) => (
              <div
                key={idx}
                className="rounded-[4px] border border-cou-border bg-cou-surface p-4"
                aria-hidden="true"
              >
                <div className="h-3.5 w-28 animate-pulse rounded bg-cou-border" />
                <div className="mt-2.5 h-7 w-20 animate-pulse rounded bg-cou-bg-page" />
              </div>
            ))}
          </div>
        ) : summaryState.error ? (
          <ErrorState
            message={summaryState.error}
            onRetry={() => void loadSummary(activeCycleId)}
          />
        ) : summary ? (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard
              label="Total Applicants"
              value={summary.totalApplicants.toLocaleString()}
              caption="Registered accounts"
            />
            <StatCard
              label="Applications Submitted"
              value={summary.totalApplications.toLocaleString()}
              caption={
                summary.applicationsByStatus.DRAFT > 0
                  ? `${summary.applicationsByStatus.DRAFT.toLocaleString()} in draft`
                  : 'Current cycle'
              }
            />
            <StatCard
              label="Verified Payments"
              value={summary.verifiedPayments.toLocaleString()}
              caption="Paid transactions"
            />
            <StatCard
              label="Total Collected"
              value={`BDT ${summary.totalCollected.toLocaleString()}`}
              caption="Verified fee revenue"
            />
            <StatCard
              label="Document Exceptions"
              value={summary.pendingDocumentExceptions.toLocaleString()}
              caption="Awaiting admin review"
            />
            <StatCard
              label="Seats Assigned"
              value={summary.seatsAssigned.toLocaleString()}
              caption={`${summary.seatCoverage}% coverage`}
            />
            <StatCard
              label="Results Published"
              value={summary.resultsPublished.toLocaleString()}
              caption="Published records"
            />
            <StatCard
              label="Confirmed Applications"
              value={summary.confirmedApplications.toLocaleString()}
              caption="Eligible for exam"
            />
          </div>
        ) : null}
      </section>

      {/* Lower Cards Grid: 1 col mobile, 2 cols tablet, 8/4 split desktop */}
      <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-12 lg:items-start">
        {/* Pending Tasks */}
        <Card
          title="Pending Tasks"
          className="md:col-span-1 lg:col-span-8 lg:col-start-1"
        >
          {tasksState.loading ? (
            <LoadingState rows={3} label="Loading pending tasks..." />
          ) : tasksState.error ? (
            <ErrorState
              message={tasksState.error}
              onRetry={() => void loadTasks(activeCycleId)}
            />
          ) : tasksState.data.length === 0 ? (
            <EmptyState
              title="No pending tasks"
              description="Document exceptions, payment verifications, seat allocations, marks, and result publications are up to date."
            />
          ) : (
            <ul className="divide-y divide-cou-border">
              {tasksState.data.map((task) => (
                <li
                  key={task.id}
                  className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-cou-text-main tabular-nums">
                      {task.label}
                    </p>
                  </div>
                  <Link
                    to={task.to}
                    className="inline-flex min-h-[44px] lg:min-h-[36px] items-center gap-1.5 rounded-[4px] border border-cou-border bg-white px-3 py-1.5 text-xs font-semibold text-cou-blue hover:bg-cou-blue-light whitespace-nowrap shrink-0"
                  >
                    <span>{task.actionLabel}</span>
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>

        {/* Applications by Status */}
        <Card
          title="Applications by Status"
          className="md:col-span-1 lg:col-span-8 lg:col-start-1"
        >
          {summaryState.loading ? (
            <LoadingState rows={5} label="Loading application status breakdown..." />
          ) : summaryState.error ? (
            <ErrorState
              message={summaryState.error}
              onRetry={() => void loadSummary(activeCycleId)}
            />
          ) : !summary || summary.totalApplications === 0 ? (
            <EmptyState
              title="No applications yet"
              description="Status counts across the admission lifecycle will appear once applications are created."
            />
          ) : (
            <ul className="space-y-3" aria-label="Applications count by status">
              {APPLICATION_STATUS_ORDER.map((status) => {
                const count = summary.applicationsByStatus[status] ?? 0;
                const widthPercent =
                  count === 0 ? 0 : Math.max(3, Math.round((count / maxStatusCount) * 100));
                const label = getStatusLabel(status);

                return (
                  <li key={status} className="space-y-1">
                    <div className="flex items-center justify-between gap-3 text-xs">
                      <span className="font-medium text-cou-text-main">{label}</span>
                      <span className="font-semibold text-cou-text-main tabular-nums">
                        {count.toLocaleString()}
                      </span>
                    </div>
                    <div
                      className="h-2 w-full overflow-hidden rounded-[2px] border border-cou-border/70 bg-cou-bg-page"
                      role="progressbar"
                      aria-label={`${label}: ${count} applications`}
                      aria-valuenow={count}
                      aria-valuemin={0}
                      aria-valuemax={maxStatusCount}
                    >
                      <div
                        className={`h-full rounded-[1px] transition-all ${STATUS_BAR_COLORS[status]}`}
                        style={{ width: `${widthPercent}%` }}
                      />
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>

        {/* Unit Overview */}
        <Card
          title="Unit Overview"
          className="md:col-span-1 lg:col-span-8 lg:col-start-1"
        >
          <Table
            caption="Program unit seat capacity, applications, and confirmed counts"
            columns={UNIT_OVERVIEW_COLUMNS}
            rows={programsState.data}
            rowKey={(row) => row.id}
            loading={programsState.loading}
            error={programsState.error}
            onRetry={() => void loadPrograms(activeCycleId)}
            emptyTitle="No units configured"
            emptyDescription="Configure admission units for the active cycle in Cycles and Programs."
          />
        </Card>

        {/* Recent Activity */}
        <Card
          title="Recent Activity"
          className="md:col-span-1 lg:col-span-4 lg:col-start-9 lg:row-start-1 lg:row-span-3"
        >
          {activityState.loading ? (
            <LoadingState rows={5} label="Loading recent activity..." />
          ) : activityState.error ? (
            <ErrorState
              message={activityState.error}
              onRetry={() => void loadActivity()}
            />
          ) : activityState.data.length === 0 ? (
            <EmptyState
              title="No recent activity"
              description="Application updates, fee payments, and administrative audit events will appear here."
            />
          ) : (
            <ul className="divide-y divide-cou-border">
              {activityState.data.map((item) => (
                <li key={item.id} className="py-3 first:pt-0 last:pb-0">
                  <div className="flex items-center justify-between gap-2 text-xs text-cou-text-muted">
                    <span className="truncate font-medium text-cou-text-main">
                      {item.actorLabel}
                    </span>
                    <time
                      dateTime={item.timestamp}
                      className="shrink-0 tabular-nums"
                    >
                      {formatEventTimestamp(item.timestamp)}
                    </time>
                  </div>
                  <p className="mt-1 text-xs text-cou-text-muted leading-relaxed">
                    {item.text}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      {/* Student Academic Data Management */}
      <AcademicDataManagementSection />

      {/* One-Time Legacy Browser Data Import */}
      <LegacyDataImportSection onImportComplete={loadDashboard} />
    </div>
  );
}
