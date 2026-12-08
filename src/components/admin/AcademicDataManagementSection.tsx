import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Database,
  Download,
  FileJson,
  FileUp,
  History,
  RefreshCw,
  ShieldAlert,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  SUPPORTED_ACADEMIC_BOARDS,
  type AcademicConfirmImportResponse,
  type AcademicImportErrorDetail,
  type AcademicImportHistoryEntry,
  type AcademicStatsSummary,
  type AcademicValidationPreviewResponse,
  type AcademicValidationRowPreview,
  type StoredAcademicDatasetRecord,
} from '../../data/types';
import { isApiMode } from '../../config/dataSource';
import {
  academicDatasetClientService,
  SAMPLE_ACADEMIC_DATASET_JSON,
} from '../../services/academicDatasetClientService';
import { Alert } from '../Alert';
import { Button } from '../Button';
import { Card } from '../Card';
import { EmptyState } from '../EmptyState';
import { ErrorState } from '../ErrorState';
import { LoadingState } from '../LoadingState';
import { Pagination } from '../Pagination';
import { SearchInput } from '../SearchInput';
import { Select } from '../FormField';
import { StatCard } from '../StatCard';
import { StatusBadge } from '../StatusBadge';
import { Table, type TableColumn } from '../Table';
import { Tabs, type TabItem } from '../Tabs';
import { useToast } from '../Toast';

type ManagementTab = 'upload' | 'records' | 'history';
type PreviewFilter = 'ALL' | 'VALID' | 'INVALID' | 'DUPLICATE';

const RECORDS_PAGE_SIZE = 15;
const HISTORY_PAGE_SIZE = 8;
const PREVIEW_PAGE_SIZE = 12;

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  return `${(kb / (1024 * 1024)).toFixed(2)} MB`;
}

