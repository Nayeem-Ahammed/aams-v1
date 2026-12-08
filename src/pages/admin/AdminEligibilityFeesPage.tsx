import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Download, Save, Trash2, Upload } from 'lucide-react';
import {
  Alert,
  Breadcrumb,
  Button,
  Card,
  Checkbox,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  FileInput,
  LoadingState,
  Pagination,
  SearchInput,
  Select,
  Table,
  TextInput,
  useToast,
  type TableColumn,
} from '../../components';
import { MIN_PROGRAM_EDIT_REASON_LENGTH } from '../../data/resultRules';
import type { AcademicGroup, BoardStudentRecord, Program, User } from '../../data/types';
import { authService } from '../../services/authService';
import {
  boardRecordService,
  parseBoardRecordsJson,
  SAMPLE_BOARD_RECORDS,
  type BoardJsonParseError,
  type BoardStudentRecordInput,
  type BoardUploadMode,
} from '../../services/boardRecordService';
import { cycleService } from '../../services/cycleService';
import { formatAcademicGroup } from '../../services/eligibilityEngine';
import { programService } from '../../services/programService';

const ALL_GROUPS: AcademicGroup[] = ['SCIENCE', 'HUMANITIES', 'BUSINESS'];
const BOARD_PAGE_SIZE = 8;

