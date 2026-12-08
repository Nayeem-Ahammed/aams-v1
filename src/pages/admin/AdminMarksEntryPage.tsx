import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, Download, Upload, UserX } from 'lucide-react';
import {
  Alert,
  Breadcrumb,
  Button,
  Card,
  EmptyState,
  ErrorState,
  FileInput,
  LoadingState,
  Pagination,
  SearchInput,
  Select,
  StatCard,
  StatusBadge,
  Table,
  Tabs,
  TextArea,
  useToast,
  type TableColumn,
} from '../../components';
import { normalizeResultConfig } from '../../data/resultRules';
import type { Program, ResultConfig, User } from '../../data/types';
import { authService } from '../../services/authService';
import { cycleService } from '../../services/cycleService';
import {
  marksService,
  type BulkMarksImportRow,
  type MarksEntryRow,
  type MarksEntrySummary,
  type MarksImportError,
} from '../../services/marksService';
import { programService } from '../../services/programService';
import { resultConfigService } from '../../services/resultConfigService';

const PAGE_SIZE = 12;

function parseCsvLines(text: string): string[][] {
  const rows: string[][] = [];
  const rawLines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  for (const line of rawLines) {
    const cells: string[] = [];
    let current = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          current += '"';
          i += 1;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === ',' && !inQuotes) {
        cells.push(current.trim());
        current = '';
      } else {
        current += ch;
      }
    }
    cells.push(current.trim());
    rows.push(cells);
  }
  return rows;
}

