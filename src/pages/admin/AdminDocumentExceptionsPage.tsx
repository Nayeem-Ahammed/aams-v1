import { useCallback, useEffect, useRef, useState } from 'react';
import { Download, FileText } from 'lucide-react';
import { isApiMode } from '../../config/dataSource';
import {
  ADMIN_REJECTION_MIN_REASON_LENGTH,
  DOCUMENT_RULES,
  formatDocumentSize,
  REQUIRED_DOCUMENT_TYPES,
} from '../../data/documentRules';
import type { DocumentType } from '../../data/types';
import { ApiError } from '../../lib/apiClient';
import {
  Alert,
  Breadcrumb,
  Button,
  Card,
  Checkbox,
  ConfirmDialog,
  ErrorState,
  InfoRow,
  LoadingState,
  Modal,
  SearchInput,
  StatusBadge,
  Table,
  Tabs,
  useToast,
  type TableColumn,
} from '../../components';
import {
  adminDocumentService,
  type AdminExceptionDetail,
  type AdminExceptionFilterStatus,
  type AdminExceptionListItem,
} from '../../services/adminDocumentService';
import { authService } from '../../services/authService';
import { getDocumentFileUrl } from '../../services/documentService';

function formatShortDate(iso?: string): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

const EXCEPTION_COLUMNS: TableColumn<AdminExceptionListItem>[] = [
  {
    key: 'applicationNo',
    header: 'Application No',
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
    key: 'reasonSummary',
    header: 'Reason summary',
    hideOnTablet: true,
    render: (row) => (
      <span className="line-clamp-1 max-w-[260px] text-xs text-cou-text-muted">
        {row.reasonSummary}
      </span>
    ),
  },
  {
    key: 'updatedAt',
    header: 'Updated',
    tabular: true,
    sortable: true,
    align: 'right',
    render: (row) => (
      <span className="text-xs text-cou-text-muted tabular-nums">
        {formatShortDate(row.updatedAt)}
      </span>
    ),
  },
];