function formatDateTime(iso: string | null | undefined): string {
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

export function AcademicDataManagementSection() {
  const toast = useToast();
  const mountedRef = useRef(true);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const apiEnabled = isApiMode();

  const [activeTab, setActiveTab] = useState<ManagementTab>('upload');

  // Existing statistics
  const [stats, setStats] = useState<AcademicStatsSummary | null>(null);
  const [statsLoading, setStatsLoading] = useState(true);
  const [statsError, setStatsError] = useState<string | null>(null);
  const [showBoardBreakdown, setShowBoardBreakdown] = useState(false);

  // Upload & validation workflow state
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [detectedCount, setDetectedCount] = useState<number | null>(null);
  const [localSyntaxWarning, setLocalSyntaxWarning] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const [validating, setValidating] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<number>(0);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [preview, setPreview] = useState<AcademicValidationPreviewResponse | null>(null);
  const [previewFilter, setPreviewFilter] = useState<PreviewFilter>('ALL');
  const [previewPage, setPreviewPage] = useState(1);

  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [importResult, setImportResult] = useState<AcademicConfirmImportResponse | null>(null);

  // Stored records tab state
  const [records, setRecords] = useState<StoredAcademicDatasetRecord[]>([]);
  const [recordsTotal, setRecordsTotal] = useState(0);
  const [recordsPage, setRecordsPage] = useState(1);
  const [recordsSearch, setRecordsSearch] = useState('');
  const [recordsBoard, setRecordsBoard] = useState('');
  const [recordsLoading, setRecordsLoading] = useState(false);
  const [recordsError, setRecordsError] = useState<string | null>(null);

  // Import history tab state
  const [history, setHistory] = useState<AcademicImportHistoryEntry[]>([]);
  const [historyTotal, setHistoryTotal] = useState(0);
  const [historyPage, setHistoryPage] = useState(1);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [expandedHistoryId, setExpandedHistoryId] = useState<string | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const loadStats = useCallback(async () => {
    if (!apiEnabled) {
      setStatsLoading(false);
      return;
    }
    setStatsLoading(true);
    setStatsError(null);
    try {
      const data = await academicDatasetClientService.getStats();
      if (mountedRef.current) {
        setStats(data);
        setStatsLoading(false);
      }
    } catch (err) {
      if (mountedRef.current) {
        setStatsError(
          err instanceof Error ? err.message : 'Unable to load academic dataset statistics.'
        );
        setStatsLoading(false);
      }
    }
  }, [apiEnabled]);

  const loadStoredRecords = useCallback(
    async (page = recordsPage, search = recordsSearch, board = recordsBoard) => {
      if (!apiEnabled) return;
      setRecordsLoading(true);
      setRecordsError(null);
      try {
        const res = await academicDatasetClientService.listRecords({
          page,
          limit: RECORDS_PAGE_SIZE,
          search,
          board,
        });
        if (mountedRef.current) {
          setRecords(res.records);
          setRecordsTotal(res.total);
          setRecordsPage(res.page);
          setRecordsLoading(false);
        }
      } catch (err) {
        if (mountedRef.current) {
          setRecordsError(
            err instanceof Error ? err.message : 'Unable to load stored academic records.'
          );
          setRecordsLoading(false);
        }
      }
    },
    [apiEnabled, recordsBoard, recordsPage, recordsSearch]
  );

  const loadImportHistory = useCallback(
    async (page = historyPage) => {
      if (!apiEnabled) return;
      setHistoryLoading(true);
      setHistoryError(null);
      try {
        const res = await academicDatasetClientService.listImportHistory({
          page,
          limit: HISTORY_PAGE_SIZE,
        });
        if (mountedRef.current) {
          setHistory(res.history);
          setHistoryTotal(res.total);
          setHistoryPage(res.page);
          setHistoryLoading(false);
        }
      } catch (err) {
        if (mountedRef.current) {
          setHistoryError(
            err instanceof Error ? err.message : 'Unable to load import history.'
          );
          setHistoryLoading(false);
        }
      }
    },
    [apiEnabled, historyPage]
  );

  useEffect(() => {
    void loadStats();
  }, [loadStats]);

  useEffect(() => {
    if (activeTab === 'records') {
      void loadStoredRecords(recordsPage, recordsSearch, recordsBoard);
    } else if (activeTab === 'history') {
      void loadImportHistory(historyPage);
    }
  }, [
    activeTab,
    historyPage,
    loadImportHistory,
    loadStoredRecords,
    recordsBoard,
    recordsPage,
    recordsSearch,
  ]);

  const clearSelection = async () => {
    if (preview?.previewToken) {
      await academicDatasetClientService.cancelPreview(preview.previewToken).catch(() => undefined);
    }
    setSelectedFile(null);
    setDetectedCount(null);
    setLocalSyntaxWarning(null);
    setPreview(null);
    setValidationError(null);
    setImportError(null);
    setUploadProgress(0);
    setPreviewFilter('ALL');
    setPreviewPage(1);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const handleFileChosen = async (file: File | null) => {
    if (preview?.previewToken) {
      await academicDatasetClientService.cancelPreview(preview.previewToken).catch(() => undefined);
    }
    setPreview(null);
    setValidationError(null);
    setImportError(null);
    setImportResult(null);
    setUploadProgress(0);
    setPreviewFilter('ALL');
    setPreviewPage(1);
    setDetectedCount(null);
    setLocalSyntaxWarning(null);

    if (!file) {
      setSelectedFile(null);
      return;
    }

    if (!file.name.toLowerCase().endsWith('.json')) {
      setSelectedFile(null);
      setValidationError('Invalid file type. Only .json files are accepted.');
      return;
    }

    if (stats && file.size > stats.maxFileSizeBytes) {
      setSelectedFile(file);
      setValidationError(
        `File size (${formatFileSize(file.size)}) exceeds the maximum limit of ${formatFileSize(
          stats.maxFileSizeBytes
        )}.`
      );
      return;
    }

    setSelectedFile(file);

    try {
      const text = await file.text();
      if (!mountedRef.current) return;
      const parsed = JSON.parse(text) as unknown;
      if (Array.isArray(parsed)) {
        setDetectedCount(parsed.length);
      } else {
        setLocalSyntaxWarning('Root element in this file is not a JSON array. Click Validate File to inspect server details.');
      }
    } catch {
      if (mountedRef.current) {
        setLocalSyntaxWarning('Potential JSON syntax issue detected. Click Validate File for full server diagnostics.');
      }
    }
  };

  const handleDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (!isDragging) setIsDragging(true);
  };

  const handleDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
    const dropped = e.dataTransfer.files?.[0] ?? null;
    void handleFileChosen(dropped);
  };

  const handleValidateFile = async () => {
    if (!selectedFile || validating) return;
    setValidating(true);
    setValidationError(null);
    setImportError(null);
    setImportResult(null);
    setUploadProgress(5);

    try {
      const response = await academicDatasetClientService.validateJsonFile(
        selectedFile,
        (pct) => {
          if (mountedRef.current) {
            setUploadProgress(pct);
          }
        }
      );
      if (!mountedRef.current) return;
      setPreview(response);
      setDetectedCount(response.totalRecords);
      setLocalSyntaxWarning(null);
      setPreviewFilter('ALL');
      setPreviewPage(1);

      if (response.validCount > 0) {
        toast.success(
          `Validated ${response.totalRecords.toLocaleString()} record(s): ${response.validCount.toLocaleString()} ready to import.`
        );
      } else {
        toast.warning('Validation completed with 0 importable records.');
      }
    } catch (err) {
      if (!mountedRef.current) return;
      setPreview(null);
      const message =
        err instanceof Error ? err.message : 'Unable to validate the uploaded JSON file.';
      setValidationError(message);
      toast.error(message);
    } finally {
      if (mountedRef.current) {
        setValidating(false);
      }
    }
  };

  const handleConfirmImport = async () => {
    if (!preview || !preview.canImport || importing) return;
    setImporting(true);
    setImportError(null);

    try {
      const response = await academicDatasetClientService.confirmImport(preview.previewToken);
      if (!mountedRef.current) return;
      setImportResult(response);
      setPreview(null);
      setSelectedFile(null);
      setDetectedCount(null);
      setLocalSyntaxWarning(null);
      setUploadProgress(0);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }

      toast.success(
        `Imported ${response.importEntry.importedCount.toLocaleString()} student record(s) into academic_records.json.`
      );

      await Promise.all([
        loadStats(),
        loadStoredRecords(1, recordsSearch, recordsBoard),
        loadImportHistory(1),
      ]);
    } catch (err) {
      if (!mountedRef.current) return;
      const message =
        err instanceof Error ? err.message : 'Unable to confirm academic dataset import.';
      setImportError(message);
      toast.error(message);
    } finally {
      if (mountedRef.current) {
        setImporting(false);
      }
    }
  };

  const handleDownloadSampleJson = () => {
    const blob = new Blob([JSON.stringify(SAMPLE_ACADEMIC_DATASET_JSON, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'aams-academic-records-sample.json';
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  const filteredPreviewRows = useMemo(() => {
    if (!preview) return [];
    if (previewFilter === 'ALL') return preview.previewRows;
    return preview.previewRows.filter((row) => row.status === previewFilter);
  }, [preview, previewFilter]);

  const previewTotalPages = Math.max(
    1,
    Math.ceil(filteredPreviewRows.length / PREVIEW_PAGE_SIZE)
  );
  const safePreviewPage = Math.min(previewPage, previewTotalPages);
  const paginatedPreviewRows = useMemo(() => {
    const start = (safePreviewPage - 1) * PREVIEW_PAGE_SIZE;
    return filteredPreviewRows.slice(start, start + PREVIEW_PAGE_SIZE);
  }, [filteredPreviewRows, safePreviewPage]);

  const previewColumns: TableColumn<AcademicValidationRowPreview>[] = [
    {
      key: 'recordNumber',
      header: 'Row',
      tabular: true,
      render: (r) => <span className="font-semibold text-cou-text-muted">#{r.recordNumber}</span>,
    },
    {
      key: 'student_id',
      header: 'Student ID',
      tabular: true,
      render: (r) => (
        <span className="font-semibold text-cou-text-main">{r.student_id || '—'}</span>
      ),
    },
    {
      key: 'ssc',
      header: 'SSC (Board · Roll · GPA)',
      tabular: true,
      render: (r) => (
        <span>
          {r.ssc.board_name || '—'} · {r.ssc.roll || '—'} ·{' '}
          <strong>
            {typeof r.ssc.gpa === 'number' ? r.ssc.gpa.toFixed(2) : String(r.ssc.gpa ?? '—')}
          </strong>
        </span>
      ),
    },
    {
      key: 'hsc',
      header: 'HSC (Board · Roll · GPA)',
      tabular: true,
      render: (r) => (
        <span>
          {r.hsc.board_name || '—'} · {r.hsc.roll || '—'} ·{' '}
          <strong>
            {typeof r.hsc.gpa === 'number' ? r.hsc.gpa.toFixed(2) : String(r.hsc.gpa ?? '—')}
          </strong>
        </span>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (r) => <StatusBadge status={r.status} />,
    },
    {
      key: 'reasons',
      header: 'Validation Details',
      render: (r) =>
        r.reasons.length === 0 ? (
          <span className="text-xs text-cou-green-dark">Ready to import</span>
        ) : (
          <span className="text-xs text-cou-red">{r.reasons.join(' ')}</span>
        ),
    },
  ];

  const storedRecordColumns: TableColumn<StoredAcademicDatasetRecord>[] = [
    {
      key: 'student_id',
      header: 'Student ID',
      tabular: true,
      render: (r) => <span className="font-semibold text-cou-text-main">{r.student_id}</span>,
    },
    {
      key: 'ssc',
      header: 'SSC (Board · Roll · GPA)',
      tabular: true,
      render: (r) => (
        <span>
          {r.ssc.board_name} · {r.ssc.roll} · <strong>{r.ssc.gpa.toFixed(2)}</strong>
        </span>
      ),
    },
    {
      key: 'hsc',
      header: 'HSC (Board · Roll · GPA)',
      tabular: true,
      render: (r) => (
        <span>
          {r.hsc.board_name} · {r.hsc.roll} · <strong>{r.hsc.gpa.toFixed(2)}</strong>
        </span>
      ),
    },
    {
      key: 'combined',
      header: 'Combined GPA',
      align: 'right',
      tabular: true,
      render: (r) => (
        <span className="font-bold text-cou-blue-dark">
          {(r.ssc.gpa + r.hsc.gpa).toFixed(2)}
        </span>
      ),
    },
    {
      key: 'importedAt',
      header: 'Imported At',
      tabular: true,
      hideOnTablet: true,
      render: (r) => (
        <span className="text-xs text-cou-text-muted">{formatDateTime(r.importedAt)}</span>
      ),
    },
  ];

  const historyColumns: TableColumn<AcademicImportHistoryEntry>[] = [
    {
      key: 'importedAt',
      header: 'Import Date',
      tabular: true,
      render: (h) => <span className="text-xs">{formatDateTime(h.importedAt)}</span>,
    },
    {
      key: 'filename',
      header: 'Filename & Size',
      render: (h) => (
        <div>
          <p className="font-medium text-cou-text-main">{h.filename}</p>
          <p className="text-xs text-cou-text-muted tabular-nums">
            {formatFileSize(h.fileSizeBytes)} · {h.adminEmail ?? h.adminId}
          </p>
        </div>
      ),
    },
    {
      key: 'totalRecords',
      header: 'Total',
      align: 'right',
      tabular: true,
      render: (h) => h.totalRecords.toLocaleString(),
    },
    {
      key: 'importedCount',
      header: 'Imported',
      align: 'right',
      tabular: true,
      render: (h) => (
        <span className="font-semibold text-cou-green-dark">
          {h.importedCount.toLocaleString()}
        </span>
      ),
    },
    {
      key: 'rejected',
      header: 'Duplicates / Invalid',
      align: 'right',
      tabular: true,
      render: (h) => (
        <span className="text-xs text-cou-text-muted">
          {h.duplicateCount.toLocaleString()} dup / {h.invalidCount.toLocaleString()} inv
        </span>
      ),
    },
    {
      key: 'details',
      header: 'Errors',
      align: 'right',
      render: (h) =>
        h.sampleErrors && h.sampleErrors.length > 0 ? (
          <Button
            type="button"
            variant="ghost"
            onClick={() =>
              setExpandedHistoryId((prev) => (prev === h.importId ? null : h.importId))
            }
          >
            {expandedHistoryId === h.importId ? 'Hide' : `View (${h.sampleErrors.length})`}
          </Button>
        ) : (
          <span className="text-xs text-cou-text-muted">None</span>
        ),
    },
  ];

  const tabItems: TabItem[] = [
    { id: 'upload', label: 'Bulk JSON Upload & Validation' },
    {
      id: 'records',
      label: 'Stored Academic Records',
      count: stats?.totalRecords,
    },
    {
      id: 'history',
      label: 'Import History',
      count: stats?.totalImports,
    },
  ];

  const expandedHistoryEntry = history.find((h) => h.importId === expandedHistoryId) ?? null;

  return (
    <section
      id="student-academic-data-management"
      aria-labelledby="academic-data-management-heading"
      className="space-y-4"
    >
      <div className="cou-section-banner flex flex-wrap items-center justify-between gap-3">
        <h2 id="academic-data-management-heading" className="text-base font-semibold text-white">
          Student Academic Data Management
        </h2>
        <span className="text-xs font-medium text-white/90 tabular-nums">
          Local JSON Store · academic_records.json
        </span>
      </div>

      {!apiEnabled && (
        <Alert
          variant="warning"
          title="Backend API Mode Required"
          message="Bulk academic JSON import and verification require API mode (VITE_DATA_SOURCE=api) backed by Express local JSON storage."
        />
      )}

      {/* Existing Academic Record Statistics */}
      {statsLoading ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {Array.from({ length: 4 }).map((_, idx) => (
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
      ) : statsError ? (
        <ErrorState message={statsError} onRetry={() => void loadStats()} />
      ) : stats ? (
        <div className="space-y-3">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard
              label="Stored Academic Records"
              value={stats.totalRecords.toLocaleString()}
              caption={`Max ${stats.recordLimit.toLocaleString()} rows/upload`}
            />
            <StatCard
              label="Completed Import Batches"
              value={stats.totalImports.toLocaleString()}
              caption={stats.lastImportFilename ?? 'No imports yet'}
            />
            <StatCard
              label="Average Verified GPA"
              value={
                stats.totalRecords > 0
                  ? `${stats.averageSscGpa.toFixed(2)} / ${stats.averageHscGpa.toFixed(2)}`
                  : '—'
              }
              caption="SSC / HSC mean across dataset"
            />
            <StatCard
              label="Last Dataset Update"
              value={stats.lastImportAt ? formatDateTime(stats.lastImportAt) : 'Not uploaded'}
              caption={`Max file ${formatFileSize(stats.maxFileSizeBytes)}`}
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setShowBoardBreakdown((prev) => !prev)}
              className="text-xs font-semibold text-cou-blue hover:underline"
            >
              {showBoardBreakdown
                ? 'Hide 9-Board Record Distribution'
                : 'Show 9-Board Record Distribution'}
            </button>
            <Button
              type="button"
              variant="ghost"
              onClick={() => void loadStats()}
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Refresh Stats</span>
            </Button>
          </div>

          {showBoardBreakdown && (
            <div className="grid grid-cols-2 gap-2 rounded-[4px] border border-cou-border bg-white p-3 sm:grid-cols-3 lg:grid-cols-9">
              {stats.boardBreakdown.map((item) => (
                <div
                  key={item.board_name}
                  className="rounded-[4px] border border-cou-border bg-cou-bg-page px-2.5 py-2 text-xs"
                >
                  <p className="font-semibold text-cou-text-main truncate">{item.board_name}</p>
                  <p className="mt-1 text-cou-text-muted tabular-nums">
                    SSC: {item.sscCount.toLocaleString()}
                  </p>
                  <p className="text-cou-text-muted tabular-nums">
                    HSC: {item.hscCount.toLocaleString()}
                  </p>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : null}

      <Card>
        <div className="space-y-5">
          <Tabs
            items={tabItems}
            activeId={activeTab}
            onChange={(id) => setActiveTab(id as ManagementTab)}
            ariaLabel="Academic Data Management Sections"
          />

          {/* Tab 1: Upload, Validate, Preview & Confirm */}
          {activeTab === 'upload' && (
            <div className="space-y-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                  <h3 className="text-sm font-bold text-cou-text-main">
                    Upload Student SSC &amp; HSC Academic JSON Dataset
                  </h3>
                  <p className="text-xs text-cou-text-muted leading-relaxed">
                    Upload a JSON array containing{' '}
                    <code className="rounded bg-cou-bg-page px-1 py-0.5 font-mono text-[11px]">
                      student_id
                    </code>
                    ,{' '}
                    <code className="rounded bg-cou-bg-page px-1 py-0.5 font-mono text-[11px]">
                      ssc &#123; board_name, roll, gpa &#125;
                    </code>
                    , and{' '}
                    <code className="rounded bg-cou-bg-page px-1 py-0.5 font-mono text-[11px]">
                      hsc &#123; board_name, roll, gpa &#125;
                    </code>
                    . Valid records merge safely without overwriting existing students.
                  </p>
                </div>
                <Button
                  type="button"
                  variant="secondary"
                  onClick={handleDownloadSampleJson}
                >
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Download Sample JSON</span>
                </Button>
              </div>

              {/* Drag-and-drop & Browse Upload Area */}
              <div
                onDragOver={handleDragOver}
                onDragLeave={handleDragLeave}
                onDrop={handleDrop}
                className={`rounded-[4px] border-2 border-dashed p-6 text-center transition-colors ${
                  isDragging
                    ? 'border-cou-blue bg-cou-blue-light/40'
                    : 'border-cou-border bg-cou-bg-page'
                }`}
              >
                <input
                  ref={fileInputRef}
                  id="academic-json-file-input"
                  type="file"
                  accept=".json,application/json"
                  onChange={(e) => {
                    const file = e.target.files?.[0] ?? null;
                    void handleFileChosen(file);
                  }}
                  className="sr-only"
                />
                <div className="mx-auto flex max-w-xl flex-col items-center gap-3">
                  <div className="flex h-11 w-11 items-center justify-center rounded-[4px] border border-cou-border bg-white text-cou-blue">
                    <FileUp className="h-5 w-5" aria-hidden="true" />
                  </div>
                  <div className="space-y-1">
                    <p className="text-sm font-semibold text-cou-text-main">
                      Drag and drop your academic JSON file here
                    </p>
                    <p className="text-xs text-cou-text-muted tabular-nums">
                      Supported boards: {SUPPORTED_ACADEMIC_BOARDS.join(', ')} · Max size{' '}
                      {stats ? formatFileSize(stats.maxFileSizeBytes) : '15.00 MB'}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center justify-center gap-2.5">
                    <Button
                      type="button"
                      variant="primary-blue"
                      onClick={() => fileInputRef.current?.click()}
                    >
                      <Upload className="h-4 w-4" aria-hidden="true" />
                      <span>Choose JSON File</span>
                    </Button>
                    {selectedFile && (
                      <Button
                        type="button"
                        variant="ghost"
                        onClick={() => void clearSelection()}
                      >
                        <Trash2 className="h-4 w-4" aria-hidden="true" />
                        <span>Clear</span>
                      </Button>
                    )}
                  </div>
                </div>
              </div>

              {/* Selected File Metadata + Validate Button */}
              {selectedFile && (
                <div className="rounded-[4px] border border-cou-border bg-white p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-4">
                    <div className="flex items-start gap-3 min-w-0">
                      <FileJson
                        className="mt-0.5 h-5 w-5 shrink-0 text-cou-blue"
                        aria-hidden="true"
                      />
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-cou-text-main">
                          {selectedFile.name}
                        </p>
                        <p className="text-xs text-cou-text-muted tabular-nums">
                          File size: {formatFileSize(selectedFile.size)}
                          {detectedCount !== null
                            ? ` · Total detected records: ${detectedCount.toLocaleString()}`
                            : ''}
                        </p>
                      </div>
                    </div>

                    <Button
                      type="button"
                      variant="primary-blue"
                      loading={validating}
                      disabled={!apiEnabled || validating || importing}
                      onClick={() => void handleValidateFile()}
                      className="w-full sm:w-auto"
                    >
                      <ShieldAlert className="h-4 w-4" aria-hidden="true" />
                      <span>{validating ? 'Validating JSON...' : 'Validate File'}</span>
                    </Button>
                  </div>

                  {localSyntaxWarning && !preview && (
                    <Alert variant="warning" message={localSyntaxWarning} />
                  )}

                  {(validating || importing) && (
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-xs text-cou-text-muted tabular-nums">
                        <span>
                          {validating
                            ? 'Uploading and validating academic records...'
                            : 'Merging verified records into local JSON storage...'}
                        </span>
                        <span>{validating ? `${uploadProgress}%` : 'In progress'}</span>
                      </div>
                      <div
                        className="h-2 w-full overflow-hidden rounded-[2px] border border-cou-border bg-cou-bg-page"
                        role="progressbar"
                        aria-valuenow={validating ? uploadProgress : 75}
                        aria-valuemin={0}
                        aria-valuemax={100}
                      >
                        <div
                          className="h-full bg-cou-blue transition-all"
                          style={{ width: `${validating ? Math.max(10, uploadProgress) : 85}%` }}
                        />
                      </div>
                    </div>
                  )}
                </div>
              )}

              {validationError && (
                <Alert
                  variant="error"
                  title="JSON Validation Error"
                  message={validationError}
                />
              )}

              {importError && (
                <Alert
                  variant="error"
                  title="Import Failed"
                  message={importError}
                />
              )}

              {/* Final Import Summary Notification */}
              {importResult && (
                <Alert
                  variant="success"
                  title={`Import Completed — Batch ${importResult.importEntry.importId}`}
                  message={`Successfully imported ${importResult.importEntry.importedCount.toLocaleString()} of ${importResult.importEntry.totalRecords.toLocaleString()} records from "${importResult.importEntry.filename}". Rejected: ${importResult.importEntry.duplicateCount.toLocaleString()} duplicate, ${importResult.importEntry.invalidCount.toLocaleString()} invalid. Total records stored in academic_records.json: ${importResult.totalStoredRecords.toLocaleString()}.`}
                />
              )}

              {/* Preview Summary & Table before Confirming */}
              {preview && (
                <div className="space-y-4 rounded-[4px] border border-cou-border bg-cou-bg-page p-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h4 className="text-sm font-bold text-cou-text-main">
                        Validation Preview — {preview.filename}
                      </h4>
                      <p className="text-xs text-cou-text-muted tabular-nums">
                        Review detected valid, invalid, and duplicate records before confirming import.
                        {preview.totalRecords > preview.previewRows.length
                          ? ` Showing first ${preview.previewRows.length.toLocaleString()} of ${preview.totalRecords.toLocaleString()} rows in preview.`
                          : ''}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        type="button"
                        variant="secondary"
                        disabled={importing}
                        onClick={() => void clearSelection()}
                      >
                        Cancel
                      </Button>
                      <Button
                        type="button"
                        variant="apply-green"
                        disabled={!preview.canImport || importing}
                        loading={importing}
                        onClick={() => void handleConfirmImport()}
                      >
                        <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                        <span>
                          {importing
                            ? 'Importing...'
                            : `Confirm Import (${preview.validCount.toLocaleString()} Valid)`}
                        </span>
                      </Button>
                    </div>
                  </div>

                  {/* Preview Counts */}
                  <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                    <StatCard
                      label="Total Detected"
                      value={preview.totalRecords.toLocaleString()}
                      caption={formatFileSize(preview.fileSizeBytes)}
                    />
                    <StatCard
                      label="Valid Records"
                      value={preview.validCount.toLocaleString()}
                      caption="Ready to merge"
                    />
                    <StatCard
                      label="Invalid Records"
                      value={preview.invalidCount.toLocaleString()}
                      caption="Schema or value errors"
                    />
                    <StatCard
                      label="Duplicate Records"
                      value={preview.duplicateCount.toLocaleString()}
                      caption="Existing or in-file duplicate"
                    />
                  </div>

                  {/* Detailed Error Summary */}
                  {preview.errors.length > 0 && (
                    <div className="rounded-[4px] border border-[#FECACA] bg-white p-3.5 space-y-2">
                      <p className="text-xs font-bold text-cou-red tabular-nums">
                        Detailed Validation &amp; Duplicate Report (
                        {preview.errors.length.toLocaleString()} flagged row
                        {preview.errors.length === 1 ? '' : 's'})
                      </p>
                      <ul className="max-h-44 space-y-1 overflow-y-auto text-xs text-cou-text-main tabular-nums">
                        {preview.errors.slice(0, 100).map((err: AcademicImportErrorDetail, idx) => (
                          <li key={`${err.recordNumber}_${idx}`} className="leading-relaxed">
                            <span className="font-semibold text-cou-red">
                              Record #{err.recordNumber}
                              {err.student_id ? ` (${err.student_id})` : ''} [{err.status}]:
                            </span>{' '}
                            {err.reasons.join(' ')}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {/* Filter Tabs */}
                  <div className="flex flex-wrap items-center gap-2">
                    {(
                      [
                        { id: 'ALL', label: `All Preview (${preview.previewRows.length})` },
                        { id: 'VALID', label: `Valid (${preview.validCount})` },
                        { id: 'INVALID', label: `Invalid (${preview.invalidCount})` },
                        { id: 'DUPLICATE', label: `Duplicate (${preview.duplicateCount})` },
                      ] as const
                    ).map((btn) => (
                      <button
                        key={btn.id}
                        type="button"
                        onClick={() => {
                          setPreviewFilter(btn.id);
                          setPreviewPage(1);
                        }}
                        className={`rounded-[4px] border px-3 py-1.5 text-xs font-semibold tabular-nums transition-colors ${
                          previewFilter === btn.id
                            ? 'border-cou-blue bg-cou-blue text-white'
                            : 'border-cou-border bg-white text-cou-text-main hover:bg-cou-bg-page'
                        }`}
                      >
                        {btn.label}
                      </button>
                    ))}
                  </div>

                  <Table
                    caption="Validation preview rows"
                    columns={previewColumns}
                    rows={paginatedPreviewRows}
                    rowKey={(r) => `${r.recordNumber}_${r.student_id}`}
                    emptyTitle="No preview rows in this filter"
                    emptyDescription="Select another filter tab above to inspect rows."
                  />

                  {previewTotalPages > 1 && (
                    <Pagination
                      currentPage={safePreviewPage}
                      totalItems={filteredPreviewRows.length}
                      pageSize={PREVIEW_PAGE_SIZE}
                      onPageChange={setPreviewPage}
                    />
                  )}
                </div>
              )}
            </div>
          )}

          {/* Tab 2: Stored Academic Records */}
          {activeTab === 'records' && (
            <div className="space-y-4">
              <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
                <div className="flex flex-1 flex-col gap-3 sm:flex-row sm:items-end">
                  <div className="w-full sm:max-w-xs">
                    <SearchInput
                      value={recordsSearch}
                      onChange={(val) => {
                        setRecordsSearch(val);
                        setRecordsPage(1);
                      }}
                      placeholder="Search student ID, roll, board..."
                      ariaLabel="Search stored academic records"
                    />
                  </div>
                  <div className="w-full sm:w-52">
                    <Select
                      label="Filter by Board"
                      value={recordsBoard}
                      onChange={(e) => {
                        setRecordsBoard(e.target.value);
                        setRecordsPage(1);
                      }}
                      options={[
                        { value: '', label: 'All Boards' },
                        ...SUPPORTED_ACADEMIC_BOARDS.map((b) => ({ value: b, label: b })),
                      ]}
                    />
                  </div>
                </div>
                <div className="flex items-center gap-2 text-xs text-cou-text-muted tabular-nums">
                  <Database className="h-3.5 w-3.5 text-cou-blue" aria-hidden="true" />
                  <span>{recordsTotal.toLocaleString()} matching record(s)</span>
                </div>
              </div>

              {recordsLoading ? (
                <LoadingState rows={5} label="Loading stored academic records..." />
              ) : recordsError ? (
                <ErrorState
                  message={recordsError}
                  onRetry={() => void loadStoredRecords(recordsPage, recordsSearch, recordsBoard)}
                />
              ) : records.length === 0 ? (
                <EmptyState
                  title="No academic records stored"
                  description="Validate and confirm a bulk JSON upload to populate academic_records.json."
                />
              ) : (
                <>
                  <Table
                    caption="Stored academic records in academic_records.json"
                    columns={storedRecordColumns}
                    rows={records}
                    rowKey={(r) => r.student_id}
                  />
                  <Pagination
                    currentPage={recordsPage}
                    totalItems={recordsTotal}
                    pageSize={RECORDS_PAGE_SIZE}
                    onPageChange={setRecordsPage}
                  />
                </>
              )}
            </div>
          )}

          {/* Tab 3: Import History */}
          {activeTab === 'history' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-xs text-cou-text-muted tabular-nums">
                  <History className="h-3.5 w-3.5 text-cou-blue" aria-hidden="true" />
                  <span>Audit log stored in import_history.json ({historyTotal} batch(es))</span>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => void loadImportHistory(historyPage)}
                >
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Refresh</span>
                </Button>
              </div>

              {historyLoading ? (
                <LoadingState rows={4} label="Loading import history..." />
              ) : historyError ? (
                <ErrorState
                  message={historyError}
                  onRetry={() => void loadImportHistory(historyPage)}
                />
              ) : history.length === 0 ? (
                <EmptyState
                  title="No import batches yet"
                  description="Every confirmed JSON dataset import is recorded here with counts and error snapshots."
                />
              ) : (
                <>
                  <Table
                    caption="Academic dataset import history"
                    columns={historyColumns}
                    rows={history}
                    rowKey={(h) => h.importId}
                  />

                  {expandedHistoryEntry && expandedHistoryEntry.sampleErrors && (
                    <div className="rounded-[4px] border border-cou-border bg-cou-bg-page p-4 space-y-2">
                      <p className="text-xs font-bold text-cou-text-main">
                        Sample Rejected Rows — {expandedHistoryEntry.filename} (
                        {formatDateTime(expandedHistoryEntry.importedAt)})
                      </p>
                      <ul className="space-y-1 text-xs text-cou-red tabular-nums">
                        {expandedHistoryEntry.sampleErrors.map((err, idx) => (
                          <li key={`${err.recordNumber}_${idx}`}>
                            Record #{err.recordNumber}
                            {err.student_id ? ` (${err.student_id})` : ''} [{err.status}]:{' '}
                            {err.reasons.join(' ')}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  <Pagination
                    currentPage={historyPage}
                    totalItems={historyTotal}
                    pageSize={HISTORY_PAGE_SIZE}
                    onPageChange={setHistoryPage}
                  />
                </>
              )}
            </div>
          )}
        </div>
      </Card>
    </section>
  );
}