export function AdminEligibilityFeesPage() {
  const mountedRef = useRef(true);
  const toast = useToast();

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [programs, setPrograms] = useState<Program[]>([]);
  const [selectedProgramId, setSelectedProgramId] = useState<string>('');
  const [hasApplications, setHasApplications] = useState(false);

  const [applicationFee, setApplicationFee] = useState('1100');
  const [minSscGpa, setMinSscGpa] = useState('4.00');
  const [minHscGpa, setMinHscGpa] = useState('4.00');
  const [minCombinedGpa, setMinCombinedGpa] = useState('8.50');
  const [allowedGroups, setAllowedGroups] = useState<AcademicGroup[]>(['SCIENCE']);

  const [saving, setSaving] = useState(false);
  const [reasonDialogOpen, setReasonDialogOpen] = useState(false);

  // Student Board JSON upload state
  const [boardRecords, setBoardRecords] = useState<BoardStudentRecord[]>([]);
  const [boardSearch, setBoardSearch] = useState('');
  const [boardPage, setBoardPage] = useState(1);
  const [jsonFile, setJsonFile] = useState<File | null>(null);
  const [uploadMode, setUploadMode] = useState<BoardUploadMode>('merge');
  const [parsedRecords, setParsedRecords] = useState<BoardStudentRecordInput[]>([]);
  const [parseErrors, setParseErrors] = useState<BoardJsonParseError[]>([]);
  const [uploadingBoard, setUploadingBoard] = useState(false);
  const [clearingBoard, setClearingBoard] = useState(false);
  const [clearBoardDialogOpen, setClearBoardDialogOpen] = useState(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const syncDraft = useCallback(async (prog: Program) => {
    setApplicationFee(String(prog.applicationFee));
    setMinSscGpa(String(prog.minSscGpa));
    setMinHscGpa(String(prog.minHscGpa));
    setMinCombinedGpa(String(prog.minCombinedGpa));
    setAllowedGroups([...prog.allowedGroups]);
    try {
      const hasApps = await programService.hasProgramApplications(prog.id);
      if (mountedRef.current) setHasApplications(hasApps);
    } catch {
      if (mountedRef.current) setHasApplications(false);
    }
  }, []);

  const loadPrograms = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [user, cycle] = await Promise.all([
        authService.getCurrentUser(),
        cycleService.getActiveCycle(),
      ]);
      const [progs, uploadedBoardRecords] = await Promise.all([
        programService.getProgramsByCycle(cycle?.id),
        boardRecordService.listBoardRecords(),
      ]);
      if (!mountedRef.current) return;
      setCurrentUser(user);
      setPrograms(progs);
      setBoardRecords(uploadedBoardRecords);
      if (progs.length > 0) {
        const target =
          progs.find((p) => p.id === selectedProgramId) ?? progs[0];
        setSelectedProgramId(target.id);
        await syncDraft(target);
      }
      setLoading(false);
    } catch (err) {
      if (mountedRef.current) {
        setError(
          err instanceof Error
            ? err.message
            : 'Unable to load eligibility and fee settings.'
        );
        setLoading(false);
      }
    }
  }, [selectedProgramId, syncDraft]);

  useEffect(() => {
    void loadPrograms();
  }, [loadPrograms]);

  const selectedProgram = useMemo(
    () => programs.find((p) => p.id === selectedProgramId) ?? null,
    [programs, selectedProgramId]
  );

  const handleSelectProgram = (nextId: string) => {
    setSelectedProgramId(nextId);
    const prog = programs.find((p) => p.id === nextId);
    if (prog) {
      void syncDraft(prog);
    }
  };

  const commitSave = async (reason?: string) => {
    if (!selectedProgram || !currentUser) return;
    setSaving(true);
    try {
      const updated = await programService.updateProgram(
        selectedProgram.id,
        {
          cycleId: selectedProgram.cycleId,
          unitCode: selectedProgram.unitCode,
          name: selectedProgram.name,
          description: selectedProgram.description,
          totalSeats: selectedProgram.totalSeats,
          applicationFee: Number(applicationFee),
          minSscGpa: Number(minSscGpa),
          minHscGpa: Number(minHscGpa),
          minCombinedGpa: Number(minCombinedGpa),
          allowedGroups,
          examDate: selectedProgram.examDate,
          examTime: selectedProgram.examTime,
        },
        currentUser.id,
        reason
      );
      toast.success(`Saved eligibility and fee rules for Unit ${updated.unitCode}.`);
      setReasonDialogOpen(false);
      await loadPrograms();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to save unit rules.');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveClick = () => {
    if (!selectedProgram) return;
    if (hasApplications) {
      setReasonDialogOpen(true);
    } else {
      void commitSave();
    }
  };

  const handleJsonFileChange = async (file: File | null) => {
    setJsonFile(file);
    if (!file) {
      setParsedRecords([]);
      setParseErrors([]);
      return;
    }

    try {
      const text = await file.text();
      const result = parseBoardRecordsJson(text);
      setParsedRecords(result.validRecords);
      setParseErrors(result.errors);
    } catch {
      setParsedRecords([]);
      setParseErrors([{ rowIndex: 0, message: 'Unable to read the selected JSON file.' }]);
    }
  };

  const handleDownloadSampleJson = () => {
    const blob = new Blob([JSON.stringify(SAMPLE_BOARD_RECORDS, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'sample-student-board-records.json';
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  const handleUploadBoardRecords = async () => {
    if (parsedRecords.length === 0) return;
    setUploadingBoard(true);
    try {
      const summary = await boardRecordService.uploadBoardRecords(
        parsedRecords,
        uploadMode,
        currentUser?.id
      );
      const updatedList = await boardRecordService.listBoardRecords();
      if (!mountedRef.current) return;
      setBoardRecords(updatedList);
      setJsonFile(null);
      setParsedRecords([]);
      setParseErrors([]);
      setBoardPage(1);
      toast.success(
        `Board records saved (${summary.addedCount} added, ${summary.updatedCount} updated; total ${summary.totalCount}).`
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to upload board records.');
    } finally {
      if (mountedRef.current) {
        setUploadingBoard(false);
      }
    }
  };

  const handleClearBoardRecords = async () => {
    setClearingBoard(true);
    try {
      await boardRecordService.clearBoardRecords(currentUser?.id);
      if (!mountedRef.current) return;
      setBoardRecords([]);
      setBoardPage(1);
      setClearBoardDialogOpen(false);
      toast.success('All uploaded student board records were cleared.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to clear board records.');
    } finally {
      if (mountedRef.current) {
        setClearingBoard(false);
      }
    }
  };

  const filteredBoardRecords = useMemo(() => {
    const q = boardSearch.trim().toLowerCase();
    if (!q) return boardRecords;
    return boardRecords.filter((r) => {
      return (
        (r.studentName ?? '').toLowerCase().includes(q) ||
        r.sscRoll.toLowerCase().includes(q) ||
        r.hscRoll.toLowerCase().includes(q) ||
        r.sscBoard.toLowerCase().includes(q) ||
        r.hscBoard.toLowerCase().includes(q) ||
        r.hscGroup.toLowerCase().includes(q)
      );
    });
  }, [boardRecords, boardSearch]);

  const boardTotalPages = Math.max(1, Math.ceil(filteredBoardRecords.length / BOARD_PAGE_SIZE));
  const safeBoardPage = Math.min(boardPage, boardTotalPages);
  const paginatedBoardRecords = useMemo(() => {
    const start = (safeBoardPage - 1) * BOARD_PAGE_SIZE;
    return filteredBoardRecords.slice(start, start + BOARD_PAGE_SIZE);
  }, [filteredBoardRecords, safeBoardPage]);

  const boardRecordCols: TableColumn<BoardStudentRecord>[] = [
    {
      key: 'studentName',
      header: 'Student',
      render: (r) => <span className="font-medium">{r.studentName || '—'}</span>,
    },
    {
      key: 'ssc',
      header: 'SSC (Board · Roll · Year · GPA)',
      tabular: true,
      render: (r) => (
        <span>
          {r.sscBoard} · {r.sscRoll} · {r.sscYear} · <strong>{r.sscGpa.toFixed(2)}</strong>
        </span>
      ),
    },
    {
      key: 'hsc',
      header: 'HSC (Board · Roll · Year · Group · GPA)',
      tabular: true,
      render: (r) => (
        <span>
          {r.hscBoard} · {r.hscRoll} · {r.hscYear} · {formatAcademicGroup(r.hscGroup)} ·{' '}
          <strong>{r.hscGpa.toFixed(2)}</strong>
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
          {(r.sscGpa + r.hscGpa).toFixed(2)}
        </span>
      ),
    },
  ];

  const overviewCols: TableColumn<Program>[] = [
    {
      key: 'unitCode',
      header: 'Unit',
      render: (p) => <span className="font-bold">Unit {p.unitCode}</span>,
    },
    {
      key: 'name',
      header: 'Program',
      render: (p) => p.name,
    },
    {
      key: 'applicationFee',
      header: 'Fee (BDT)',
      align: 'right',
      tabular: true,
      render: (p) => p.applicationFee.toLocaleString(),
    },
    {
      key: 'minSscGpa',
      header: 'Min SSC / HSC',
      tabular: true,
      render: (p) => `${p.minSscGpa.toFixed(2)} / ${p.minHscGpa.toFixed(2)}`,
    },
    {
      key: 'minCombinedGpa',
      header: 'Min Combined',
      align: 'right',
      tabular: true,
      render: (p) => p.minCombinedGpa.toFixed(2),
    },
    {
      key: 'allowedGroups',
      header: 'Allowed Groups',
      hideOnTablet: true,
      render: (p) => p.allowedGroups.join(', '),
    },
  ];

  if (loading) {
    return <LoadingState rows={4} label="Loading unit eligibility and fee settings..." />;
  }

  if (error) {
    return <ErrorState message={error} onRetry={() => void loadPrograms()} />;
  }

  return (
    <div className="mx-auto max-w-[1280px] space-y-6">
      <header className="flex flex-col gap-3 border-b border-cou-border pb-4 md:flex-row md:items-end md:justify-between">
        <div className="space-y-1.5">
          <Breadcrumb
            items={[
              { label: 'Admin', to: '/admin/dashboard' },
              { label: 'Eligibility & Fees' },
            ]}
          />
          <h1 className="text-2xl font-bold tracking-tight text-cou-text-main">
            Eligibility Thresholds &amp; Application Fees
          </h1>
          <p className="text-sm text-cou-text-muted">
            Configure each unit&apos;s GPA requirements, allowed HSC groups, and fee in BDT. Both the eligibility engine and payment checkout read directly from these settings.
          </p>
        </div>

        <div className="w-full md:w-72">
          <Select
            label="Select Unit to Edit"
            value={selectedProgramId}
            onChange={(e) => handleSelectProgram(e.target.value)}
            options={programs.map((p) => ({
              value: p.id,
              label: `Unit ${p.unitCode} — ${p.name}`,
            }))}
          />
        </div>
      </header>

      <Card banner="Configured Rules Summary">
        <Table
          columns={overviewCols}
          rows={programs}
          rowKey={(p) => p.id}
          onRowClick={(p) => handleSelectProgram(p.id)}
        />
      </Card>

      {selectedProgram && (
        <Card banner={`Edit Unit ${selectedProgram.unitCode} — ${selectedProgram.name}`}>
          <div className="space-y-5">
            {hasApplications && (
              <Alert
                variant="warning"
                title="Applications Already Exist in This Unit"
                message="Saving changes to fee, GPA thresholds, or allowed groups will require an audit reason (minimum 10 characters)."
              />
            )}

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <TextInput
                label="Application Fee (BDT)"
                type="number"
                min={0}
                step="1"
                tabular
                required
                value={applicationFee}
                onChange={(e) => setApplicationFee(e.target.value)}
              />
              <TextInput
                label="Minimum SSC GPA"
                type="number"
                min={0}
                max={5}
                step="0.01"
                tabular
                required
                value={minSscGpa}
                onChange={(e) => setMinSscGpa(e.target.value)}
              />
              <TextInput
                label="Minimum HSC GPA"
                type="number"
                min={0}
                max={5}
                step="0.01"
                tabular
                required
                value={minHscGpa}
                onChange={(e) => setMinHscGpa(e.target.value)}
              />
              <TextInput
                label="Minimum Combined GPA"
                type="number"
                min={0}
                max={10}
                step="0.01"
                tabular
                required
                value={minCombinedGpa}
                onChange={(e) => setMinCombinedGpa(e.target.value)}
              />
            </div>

            <div className="space-y-1.5">
              <span className="block text-sm font-semibold text-cou-text-main">
                Allowed HSC Academic Groups <span className="text-cou-red">*</span>
              </span>
              <div className="flex flex-wrap gap-5 rounded-[4px] border border-cou-border bg-cou-bg-page p-3.5">
                {ALL_GROUPS.map((grp) => (
                  <Checkbox
                    key={grp}
                    label={grp}
                    checked={allowedGroups.includes(grp)}
                    onChange={(e) =>
                      setAllowedGroups((prev) =>
                        e.target.checked
                          ? [...prev, grp]
                          : prev.filter((item) => item !== grp)
                      )
                    }
                  />
                ))}
              </div>
            </div>

            <div className="flex justify-end">
              <Button
                type="button"
                variant="primary-blue"
                loading={saving}
                onClick={handleSaveClick}
                className="w-full sm:w-auto"
              >
                <Save className="h-4 w-4" aria-hidden="true" />
                <span>Save Unit {selectedProgram.unitCode} Rules</span>
              </Button>
            </div>
          </div>
        </Card>
      )}

      <Card banner="Student Board Records (JSON Upload)">
        <div className="space-y-5">
          <Alert
            variant="info"
            title="Primary Bulk Academic JSON Dataset Management Moved to Admin Dashboard"
            message="For bulk academic JSON validation preview, duplicate detection, local backend storage (academic_records.json), and import history, use Student Academic Data Management on the Admin Dashboard."
          >
            <div className="mt-2">
              <Link
                to="/admin/dashboard#student-academic-data-management"
                className="inline-flex min-h-[36px] items-center rounded-[4px] border border-cou-blue bg-white px-3 py-1.5 text-xs font-semibold text-cou-blue hover:bg-cou-blue-light"
              >
                Open Student Academic Data Management
              </Link>
            </div>
          </Alert>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-cou-text-muted">
              Legacy board record utility below. Official verification reads directly from{' '}
              <span className="font-semibold text-cou-text-main">academic_records.json</span>{' '}
              managed on the Admin Dashboard.
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="secondary"
                onClick={handleDownloadSampleJson}
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Download Sample JSON</span>
              </Button>
              <Button
                type="button"
                variant="danger"
                disabled={boardRecords.length === 0}
                onClick={() => setClearBoardDialogOpen(true)}
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Clear All ({boardRecords.length})</span>
              </Button>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-12 md:items-end">
            <div className="md:col-span-8">
              <FileInput
                label="Upload Student Records JSON File"
                accept=".json,application/json"
                file={jsonFile}
                onFileChange={(file) => void handleJsonFileChange(file)}
                buttonLabel="Choose JSON File"
                hint="Required fields per entry: sscRoll, sscBoard, sscGpa, hscRoll, hscBoard, hscGpa (optional: studentName, sscYear, hscYear, sscGroup, hscGroup)."
              />
            </div>
            <div className="md:col-span-4">
              <Select
                label="Import Mode"
                value={uploadMode}
                onChange={(e) => setUploadMode(e.target.value as BoardUploadMode)}
                options={[
                  { value: 'merge', label: 'Merge / Update Existing' },
                  { value: 'replace', label: 'Replace All Records' },
                ]}
              />
            </div>
          </div>

          {(parsedRecords.length > 0 || parseErrors.length > 0) && (
            <div className="space-y-3 rounded-[4px] border border-cou-border bg-cou-bg-page p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-xs font-semibold text-cou-text-main tabular-nums">
                  Parsed {parsedRecords.length} valid record(s)
                  {parseErrors.length > 0 ? ` · ${parseErrors.length} invalid row(s)` : ''}
                </p>
                <Button
                  type="button"
                  variant="primary-blue"
                  disabled={parsedRecords.length === 0}
                  loading={uploadingBoard}
                  onClick={() => void handleUploadBoardRecords()}
                >
                  <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>
                    {uploadingBoard
                      ? 'Uploading...'
                      : `Save ${parsedRecords.length} Record(s)`}
                  </span>
                </Button>
              </div>

              {parseErrors.length > 0 && (
                <Alert
                  variant="warning"
                  title="Some JSON entries had validation errors"
                  message={parseErrors
                    .slice(0, 5)
                    .map((err) =>
                      err.rowIndex > 0 ? `Row ${err.rowIndex}: ${err.message}` : err.message
                    )
                    .join(' | ')}
                />
              )}
            </div>
          )}

          <div className="space-y-3 border-t border-cou-border pt-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm font-semibold text-cou-text-main tabular-nums">
                Uploaded Board Records ({boardRecords.length})
              </p>
              <div className="w-full sm:w-72">
                <SearchInput
                  value={boardSearch}
                  onChange={(val) => {
                    setBoardSearch(val);
                    setBoardPage(1);
                  }}
                  placeholder="Search roll, board, group, name..."
                />
              </div>
            </div>

            {boardRecords.length === 0 ? (
              <EmptyState
                title="No student board records uploaded"
                description="Upload a JSON file above (or download the sample JSON template) so students can check eligibility without logging in."
              />
            ) : (
              <>
                <Table
                  columns={boardRecordCols}
                  rows={paginatedBoardRecords}
                  rowKey={(r) => r.id}
                />
                {boardTotalPages > 1 && (
                  <Pagination
                    currentPage={safeBoardPage}
                    totalItems={filteredBoardRecords.length}
                    pageSize={BOARD_PAGE_SIZE}
                    onPageChange={setBoardPage}
                  />
                )}
              </>
            )}
          </div>
        </div>
      </Card>

      <ConfirmDialog
        open={reasonDialogOpen}
        onClose={() => setReasonDialogOpen(false)}
        onConfirm={(reason) => commitSave(reason)}
        title={`Confirm Unit ${selectedProgram?.unitCode ?? ''} Update`}
        message="Applications already exist for this unit. Enter an audit reason explaining why eligibility rules or fees are being updated."
        confirmLabel="Save & Log Audit"
        requireReason
        minReasonLength={MIN_PROGRAM_EDIT_REASON_LENGTH}
        reasonLabel="Audit Reason"
        reasonPlaceholder="Explain the policy or committee decision (min 10 characters)..."
        loading={saving}
      />

      <ConfirmDialog
        open={clearBoardDialogOpen}
        onClose={() => setClearBoardDialogOpen(false)}
        onConfirm={() => void handleClearBoardRecords()}
        title="Clear Uploaded Student Board Records"
        message={`Remove all ${boardRecords.length} uploaded student board record(s)? Public eligibility checks will not find records until a new JSON file is uploaded.`}
        confirmLabel="Clear All Records"
        variant="danger"
        loading={clearingBoard}
      />
    </div>
  );
}