export function AdminDocumentExceptionsPage() {
  const toast = useToast();
  const mountedRef = useRef(true);

  const [statusFilter, setStatusFilter] =
    useState<AdminExceptionFilterStatus>('DOC_EXCEPTION');
  const [searchQuery, setSearchQuery] = useState('');

  const [rows, setRows] = useState<AdminExceptionListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [detailOpen, setDetailOpen] = useState(false);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [detail, setDetail] = useState<AdminExceptionDetail | null>(null);

  const [approveOpen, setApproveOpen] = useState(false);
  const [rejectOpen, setRejectOpen] = useState(false);
  const [selectedRejectTypes, setSelectedRejectTypes] = useState<DocumentType[]>(['PHOTO']);
  const [rejectSelectionError, setRejectSelectionError] = useState<string | null>(null);
  const [actionLoading, setActionLoading] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const loadList = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const items = await adminDocumentService.listExceptions({
        status: statusFilter,
        search: searchQuery,
      });
      if (!mountedRef.current) return;
      setRows(items);
      setLoading(false);
    } catch (err) {
      if (mountedRef.current) {
        setError(err instanceof Error ? err.message : 'Unable to load document exceptions.');
        setLoading(false);
      }
    }
  }, [statusFilter, searchQuery]);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  const openDetailModal = async (applicationId: string) => {
    setDetailOpen(true);
    setDetailLoading(true);
    setDetailError(null);
    setActionError(null);
    try {
      const data = await adminDocumentService.getExceptionDetail(applicationId);
      if (!mountedRef.current) return;
      setDetail(data);

      const failedTypes = data.documents
        .filter(
          (d) =>
            d.verificationStatus === 'FAILED' ||
            d.verificationStatus === 'EXCEPTION' ||
            d.humanPresencePassed === false
        )
        .map((d) => d.docType);
      setSelectedRejectTypes(failedTypes.length > 0 ? failedTypes : ['PHOTO']);
      setDetailLoading(false);
    } catch (err) {
      if (mountedRef.current) {
        setDetailError(err instanceof Error ? err.message : 'Unable to load exception details.');
        setDetailLoading(false);
      }
    }
  };

  const handleConfirmApprove = async (note?: string) => {
    if (!detail) return;
    setActionLoading(true);
    setActionError(null);
    try {
      const adminUser = await authService.getCurrentUser();
      if (!adminUser) throw new Error('Admin session expired. Please sign in again.');
      await adminDocumentService.approveException(detail.application.id, adminUser.id, note);
      if (!mountedRef.current) return;
      setApproveOpen(false);
      setDetailOpen(false);
      toast.success(`Approved documents for ${detail.application.applicationNo}`);
      await loadList();
    } catch (err) {
      if (mountedRef.current) {
        const msg = err instanceof Error ? err.message : 'Unable to approve exception.';
        setApproveOpen(false);
        setActionError(msg);
        toast.error(msg);
      }
    } finally {
      if (mountedRef.current) {
        setActionLoading(false);
      }
    }
  };

  const handleConfirmReject = async (reason?: string) => {
    if (!detail) return;
    if (selectedRejectTypes.length === 0) {
      setRejectSelectionError('Select at least one document to reject.');
      return;
    }
    setRejectSelectionError(null);
    setActionLoading(true);
    setActionError(null);

    try {
      const adminUser = await authService.getCurrentUser();
      if (!adminUser) throw new Error('Admin session expired. Please sign in again.');
      await adminDocumentService.rejectException(
        detail.application.id,
        adminUser.id,
        reason ?? '',
        selectedRejectTypes
      );
      if (!mountedRef.current) return;
      setRejectOpen(false);
      setDetailOpen(false);
      toast.success(`Rejected selected documents for ${detail.application.applicationNo}`);
      await loadList();
    } catch (err) {
      if (mountedRef.current) {
        const msg = err instanceof Error ? err.message : 'Unable to reject exception.';
        if (err instanceof ApiError && err.fieldErrors?.docTypes) {
          setRejectSelectionError(err.fieldErrors.docTypes);
        }
        setRejectOpen(false);
        setActionError(msg);
        toast.error(msg);
      }
    } finally {
      if (mountedRef.current) {
        setActionLoading(false);
      }
    }
  };

  const toggleRejectDocType = (docType: DocumentType, checked: boolean) => {
    setRejectSelectionError(null);
    setSelectedRejectTypes((prev) => {
      if (checked) {
        return prev.includes(docType) ? prev : [...prev, docType];
      }
      return prev.filter((t) => t !== docType);
    });
  };

  const canDecide = detail?.application.status === 'DOC_EXCEPTION';

  return (
    <div className="mx-auto max-w-[1280px] space-y-6">
      <header className="space-y-1.5">
        <Breadcrumb
          items={[
            { label: 'Admin', to: '/admin/dashboard' },
            { label: 'Document Exceptions' },
          ]}
        />
        <h1 className="text-2xl font-bold tracking-tight text-cou-text-main">
          Document Exceptions Review
        </h1>
        <p className="text-sm text-cou-text-muted">
          Inspect flagged applicant photographs and transcripts, verify authenticity, and approve
          or reject with an audit reason.
        </p>
      </header>

      <Card banner="Exception Queue">
        <div className="space-y-4">
          <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
            <Tabs
              ariaLabel="Exception status filter"
              activeId={statusFilter}
              onChange={(id) => setStatusFilter(id as AdminExceptionFilterStatus)}
              items={[
                { id: 'DOC_EXCEPTION', label: 'Needs Review' },
                { id: 'DOCUMENTS_REJECTED', label: 'Rejected' },
                { id: 'ALL', label: 'All' },
              ]}
            />

            <div className="w-full md:w-72">
              <SearchInput
                value={searchQuery}
                onChange={setSearchQuery}
                placeholder="Search name or application no..."
                ariaLabel="Search document exceptions"
              />
            </div>
          </div>

          <Table
            caption="Applications with document verification exceptions"
            columns={EXCEPTION_COLUMNS}
            rows={rows}
            rowKey={(row) => row.applicationId}
            loading={loading}
            error={error}
            onRetry={() => void loadList()}
            pagination
            pageSize={10}
            onRowClick={(row) => void openDetailModal(row.applicationId)}
            emptyTitle="No document exceptions"
            emptyDescription="There are no applications matching the selected filter."
          />
        </div>
      </Card>

      {/* Detail Modal */}
      <Modal
        open={detailOpen}
        onClose={() => {
          if (!actionLoading) {
            setDetailOpen(false);
          }
        }}
        title={
          detail
            ? `Document Review · ${detail.application.applicationNo}`
            : 'Document Exception Details'
        }
        size="lg"
        footer={
          canDecide ? (
            <>
              <Button
                type="button"
                variant="secondary"
                disabled={actionLoading}
                onClick={() => setDetailOpen(false)}
                className="w-full sm:w-auto"
              >
                Close
              </Button>
              <Button
                type="button"
                variant="danger"
                disabled={actionLoading || detailLoading}
                onClick={() => {
                  setRejectSelectionError(null);
                  setRejectOpen(true);
                }}
                className="w-full sm:w-auto"
              >
                Reject
              </Button>
              <Button
                type="button"
                variant="apply-green"
                disabled={actionLoading || detailLoading}
                onClick={() => setApproveOpen(true)}
                className="w-full sm:w-auto"
              >
                Approve
              </Button>
            </>
          ) : (
            <Button
              type="button"
              variant="secondary"
              onClick={() => setDetailOpen(false)}
              className="w-full sm:w-auto"
            >
              Close
            </Button>
          )
        }
      >
        {detailLoading ? (
          <LoadingState rows={4} label="Loading document previews..." />
        ) : detailError ? (
          <ErrorState
            message={detailError}
            onRetry={() => {
              if (detail?.application.id) {
                void openDetailModal(detail.application.id);
              }
            }}
          />
        ) : detail ? (
          <div className="space-y-5">
            {actionError && <Alert variant="error" message={actionError} />}

            {detail.exceptionReasons.length > 0 && (
              <Alert
                variant="warning"
                title="Automated Check Notes"
                message={detail.exceptionReasons.join(' ')}
              />
            )}

            {detail.application.status === 'DOCUMENTS_REJECTED' &&
              detail.application.rejectionReason && (
                <Alert
                  variant="error"
                  title="Rejection Decision"
                  message={detail.application.rejectionReason}
                />
              )}

            <dl>
              <InfoRow label="Application No" value={detail.application.applicationNo} />
              <InfoRow label="Applicant Name" value={detail.user.fullName} tabular={false} />
              <InfoRow label="Email" value={detail.user.email} tabular={false} />
              <InfoRow
                label="Selected Unit"
                value={
                  detail.program
                    ? `Unit ${detail.program.unitCode} (${detail.program.name})`
                    : detail.application.programId
                }
                tabular={false}
              />
              <InfoRow
                label="Application Status"
                value={<StatusBadge status={detail.application.status} />}
                tabular={false}
              />
              <InfoRow label="Last Updated" value={formatShortDate(detail.application.updatedAt)} />
            </dl>

            <div className="space-y-3">
              <h3 className="border-b border-cou-border pb-2 text-sm font-bold text-cou-text-main">
                Uploaded Documents
              </h3>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                {REQUIRED_DOCUMENT_TYPES.map((docType) => {
                  const rule = DOCUMENT_RULES[docType];
                  const doc = detail.documents.find((d) => d.docType === docType);

                  return (
                    <div
                      key={docType}
                      className="rounded-[4px] border border-cou-border bg-cou-bg-page/50 p-3 space-y-2.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="text-xs font-bold text-cou-text-main">
                          {rule.label}
                        </span>
                        <StatusBadge status={doc?.verificationStatus ?? 'MISSING'} />
                      </div>

                      {doc ? (
                        <div className="space-y-2">
                          {doc.previewDataUrl ? (
                            <img
                              src={doc.previewDataUrl}
                              alt={`${rule.label} preview`}
                              className="h-36 w-full rounded-[4px] border border-cou-border bg-white object-contain"
                            />
                          ) : doc.mimeType === 'application/pdf' ? (
                            <div className="flex h-24 items-center justify-center gap-2 rounded-[4px] border border-cou-border bg-white px-3">
                              <FileText className="h-5 w-5 text-cou-red" aria-hidden="true" />
                              <span className="cou-pdf-badge">PDF</span>
                              <span className="truncate text-xs text-cou-text-muted">
                                {doc.fileName}
                              </span>
                            </div>
                          ) : (
                            <div className="flex h-24 items-center justify-center gap-2 rounded-[4px] border border-cou-border bg-white px-3">
                              <FileText className="h-5 w-5 text-cou-blue" aria-hidden="true" />
                              <span className="truncate text-xs text-cou-text-muted">
                                {doc.fileName}
                              </span>
                            </div>
                          )}

                          <div className="space-y-0.5 text-xs">
                            <p className="truncate font-semibold text-cou-text-main">
                              {doc.fileName}
                            </p>
                            <p className="text-cou-text-muted tabular-nums">
                              {formatDocumentSize(doc.sizeBytes)}
                              {doc.width && doc.height ? ` · ${doc.width}×${doc.height} px` : ''}
                            </p>
                            <p className="text-cou-text-muted">{doc.verificationNote}</p>
                            {doc.rejectionReason && (
                              <p className="font-medium text-cou-red">
                                Rejected: {doc.rejectionReason}
                              </p>
                            )}
                            {isApiMode() && (
                              <div className="pt-1">
                                <a
                                  href={getDocumentFileUrl(doc.id, true)}
                                  download={doc.fileName || 'document'}
                                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-[4px] border border-cou-border bg-white px-2.5 py-1 text-xs font-semibold text-cou-blue hover:bg-cou-blue-light/40"
                                >
                                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                                  <span>Download File</span>
                                </a>
                              </div>
                            )}
                          </div>
                        </div>
                      ) : (
                        <p className="text-xs text-cou-text-muted">No file uploaded.</p>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {detail.auditLogs.length > 0 && (
              <div className="space-y-2">
                <h3 className="border-b border-cou-border pb-2 text-sm font-bold text-cou-text-main">
                  Admin Audit Trail
                </h3>
                <ul className="divide-y divide-cou-border rounded-[4px] border border-cou-border bg-white px-3">
                  {detail.auditLogs.map((log) => (
                    <li key={log.id} className="py-2.5 text-xs space-y-1">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-cou-text-main">
                          {log.actorName} · {log.action.replace(/_/g, ' ')}
                        </span>
                        <time
                          dateTime={log.createdAt}
                          className="text-cou-text-muted tabular-nums"
                        >
                          {formatShortDate(log.createdAt)}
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

      {/* Approve ConfirmDialog */}
      <ConfirmDialog
        open={approveOpen}
        onClose={() => setApproveOpen(false)}
        onConfirm={handleConfirmApprove}
        title="Approve Document Exception"
        message={`Approve all uploaded documents for ${
          detail?.application.applicationNo ?? 'this application'
        } and unlock fee payment?`}
        confirmLabel="Confirm Approve"
        cancelLabel="Cancel"
        variant="primary"
        showReason
        reasonLabel="Approval Note (Optional)"
        reasonPlaceholder="Optional verification note for audit history..."
        loading={actionLoading}
      />

      {/* Reject ConfirmDialog */}
      <ConfirmDialog
        open={rejectOpen}
        onClose={() => setRejectOpen(false)}
        onConfirm={handleConfirmReject}
        title="Reject Document Exception"
        message={`Select which document(s) to reject for ${
          detail?.application.applicationNo ?? 'this application'
        } and provide a mandatory reason for the applicant.`}
        confirmLabel="Confirm Reject"
        cancelLabel="Cancel"
        variant="danger"
        requireReason
        minReasonLength={ADMIN_REJECTION_MIN_REASON_LENGTH}
        reasonLabel="Rejection Reason"
        reasonPlaceholder="Explain clearly what must be corrected (min 10 characters)..."
        loading={actionLoading}
      >
        <div className="space-y-2 rounded-[4px] border border-cou-border bg-cou-bg-page p-3">
          <p className="text-xs font-semibold text-cou-text-main">
            Documents to Reject <span className="text-cou-red">*</span>
          </p>
          {REQUIRED_DOCUMENT_TYPES.map((docType) => (
            <Checkbox
              key={docType}
              label={DOCUMENT_RULES[docType].label}
              checked={selectedRejectTypes.includes(docType)}
              onChange={(e) => toggleRejectDocType(docType, e.target.checked)}
              disabled={actionLoading}
            />
          ))}
          {rejectSelectionError && (
            <p className="text-xs text-cou-red">{rejectSelectionError}</p>
          )}
        </div>
      </ConfirmDialog>
    </div>
  );
}