export function AdminMarksEntryPage() {
  const mountedRef = useRef(true);
  const toast = useToast();

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [programs, setPrograms] = useState<Program[]>([]);
  const [selectedProgramId, setSelectedProgramId] = useState<string>('');

  const [tab, setTab] = useState<'enter' | 'import' | 'missing'>('enter');
  const [unitResultConfig, setUnitResultConfig] = useState<ResultConfig | null>(null);
  const [summary, setSummary] = useState<MarksEntrySummary | null>(null);
  const [rows, setRows] = useState<MarksEntryRow[]>([]);
  const [rowsLoading, setRowsLoading] = useState(false);
  const [rowsError, setRowsError] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'ENTERED' | 'ABSENT' | 'MISSING'>(
    'ALL'
  );
  const [page, setPage] = useState(1);

  // Per-row local draft inputs: appId -> sectionName -> string value
  const [draftScores, setDraftScores] = useState<Record<string, Record<string, string>>>({});
  const [rowSavingId, setRowSavingId] = useState<string | null>(null);

  // Bulk import state
  const [csvText, setCsvText] = useState('');
  const [csvFile, setCsvFile] = useState<File | null>(null);
  const [importPreviewRows, setImportPreviewRows] = useState<BulkMarksImportRow[]>([]);
  const [importErrors, setImportErrors] = useState<MarksImportError[]>([]);
  const [importing, setImporting] = useState(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const loadPrograms = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [user, cycle] = await Promise.all([
        authService.getCurrentUser(),
        cycleService.getActiveCycle(),
      ]);
      const progs = await programService.getProgramsByCycle(cycle?.id);
      if (!mountedRef.current) return;
      setCurrentUser(user);
      setPrograms(progs);
      if (progs.length > 0) {
        setSelectedProgramId((prev) =>
          progs.some((p) => p.id === prev) ? prev : progs[0].id
        );
      }
      setLoading(false);
    } catch (err) {
      if (mountedRef.current) {
        setError(err instanceof Error ? err.message : 'Unable to load marks entry.');
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    void loadPrograms();
  }, [loadPrograms]);

  const selectedProgram = useMemo(
    () => programs.find((p) => p.id === selectedProgramId) ?? null,
    [programs, selectedProgramId]
  );

  const normalizedConfig = useMemo(() => {
    if (unitResultConfig) return normalizeResultConfig(unitResultConfig);
    return selectedProgram ? normalizeResultConfig(selectedProgram.resultConfig) : null;
  }, [unitResultConfig, selectedProgram]);

  const loadProgramMarks = useCallback(async (programId: string) => {
    if (!programId) return;
    setRowsLoading(true);
    setRowsError(null);
    try {
      const [configState, sum, list] = await Promise.all([
        resultConfigService.getConfig(programId),
        marksService.getEntrySummary(programId),
        marksService.listEntryRows(programId),
      ]);
      if (!mountedRef.current) return;
      setUnitResultConfig(configState.config);
      setSummary(sum);
      setRows(list);
      const initialDrafts: Record<string, Record<string, string>> = {};
      list.forEach((row) => {
        const map: Record<string, string> = {};
        Object.entries(row.sectionScores).forEach(([k, v]) => {
          map[k] = String(v);
        });
        initialDrafts[row.applicationId] = map;
      });
      setDraftScores(initialDrafts);
      setRowsLoading(false);
    } catch (err) {
      if (mountedRef.current) {
        setRowsError(
          err instanceof Error ? err.message : 'Failed to load eligible applicants.'
        );
        setRowsLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    if (selectedProgramId) {
      setPage(1);
      setImportErrors([]);
      setImportPreviewRows([]);
      void loadProgramMarks(selectedProgramId);
    }
  }, [selectedProgramId, loadProgramMarks]);

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((row) => {
      if (statusFilter !== 'ALL' && row.entryStatus !== statusFilter) return false;
      if (!q) return true;
      return (
        row.rollNumber.toLowerCase().includes(q) ||
        row.applicantName.toLowerCase().includes(q) ||
        row.applicationNo.toLowerCase().includes(q)
      );
    });
  }, [rows, search, statusFilter]);

  const missingRows = useMemo(
    () => rows.filter((r) => r.entryStatus === 'MISSING'),
    [rows]
  );

  useEffect(() => {
    setPage(1);
  }, [search, statusFilter, selectedProgramId]);

  const totalPages = Math.max(1, Math.ceil(filteredRows.length / PAGE_SIZE));
  const clampedPage = Math.min(page, totalPages);
  const pagedRows = useMemo(() => {
    const start = (clampedPage - 1) * PAGE_SIZE;
    return filteredRows.slice(start, start + PAGE_SIZE);
  }, [filteredRows, clampedPage]);

  const computeDraftTotal = (appId: string): string => {
    if (!normalizedConfig) return '0';
    const map = draftScores[appId] ?? {};
    let sum = 0;
    let hasAny = false;
    for (const sec of normalizedConfig.marksDistribution.sections) {
      const raw = (map[sec.name] ?? '').trim();
      if (raw !== '') {
        hasAny = true;
        const num = Number(raw);
        if (Number.isFinite(num)) sum += num;
      }
    }
    return hasAny ? String(Math.round(sum * 100) / 100) : '—';
  };

  const handleScoreInputChange = (appId: string, sectionName: string, value: string) => {
    setDraftScores((prev) => ({
      ...prev,
      [appId]: {
        ...(prev[appId] ?? {}),
        [sectionName]: value,
      },
    }));
  };

  const handleSaveRow = async (row: MarksEntryRow) => {
    if (!currentUser || !normalizedConfig || !selectedProgramId) return;
    const rawMap = draftScores[row.applicationId] ?? {};
    setRowSavingId(row.applicationId);
    try {
      await marksService.saveMarks(
        selectedProgramId,
        row.rollNumber,
        rawMap,
        currentUser.id
      );
      toast.success(`Marks saved for Roll ${row.rollNumber}.`);
      await loadProgramMarks(selectedProgramId);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to save marks.');
    } finally {
      setRowSavingId(null);
    }
  };

  const handleMarkAbsent = async (row: MarksEntryRow) => {
    if (!currentUser || !selectedProgramId) return;
    setRowSavingId(row.applicationId);
    try {
      await marksService.markAbsent(selectedProgramId, row.rollNumber, currentUser.id);
      toast.success(`Roll ${row.rollNumber} marked Absent.`);
      await loadProgramMarks(selectedProgramId);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to mark absent.');
    } finally {
      setRowSavingId(null);
    }
  };

  const handleDownloadTemplate = () => {
    if (!selectedProgram || !normalizedConfig) return;
    const headers = [
      'roll',
      ...normalizedConfig.marksDistribution.sections.map((s) => s.name),
    ];
    const sampleRows = rows.slice(0, 5).map((r) => [
      r.rollNumber,
      ...normalizedConfig.marksDistribution.sections.map((s) =>
        r.entryStatus === 'ABSENT'
          ? 'ABSENT'
          : r.sectionScores[s.name] !== undefined
            ? String(r.sectionScores[s.name])
            : '0'
      ),
    ]);
    const lines = [headers.join(','), ...sampleRows.map((arr) => arr.join(','))];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `marks_template_unit_${selectedProgram.unitCode.toLowerCase()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const parseBulkInput = (text: string) => {
    if (!normalizedConfig) return;
    const parsedLines = parseCsvLines(text);
    if (parsedLines.length === 0) {
      setImportPreviewRows([]);
      setImportErrors([]);
      return;
    }

    const sections = normalizedConfig.marksDistribution.sections;
    const firstRowLower = (parsedLines[0][0] ?? '').toLowerCase();
    const hasHeader =
      firstRowLower === 'roll' ||
      firstRowLower === 'rollnumber' ||
      firstRowLower === 'roll number';

    const dataLines = hasHeader ? parsedLines.slice(1) : parsedLines;
    const preview: BulkMarksImportRow[] = dataLines.map((cells, idx) => {
      const rollNumber = cells[0] ?? '';
      const secondCell = (cells[1] ?? '').trim().toUpperCase();
      const isAbsent = secondCell === 'ABSENT';
      const sectionMarks: Record<string, unknown> = {};
      if (!isAbsent) {
        sections.forEach((sec, sIdx) => {
          sectionMarks[sec.name] = cells[sIdx + 1] ?? '';
        });
      }
      return {
        rowNumber: hasHeader ? idx + 2 : idx + 1,
        rollNumber,
        isAbsent,
        sectionMarks,
      };
    });

    setImportPreviewRows(preview);
    setImportErrors([]);
  };

  const handleFilePick = async (file: File | null) => {
    setCsvFile(file);
    if (!file) return;
    const content = await file.text();
    setCsvText(content);
    parseBulkInput(content);
  };

  const handleCommitBulkImport = async () => {
    if (!currentUser || !selectedProgramId) return;
    if (importPreviewRows.length === 0) {
      parseBulkInput(csvText);
    }
    const targetRows = importPreviewRows;
    if (targetRows.length === 0) {
      toast.error('Paste CSV data or choose a CSV file first.');
      return;
    }

    setImporting(true);
    try {
      const res = await marksService.importMarks(
        selectedProgramId,
        targetRows,
        currentUser.id
      );
      if (!res.success) {
        setImportErrors(res.errors);
        toast.error(
          `Import blocked: ${res.errors.length} row error(s) found. No marks were saved.`
        );
      } else {
        setImportErrors([]);
        setCsvText('');
        setCsvFile(null);
        setImportPreviewRows([]);
        toast.success(`Imported marks for ${res.importedCount} applicant(s).`);
        await loadProgramMarks(selectedProgramId);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Bulk import failed.');
    } finally {
      setImporting(false);
    }
  };

  const missingColumns: TableColumn<MarksEntryRow>[] = [
    {
      key: 'rollNumber',
      header: 'Roll Number',
      tabular: true,
      sortable: true,
      render: (r) => <span className="font-bold text-cou-text-main">{r.rollNumber}</span>,
    },
    {
      key: 'applicantName',
      header: 'Applicant Name',
      sortable: true,
      render: (r) => r.applicantName,
    },
    {
      key: 'applicationNo',
      header: 'Application No',
      tabular: true,
      hideOnTablet: true,
      render: (r) => r.applicationNo,
    },
    {
      key: 'entryStatus',
      header: 'Status',
      render: (r) => <StatusBadge status={r.entryStatus} />,
    },
    {
      key: 'actions',
      header: 'Quick Action',
      align: 'right',
      render: (r) => (
        <Button
          type="button"
          variant="secondary"
          className="md:!min-h-[34px] !px-2.5 !py-1 text-xs"
          disabled={Boolean(summary?.isPublished) || rowSavingId === r.applicationId}
          onClick={() => void handleMarkAbsent(r)}
        >
          <UserX className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Mark Absent</span>
        </Button>
      ),
    },
  ];

  if (loading) {
    return <LoadingState rows={5} label="Loading marks entry workspace..." />;
  }

  if (error) {
    return <ErrorState message={error} onRetry={() => void loadPrograms()} />;
  }

  const isLocked = Boolean(summary?.isPublished);

  return (
    <div className="mx-auto max-w-[1280px] space-y-6">
      <header className="flex flex-col gap-3 border-b border-cou-border pb-4 md:flex-row md:items-end md:justify-between">
        <div className="space-y-1.5">
          <Breadcrumb
            items={[
              { label: 'Admin', to: '/admin/dashboard' },
              { label: 'Marks Entry' },
            ]}
          />
          <h1 className="text-2xl font-bold tracking-tight text-cou-text-main">
            Marks Entry
          </h1>
          <p className="text-sm text-cou-text-muted">
            Enter or bulk import section marks matched strictly by Roll Number for Seat Assigned applicants.
          </p>
        </div>

        <div className="w-full md:w-72">
          <Select
            label="Admission Unit"
            value={selectedProgramId}
            onChange={(e) => setSelectedProgramId(e.target.value)}
            options={programs.map((p) => ({
              value: p.id,
              label: `Unit ${p.unitCode} — ${p.name}`,
            }))}
          />
        </div>
      </header>

      {isLocked && (
        <Alert
          variant="warning"
          title="Marks Entry Locked (Results Published)"
          message="Direct marks editing and bulk import are locked after publication. To modify an individual applicant's marks with audit logging, use Correct Marks on Result Review and Publish."
        >
          <div className="pt-2">
            <Link
              to="/admin/results"
              className="inline-flex min-h-[40px] items-center rounded-[4px] bg-cou-blue px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-cou-blue-dark whitespace-nowrap"
            >
              Go to Correct Marks
            </Link>
          </div>
        </Alert>
      )}

      {rowsError ? (
        <ErrorState
          message={rowsError}
          onRetry={() => void loadProgramMarks(selectedProgramId)}
        />
      ) : rowsLoading ? (
        <LoadingState rows={5} label="Loading roll roster and marks..." />
      ) : !selectedProgram || !normalizedConfig ? (
        <Card banner="Marks Entry">
          <EmptyState
            title="No admission unit selected"
            description="Select an admission unit to enter marks."
          />
        </Card>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            <StatCard label="Eligible (Seat Assigned)" value={summary?.eligible ?? 0} />
            <StatCard label="Entered" value={summary?.entered ?? 0} />
            <StatCard label="Absent" value={summary?.absent ?? 0} />
            <StatCard label="Missing Marks" value={summary?.missing ?? 0} />
          </div>

          <Tabs
            activeId={tab}
            onChange={(id) => setTab(id as 'enter' | 'import' | 'missing')}
            ariaLabel="Marks Entry Tabs"
            items={[
              { id: 'enter', label: 'Enter Marks', count: rows.length },
              { id: 'import', label: 'Bulk Import' },
              { id: 'missing', label: 'Missing Marks', count: missingRows.length },
            ]}
          />

          {tab === 'enter' && (
            <Card banner={`Unit ${selectedProgram.unitCode} Marks Entry`}>
              {rows.length === 0 ? (
                <EmptyState
                  title="No eligible applicants for marks entry"
                  description="Only applicants with Seat Assigned status appear here. Generate admit cards and publish the exam seat plan first."
                />
              ) : (
                <div className="space-y-4">
                  <div className="grid grid-cols-1 gap-3 md:grid-cols-12 md:items-end">
                    <div className="md:col-span-8">
                      <SearchInput
                        value={search}
                        onChange={setSearch}
                        placeholder="Search by roll number, name, or application no..."
                      />
                    </div>
                    <div className="md:col-span-4">
                      <Select
                        label="Filter Status"
                        value={statusFilter}
                        onChange={(e) =>
                          setStatusFilter(
                            e.target.value as 'ALL' | 'ENTERED' | 'ABSENT' | 'MISSING'
                          )
                        }
                        options={[
                          { value: 'ALL', label: 'All Eligible' },
                          { value: 'ENTERED', label: 'Entered' },
                          { value: 'ABSENT', label: 'Absent' },
                          { value: 'MISSING', label: 'Missing' },
                        ]}
                      />
                    </div>
                  </div>

                  {pagedRows.length === 0 ? (
                    <EmptyState
                      title="No matching rows"
                      description="Try clearing or adjusting your search filter."
                    />
                  ) : (
                    <>
                      {/* Mobile (<768px): stacked cards with section inputs */}
                      <div className="space-y-3 md:hidden">
                        {pagedRows.map((row) => (
                          <div
                            key={row.applicationId}
                            className="rounded-[4px] border border-cou-border bg-white p-3.5 space-y-3"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div>
                                <p className="text-sm font-bold text-cou-text-main tabular-nums">
                                  {row.rollNumber}
                                </p>
                                <p className="text-xs text-cou-text-muted">
                                  {row.applicantName} · {row.applicationNo}
                                </p>
                              </div>
                              <StatusBadge status={row.entryStatus} />
                            </div>

                            <div className="grid grid-cols-1 gap-2.5">
                              {normalizedConfig.marksDistribution.sections.map((sec) => (
                                <label
                                  key={sec.id}
                                  className="block text-xs font-semibold text-cou-text-main"
                                >
                                  <span>
                                    {sec.name} (max {sec.maxMarks})
                                  </span>
                                  <input
                                    type="number"
                                    min={0}
                                    max={sec.maxMarks}
                                    step="any"
                                    disabled={isLocked}
                                    value={
                                      draftScores[row.applicationId]?.[sec.name] ?? ''
                                    }
                                    onChange={(e) =>
                                      handleScoreInputChange(
                                        row.applicationId,
                                        sec.name,
                                        e.target.value
                                      )
                                    }
                                    className="mt-1 min-h-[44px] w-full rounded-[4px] border border-cou-border bg-white px-3 text-sm tabular-nums disabled:bg-cou-bg-page"
                                  />
                                </label>
                              ))}
                            </div>

                            <div className="flex items-center justify-between border-t border-cou-border pt-2 text-xs">
                              <span className="text-cou-text-muted">Total Preview:</span>
                              <span className="text-sm font-bold text-cou-text-main tabular-nums">
                                {row.entryStatus === 'ABSENT'
                                  ? 'ABSENT'
                                  : `${computeDraftTotal(row.applicationId)} / ${normalizedConfig.marksDistribution.totalMaxMarks}`}
                              </span>
                            </div>

                            <div className="grid grid-cols-2 gap-2">
                              <Button
                                type="button"
                                variant="primary-blue"
                                disabled={isLocked || rowSavingId === row.applicationId}
                                loading={rowSavingId === row.applicationId}
                                onClick={() => void handleSaveRow(row)}
                                className="min-h-[44px] w-full"
                              >
                                <Check className="h-4 w-4" aria-hidden="true" />
                                <span>Save</span>
                              </Button>
                              <Button
                                type="button"
                                variant="secondary"
                                disabled={isLocked || rowSavingId === row.applicationId}
                                onClick={() => void handleMarkAbsent(row)}
                                className="min-h-[44px] w-full"
                              >
                                <UserX className="h-4 w-4" aria-hidden="true" />
                                <span>Absent</span>
                              </Button>
                            </div>
                          </div>
                        ))}
                      </div>

                      {/* Tablet & Desktop (>=768px): horizontally contained editable table */}
                      <div className="hidden md:block overflow-x-auto rounded-[4px] border border-cou-border bg-white">
                        <table className="w-full border-collapse text-left text-sm">
                          <thead className="border-b border-cou-border bg-cou-bg-page">
                            <tr className="h-[40px]">
                              <th className="px-3 py-2 text-xs font-semibold text-cou-text-muted whitespace-nowrap">
                                Roll
                              </th>
                              <th className="px-3 py-2 text-xs font-semibold text-cou-text-muted whitespace-nowrap">
                                Applicant
                              </th>
                              {normalizedConfig.marksDistribution.sections.map((sec) => (
                                <th
                                  key={sec.id}
                                  className="px-3 py-2 text-xs font-semibold text-cou-text-muted whitespace-nowrap"
                                >
                                  {sec.name} ({sec.maxMarks})
                                </th>
                              ))}
                              <th className="px-3 py-2 text-right text-xs font-semibold text-cou-text-muted whitespace-nowrap">
                                Total
                              </th>
                              <th className="px-3 py-2 text-xs font-semibold text-cou-text-muted whitespace-nowrap">
                                Status
                              </th>
                              <th className="px-3 py-2 text-right text-xs font-semibold text-cou-text-muted whitespace-nowrap">
                                Actions
                              </th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-cou-border">
                            {pagedRows.map((row) => (
                              <tr key={row.applicationId} className="hover:bg-cou-bg-page/60">
                                <td className="px-3 py-2 font-bold text-cou-text-main tabular-nums whitespace-nowrap">
                                  {row.rollNumber}
                                </td>
                                <td className="px-3 py-2 text-cou-text-main">
                                  <div className="font-medium">{row.applicantName}</div>
                                  <div className="text-xs text-cou-text-muted tabular-nums">
                                    {row.applicationNo}
                                  </div>
                                </td>
                                {normalizedConfig.marksDistribution.sections.map((sec) => (
                                  <td key={sec.id} className="px-3 py-2">
                                    <input
                                      type="number"
                                      min={0}
                                      max={sec.maxMarks}
                                      step="any"
                                      aria-label={`${row.rollNumber} ${sec.name}`}
                                      disabled={isLocked}
                                      value={
                                        draftScores[row.applicationId]?.[sec.name] ?? ''
                                      }
                                      onChange={(e) =>
                                        handleScoreInputChange(
                                          row.applicationId,
                                          sec.name,
                                          e.target.value
                                        )
                                      }
                                      className="h-[36px] w-24 rounded-[4px] border border-cou-border bg-white px-2 text-sm tabular-nums disabled:bg-cou-bg-page"
                                    />
                                  </td>
                                ))}
                                <td className="px-3 py-2 text-right font-bold text-cou-text-main tabular-nums whitespace-nowrap">
                                  {row.entryStatus === 'ABSENT'
                                    ? 'ABSENT'
                                    : computeDraftTotal(row.applicationId)}
                                </td>
                                <td className="px-3 py-2 whitespace-nowrap">
                                  <StatusBadge status={row.entryStatus} />
                                </td>
                                <td className="px-3 py-2 text-right whitespace-nowrap">
                                  <div className="inline-flex items-center gap-1.5">
                                    <Button
                                      type="button"
                                      variant="primary-blue"
                                      className="md:!min-h-[34px] !px-2.5 !py-1 text-xs"
                                      disabled={
                                        isLocked || rowSavingId === row.applicationId
                                      }
                                      loading={rowSavingId === row.applicationId}
                                      onClick={() => void handleSaveRow(row)}
                                    >
                                      Save
                                    </Button>
                                    <Button
                                      type="button"
                                      variant="secondary"
                                      className="md:!min-h-[34px] !px-2.5 !py-1 text-xs"
                                      disabled={
                                        isLocked || rowSavingId === row.applicationId
                                      }
                                      onClick={() => void handleMarkAbsent(row)}
                                    >
                                      Absent
                                    </Button>
                                  </div>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>

                      <Pagination
                        currentPage={clampedPage}
                        totalItems={filteredRows.length}
                        pageSize={PAGE_SIZE}
                        onPageChange={setPage}
                      />
                    </>
                  )}
                </div>
              )}
            </Card>
          )}

          {tab === 'import' && (
            <Card banner="Bulk CSV Marks Import">
              <div className="space-y-5">
                <Alert
                  variant="info"
                  title="CSV Format (All-or-Nothing Validation)"
                  message={`Format: roll,${normalizedConfig.marksDistribution.sections
                    .map((s) => s.name)
                    .join(
                      ','
                    )}. To mark an applicant absent in CSV, put ABSENT in the first mark column. Any invalid row aborts the entire upload with a detailed row error report.`}
                >
                  <div className="pt-2">
                    <Button
                      type="button"
                      variant="secondary"
                      className="md:!min-h-[34px] !px-2.5 !py-1 text-xs"
                      onClick={handleDownloadTemplate}
                    >
                      <Download className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Download Template</span>
                    </Button>
                  </div>
                </Alert>

                <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                  <FileInput
                    label="Upload .csv File"
                    accept=".csv,text/csv"
                    file={csvFile}
                    disabled={isLocked}
                    onFileChange={(file) => void handleFilePick(file)}
                  />

                  <TextArea
                    label="Or Paste CSV Rows"
                    rows={6}
                    disabled={isLocked}
                    placeholder={`roll,${normalizedConfig.marksDistribution.sections
                      .map((s) => s.name)
                      .join(',')}\nA00001,35,34,18`}
                    value={csvText}
                    onChange={(e) => {
                      setCsvText(e.target.value);
                      parseBulkInput(e.target.value);
                    }}
                  />
                </div>

                {importPreviewRows.length > 0 && (
                  <div className="rounded-[4px] border border-cou-border bg-cou-bg-page p-3.5 space-y-2">
                    <p className="text-xs font-semibold text-cou-text-main tabular-nums">
                      Parsed Preview: {importPreviewRows.length} row(s) ready to validate and import
                    </p>
                    <div className="max-h-48 overflow-auto rounded-[4px] border border-cou-border bg-white p-2 text-xs tabular-nums">
                      {importPreviewRows.slice(0, 15).map((r) => (
                        <div
                          key={`${r.rowNumber}_${r.rollNumber}`}
                          className="flex flex-wrap justify-between gap-2 border-b border-cou-border py-1 last:border-b-0"
                        >
                          <span className="font-semibold">
                            Row {r.rowNumber}: {r.rollNumber || '—'}
                          </span>
                          <span className="text-cou-text-muted">
                            {r.isAbsent
                              ? 'ABSENT'
                              : Object.entries(r.sectionMarks)
                                  .map(([k, v]) => `${k}: ${String(v)}`)
                                  .join(' · ')}
                          </span>
                        </div>
                      ))}
                      {importPreviewRows.length > 15 && (
                        <p className="pt-1 text-cou-text-muted">
                          ...and {importPreviewRows.length - 15} more row(s)
                        </p>
                      )}
                    </div>
                  </div>
                )}

                {importErrors.length > 0 && (
                  <div className="space-y-2">
                    <Alert
                      variant="error"
                      title={`Bulk Import Rejected (${importErrors.length} row error${
                        importErrors.length === 1 ? '' : 's'
                      })`}
                      message="No marks were saved. Fix all listed row errors and re-submit."
                    />
                    <div className="max-h-60 overflow-auto rounded-[4px] border border-cou-red bg-cou-red-light/20 p-3 text-xs space-y-1">
                      {importErrors.map((errItem, idx) => (
                        <p key={idx} className="text-cou-red">
                          <strong>
                            Row {errItem.rowNumber} ({errItem.rollNumber}):
                          </strong>{' '}
                          {errItem.message}
                        </p>
                      ))}
                    </div>
                  </div>
                )}

                <div className="flex justify-end">
                  <Button
                    type="button"
                    variant="primary-blue"
                    disabled={isLocked || importing || importPreviewRows.length === 0}
                    loading={importing}
                    onClick={() => void handleCommitBulkImport()}
                    className="w-full sm:w-auto"
                  >
                    <Upload className="h-4 w-4" aria-hidden="true" />
                    <span>Import Marks</span>
                  </Button>
                </div>
              </div>
            </Card>
          )}

          {tab === 'missing' && (
            <Card banner="Applicants Missing Marks">
              <Table
                columns={missingColumns}
                rows={missingRows}
                rowKey={(r) => r.applicationId}
                searchable
                searchPlaceholder="Search missing rolls..."
                pagination
                pageSize={10}
                emptyTitle="No missing marks"
                emptyDescription="All eligible applicants in this unit have either entered marks or Absent status."
              />
            </Card>
          )}
        </>
      )}
    </div>
  );
}
