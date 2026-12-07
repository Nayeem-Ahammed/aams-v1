import { useCallback, useEffect, useRef, useState } from 'react';
import { Eye, UserCheck, UserX } from 'lucide-react';
import {
  Alert,
  Breadcrumb,
  Button,
  Card,
  ConfirmDialog,
  ErrorState,
  InfoRow,
  LoadingState,
  Modal,
  SearchInput,
  Select,
  StatusBadge,
  Table,
  useToast,
  type TableColumn,
} from '../../components';
import { MIN_ACCOUNT_STATUS_REASON_LENGTH } from '../../data/resultRules';
import type { ApplicationStatus, User } from '../../data/types';
import {
  adminApplicantService,
  type AdminApplicantDetail,
  type AdminApplicantListItem,
} from '../../services/adminApplicantService';
import { authService } from '../../services/authService';

export function AdminApplicantsPage() {
  const mountedRef = useRef(true);
  const toast = useToast();

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [rows, setRows] = useState<AdminApplicantListItem[]>([]);

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [accountFilter, setAccountFilter] = useState<'ALL' | 'ACTIVE' | 'INACTIVE'>('ALL');

  const [detailOpen, setDetailOpen] = useState(false);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [detail, setDetail] = useState<AdminApplicantDetail | null>(null);

  const [statusDialogOpen, setStatusDialogOpen] = useState(false);
  const [togglingStatus, setTogglingStatus] = useState(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const loadApplicants = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [user, list] = await Promise.all([
        authService.getCurrentUser(),
        adminApplicantService.listApplicants({
          search,
          status: statusFilter as 'ALL' | ApplicationStatus | 'NO_APPLICATION',
          accountState: accountFilter,
        }),
      ]);
      if (!mountedRef.current) return;
      setCurrentUser(user);
      setRows(list);
      setLoading(false);
    } catch (err) {
      if (mountedRef.current) {
        setError(err instanceof Error ? err.message : 'Unable to load applicants.');
        setLoading(false);
      }
    }
  }, [search, statusFilter, accountFilter]);

  useEffect(() => {
    void loadApplicants();
  }, [loadApplicants]);

  const openDetail = async (applicantId: string) => {
    setDetailOpen(true);
    setDetailLoading(true);
    setDetailError(null);
    try {
      const data = await adminApplicantService.getApplicantDetail(applicantId);
      if (mountedRef.current) {
        setDetail(data);
        setDetailLoading(false);
      }
    } catch (err) {
      if (mountedRef.current) {
        setDetailError(
          err instanceof Error ? err.message : 'Failed to load applicant detail.'
        );
        setDetailLoading(false);
      }
    }
  };

  const handleToggleAccountStatus = async (reason?: string) => {
    if (!detail || !currentUser || !reason) return;
    const targetNextActive = !detail.user.isActive;
    setTogglingStatus(true);
    try {
      await adminApplicantService.setApplicantAccountActive(
        detail.applicant.id,
        targetNextActive,
        reason,
        currentUser.id
      );
      toast.success(
        targetNextActive
          ? `Activated account for ${detail.user.fullName}.`
          : `Deactivated account for ${detail.user.fullName}.`
      );
      setStatusDialogOpen(false);
      await Promise.all([openDetail(detail.applicant.id), loadApplicants()]);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to update account status.');
    } finally {
      setTogglingStatus(false);
    }
  };

  const columns: TableColumn<AdminApplicantListItem>[] = [
    {
      key: 'fullName',
      header: 'Applicant Name',
      sortable: true,
      render: (r) => (
        <div>
          <p className="font-semibold text-cou-text-main">{r.fullName}</p>
          <p className="text-xs text-cou-text-muted">{r.email}</p>
        </div>
      ),
    },
    {
      key: 'phone',
      header: 'Phone',
      tabular: true,
      hideOnTablet: true,
      render: (r) => r.phone,
    },
    {
      key: 'applicationNo',
      header: 'Application / Unit',
      tabular: true,
      render: (r) =>
        r.applicationId ? `${r.applicationNo} (Unit ${r.unitCode})` : 'No application',
    },
    {
      key: 'rollNumber',
      header: 'Roll',
      tabular: true,
      hideOnTablet: true,
      render: (r) => r.rollNumber,
    },
    {
      key: 'applicationStatus',
      header: 'App Status',
      render: (r) =>
        r.applicationStatus ? (
          <StatusBadge status={r.applicationStatus} />
        ) : (
          <span className="text-xs text-cou-text-muted">Not started</span>
        ),
    },
    {
      key: 'isActive',
      header: 'Account',
      render: (r) => (
        <StatusBadge status={r.isActive ? 'ACTIVE' : 'INACTIVE'} />
      ),
    },
    {
      key: 'actions',
      header: 'Details',
      align: 'right',
      render: (r) => (
        <Button
          type="button"
          variant="secondary"
          className="md:!min-h-[34px] !px-2.5 !py-1 text-xs"
          onClick={(e) => {
            e.stopPropagation();
            void openDetail(r.applicantId);
          }}
        >
          <Eye className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Inspect</span>
        </Button>
      ),
    },
  ];

  return (
    <div className="mx-auto max-w-[1280px] space-y-6">
      <header className="space-y-1.5 border-b border-cou-border pb-4">
        <Breadcrumb
          items={[
            { label: 'Admin', to: '/admin/dashboard' },
            { label: 'Applicants' },
          ]}
        />
        <h1 className="text-2xl font-bold tracking-tight text-cou-text-main">
          Applicants Directory
        </h1>
        <p className="text-sm text-cou-text-muted">
          Search registered applicants, inspect academic &amp; application records, and activate or deactivate accounts.
        </p>
      </header>

      <Card banner="Search & Filters">
        <div className="grid grid-cols-1 gap-3 md:grid-cols-12 md:items-end">
          <div className="md:col-span-6">
            <SearchInput
              value={search}
              onChange={setSearch}
              placeholder="Search by name, email, phone, application no, or roll..."
            />
          </div>
          <div className="md:col-span-3">
            <Select
              label="Application Status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              options={[
                { value: 'ALL', label: 'All Applicants' },
                { value: 'NO_APPLICATION', label: 'No Application Yet' },
                { value: 'DRAFT', label: 'Draft' },
                { value: 'SUBMITTED', label: 'Submitted' },
                { value: 'DOC_EXCEPTION', label: 'Document Exception' },
                { value: 'DOCUMENTS_VERIFIED', label: 'Documents Verified' },
                { value: 'PAYMENT_PENDING', label: 'Payment Pending' },
                { value: 'CONFIRMED', label: 'Confirmed' },
                { value: 'ADMIT_CARD_ISSUED', label: 'Admit Card Issued' },
                { value: 'SEAT_ASSIGNED', label: 'Seat Assigned' },
                { value: 'RESULT_PUBLISHED', label: 'Result Published' },
              ]}
            />
          </div>
          <div className="md:col-span-3">
            <Select
              label="Account State"
              value={accountFilter}
              onChange={(e) =>
                setAccountFilter(e.target.value as 'ALL' | 'ACTIVE' | 'INACTIVE')
              }
              options={[
                { value: 'ALL', label: 'All Accounts' },
                { value: 'ACTIVE', label: 'Active Only' },
                { value: 'INACTIVE', label: 'Deactivated Only' },
              ]}
            />
          </div>
        </div>
      </Card>

      <Card banner={`Registered Applicants (${rows.length})`}>
        {error ? (
          <ErrorState message={error} onRetry={() => void loadApplicants()} />
        ) : (
          <Table
            loading={loading}
            columns={columns}
            rows={rows}
            rowKey={(r) => r.applicantId}
            pagination
            pageSize={12}
            onRowClick={(r) => void openDetail(r.applicantId)}
            emptyTitle="No applicants found"
            emptyDescription="No registered applicants match your search or filters."
          />
        )}
      </Card>

      <Modal
        open={detailOpen}
        onClose={() => setDetailOpen(false)}
        title={detail ? `Applicant — ${detail.user.fullName}` : 'Applicant Details'}
        size="lg"
        footer={
          detail ? (
            <>
              <Button
                type="button"
                variant="secondary"
                onClick={() => setDetailOpen(false)}
              >
                Close
              </Button>
              <Button
                type="button"
                variant={detail.user.isActive ? 'danger' : 'apply-green'}
                onClick={() => setStatusDialogOpen(true)}
              >
                {detail.user.isActive ? (
                  <>
                    <UserX className="h-4 w-4" aria-hidden="true" />
                    <span>Deactivate Account</span>
                  </>
                ) : (
                  <>
                    <UserCheck className="h-4 w-4" aria-hidden="true" />
                    <span>Activate Account</span>
                  </>
                )}
              </Button>
            </>
          ) : undefined
        }
      >
        {detailLoading ? (
          <LoadingState rows={4} label="Loading applicant profile..." />
        ) : detailError ? (
          <ErrorState message={detailError} />
        ) : detail ? (
          <div className="space-y-5">
            {!detail.user.isActive && (
              <Alert
                variant="warning"
                title="Account Deactivated"
                message="This applicant cannot log in until an Admin reactivates their account."
              />
            )}

            <div>
              <h3 className="mb-2 text-xs font-bold uppercase tracking-wide text-cou-text-muted">
                User Account
              </h3>
              <dl className="divide-y divide-cou-border rounded-[4px] border border-cou-border px-3.5">
                <InfoRow label="Full Name" value={detail.user.fullName} tabular={false} />
                <InfoRow label="Email" value={detail.user.email} tabular={false} />
                <InfoRow label="Phone" value={detail.user.phone} />
                <InfoRow
                  label="Account Status"
                  value={
                    <StatusBadge
                      status={detail.user.isActive ? 'ACTIVE' : 'INACTIVE'}
                    />
                  }
                  tabular={false}
                />
              </dl>
            </div>

            {detail.academicRecord && (
              <div>
                <h3 className="mb-2 text-xs font-bold uppercase tracking-wide text-cou-text-muted">
                  Academic Record
                </h3>
                <dl className="divide-y divide-cou-border rounded-[4px] border border-cou-border px-3.5">
                  <InfoRow
                    label="SSC"
                    value={`${detail.academicRecord.sscBoard} (${detail.academicRecord.sscYear}) · GPA ${detail.academicRecord.sscGpa.toFixed(2)}`}
                  />
                  <InfoRow
                    label="HSC"
                    value={`${detail.academicRecord.hscBoard} (${detail.academicRecord.hscYear}) · ${detail.academicRecord.hscGroup} · GPA ${detail.academicRecord.hscGpa.toFixed(2)}`}
                  />
                  <InfoRow
                    label="Combined GPA"
                    value={(
                      detail.academicRecord.sscGpa + detail.academicRecord.hscGpa
                    ).toFixed(2)}
                  />
                </dl>
              </div>
            )}

            {detail.application && (
              <div>
                <h3 className="mb-2 text-xs font-bold uppercase tracking-wide text-cou-text-muted">
                  Application Summary
                </h3>
                <dl className="divide-y divide-cou-border rounded-[4px] border border-cou-border px-3.5">
                  <InfoRow
                    label="Application No"
                    value={detail.application.applicationNo}
                  />
                  <InfoRow
                    label="Unit"
                    value={
                      detail.program
                        ? `Unit ${detail.program.unitCode} — ${detail.program.name}`
                        : detail.application.programId
                    }
                    tabular={false}
                  />
                  <InfoRow
                    label="Status"
                    value={<StatusBadge status={detail.application.status} />}
                    tabular={false}
                  />
                  <InfoRow
                    label="Roll Number"
                    value={detail.admitCard?.rollNumber ?? 'Not issued'}
                  />
                  <InfoRow
                    label="Payment"
                    value={
                      detail.payment
                        ? `${detail.payment.status} · BDT ${detail.payment.amount.toLocaleString()}`
                        : 'No invoice'
                    }
                  />
                  {detail.result && (
                    <InfoRow
                      label="Result"
                      value={`${detail.result.passStatus} · Marks ${detail.result.totalMarks}${
                        detail.result.meritPosition
                          ? ` · Merit #${detail.result.meritPosition}`
                          : ''
                      }`}
                    />
                  )}
                </dl>
              </div>
            )}

            {detail.auditLogs.length > 0 && (
              <div>
                <h3 className="mb-2 text-xs font-bold uppercase tracking-wide text-cou-text-muted">
                  Account Audit Trail
                </h3>
                <ul className="divide-y divide-cou-border rounded-[4px] border border-cou-border px-3.5">
                  {detail.auditLogs.map((log) => (
                    <li key={log.id} className="py-2 text-xs">
                      <span className="font-bold text-cou-text-main">
                        {log.action.replace(/_/g, ' ')}
                      </span>{' '}
                      — {log.reason}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        ) : null}
      </Modal>

      <ConfirmDialog
        open={statusDialogOpen}
        onClose={() => setStatusDialogOpen(false)}
        onConfirm={(reason) => handleToggleAccountStatus(reason)}
        title={detail?.user.isActive ? 'Deactivate Applicant Account' : 'Activate Applicant Account'}
        message={
          detail?.user.isActive
            ? `Deactivating ${detail.user.fullName}'s account will block future logins immediately.`
            : `Reactivating ${detail?.user.fullName ?? ''}'s account will restore portal sign-in access.`
        }
        confirmLabel={detail?.user.isActive ? 'Deactivate' : 'Activate'}
        variant={detail?.user.isActive ? 'danger' : 'primary'}
        requireReason
        minReasonLength={MIN_ACCOUNT_STATUS_REASON_LENGTH}
        reasonLabel="Audit Reason"
        reasonPlaceholder="Enter administrative reason (min 10 characters)..."
        loading={togglingStatus}
      />
    </div>
  );
}
