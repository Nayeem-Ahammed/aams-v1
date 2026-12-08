import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Calculator,
  Download,
  Edit3,
  Printer,
  Send,
  Undo2,
} from 'lucide-react';
import {
  Alert,
  Breadcrumb,
  Button,
  Card,
  Checkbox,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  InfoRow,
  LoadingState,
  Modal,
  SearchInput,
  Select,
  StatCard,
  StatusBadge,
  Stepper,
  Table,
  Tabs,
  TextArea,
  TextInput,
  useToast,
  type StepperStep,
  type TableColumn,
} from '../../components';
import {
  MIN_MARKS_CORRECTION_REASON_LENGTH,
  MIN_RESULT_UNPUBLISH_REASON_LENGTH,
  MIN_TIE_RESOLUTION_REASON_LENGTH,
  normalizeResultConfig,
} from '../../data/resultRules';
import type { AuditLog, Program, ResultConfig, User } from '../../data/types';
import { authService } from '../../services/authService';
import { cycleService } from '../../services/cycleService';
import { programService } from '../../services/programService';
import { resultConfigService } from '../../services/resultConfigService';
import {
  resultService,
  type AdminResultRow,
  type ProgramResultStatus,
  type TieGroupDetail,
} from '../../services/resultService';

function downloadCsv(filename: string, content: string): void {
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function buildWorkflowSteps(status: ProgramResultStatus): StepperStep[] {
  const marksComplete = status.eligibleCount > 0 && status.missingCount === 0;
  const calcComplete = status.isCalculated && !status.isOutdated;
  const tiesComplete = calcComplete && status.unresolvedTieCount === 0;
  return [
    {
      id: 'marks',
      label: 'Marks',
      status: marksComplete ? 'completed' : 'current',
    },
    {
      id: 'calculated',
      label: 'Calculated',
      status: status.isOutdated
        ? 'error'
        : calcComplete
          ? 'completed'
          : marksComplete
            ? 'current'
            : 'upcoming',
    },
    {
      id: 'ties',
      label: 'Ties',
      status:
        status.unresolvedTieCount > 0
          ? 'error'
          : tiesComplete
            ? 'completed'
            : 'upcoming',
    },
    {
      id: 'published',
      label: 'Published',
      status: status.isPublished
        ? 'completed'
        : tiesComplete
          ? 'current'
          : 'upcoming',
    },
  ];
}

export function AdminResultsPage() {
  const mountedRef = useRef(true);
  const toast = useToast();

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [programs, setPrograms] = useState<Program[]>([]);
  const [selectedProgramId, setSelectedProgramId] = useState<string>('');

  const [tab, setTab] = useState<'results' | 'merit' | 'ties' | 'corrections'>('results');
  const [unitResultConfig, setUnitResultConfig] = useState<ResultConfig | null>(null);
  const [statusLoading, setStatusLoading] = useState(false);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [resStatus, setResStatus] = useState<ProgramResultStatus | null>(null);
  const [resultRows, setResultRows] = useState<AdminResultRow[]>([]);
  const [meritRows, setMeritRows] = useState<AdminResultRow[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);

  const [search, setSearch] = useState('');
  const [passFilter, setPassFilter] = useState<'ALL' | 'PASS' | 'FAIL' | 'ABSENT'>('ALL');
  const [tieOnly, setTieOnly] = useState(false);

  const [calcDialogOpen, setCalcDialogOpen] = useState(false);
  const [publishDialogOpen, setPublishDialogOpen] = useState(false);
  const [unpublishDialogOpen, setUnpublishDialogOpen] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);

  // Tie resolution drafts: groupId -> ordered applicationIds & reason
  const [tieOrders, setTieOrders] = useState<Record<string, string[]>>({});
  const [tieReasons, setTieReasons] = useState<Record<string, string>>({});
  const [resolvingGroupId, setResolvingGroupId] = useState<string | null>(null);

  // Correct Marks Modal
  const [correctModalOpen, setCorrectModalOpen] = useState(false);
  const [correctRoll, setCorrectRoll] = useState('');
  const [correctScores, setCorrectScores] = useState<Record<string, string>>({});
  const [correctReason, setCorrectReason] = useState('');
  const [correcting, setCorrecting] = useState(false);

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
        setError(err instanceof Error ? err.message : 'Unable to load results console.');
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

  const loadUnitResults = useCallback(async (programId: string) => {
    if (!programId) return;
    setStatusLoading(true);
    setStatusError(null);
    try {
      const [configState, st, allRows, merit, logs] = await Promise.all([
        resultConfigService.getConfig(programId),
        resultService.getResultStatus(programId),
        resultService.listResults(programId),
        resultService.getMeritList(programId),
        resultService.listCorrectionAuditLogs(programId),
      ]);
      if (!mountedRef.current) return;
      setUnitResultConfig(configState.config);
      setResStatus(st);
      setResultRows(allRows);
      setMeritRows(merit.entries);
      setAuditLogs(logs);

      const nextOrders: Record<string, string[]> = {};
      st.tieGroups.forEach((g) => {
        nextOrders[g.groupId] = g.candidates.map((c) => c.applicationId);
      });
      setTieOrders(nextOrders);
      setStatusLoading(false);
    } catch (err) {
      if (mountedRef.current) {
        setStatusError(
          err instanceof Error ? err.message : 'Failed to load unit results.'
        );
        setStatusLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    if (selectedProgramId) {
      void loadUnitResults(selectedProgramId);
    }
  }, [selectedProgramId, loadUnitResults]);

  const filteredResults = useMemo(() => {
    const q = search.trim().toLowerCase();
    return resultRows.filter((row) => {
      if (passFilter !== 'ALL' && row.passStatus !== passFilter) return false;
      if (tieOnly && row.tieStatus === 'NONE') return false;
      if (!q) return true;
      return (
        row.rollNumber.toLowerCase().includes(q) ||
        row.applicantName.toLowerCase().includes(q) ||
        row.applicationNo.toLowerCase().includes(q)
      );
    });
  }, [resultRows, search, passFilter, tieOnly]);

  const passCount = useMemo(
    () => resultRows.filter((r) => r.passStatus === 'PASS').length,
    [resultRows]
  );
  const failCount = useMemo(
    () => resultRows.filter((r) => r.passStatus === 'FAIL').length,
    [resultRows]
  );
  const absentCount = useMemo(
    () => resultRows.filter((r) => r.passStatus === 'ABSENT').length,
    [resultRows]
  );

  const handleCalculate = async () => {
    if (!currentUser || !selectedProgramId) return;
    setActionBusy(true);
    try {
      const out = await resultService.calculateResults(
        selectedProgramId,
        currentUser.id
      );
      toast.success(
        `Calculated ${out.resultsCount} results (${out.rankedPassCount} PASS, ${out.unresolvedTieCount} unresolved tie group(s)).`
      );
      setCalcDialogOpen(false);
      await loadUnitResults(selectedProgramId);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Calculation failed.');
    } finally {
      setActionBusy(false);
    }
  };

  const handlePublish = async () => {
    if (!currentUser || !selectedProgramId) return;
    setActionBusy(true);
    try {
      const out = await resultService.publishResults(selectedProgramId, currentUser.id);
      toast.success(`Published official results for ${out.publishedCount} applicant(s).`);
      setPublishDialogOpen(false);
      await loadUnitResults(selectedProgramId);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Publish failed.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleUnpublish = async (reason?: string) => {
    if (!currentUser || !selectedProgramId || !reason) return;
    setActionBusy(true);
    try {
      await resultService.unpublishResults(selectedProgramId, currentUser.id, reason);
      toast.success('Results unpublished and reverted to Seat Assigned.');
      setUnpublishDialogOpen(false);
      await loadUnitResults(selectedProgramId);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unpublish failed.');
    } finally {
      setActionBusy(false);
    }
  };

  const moveTieCandidate = (groupId: string, index: number, delta: -1 | 1) => {
    setTieOrders((prev) => {
      const order = [...(prev[groupId] ?? [])];
      const nextIdx = index + delta;
      if (nextIdx < 0 || nextIdx >= order.length) return prev;
      [order[index], order[nextIdx]] = [order[nextIdx], order[index]];
      return { ...prev, [groupId]: order };
    });
  };

  const setTieCandidateRank = (
    groupId: string,
    appId: string,
    targetPositionOneBased: number
  ) => {
    setTieOrders((prev) => {
      const order = [...(prev[groupId] ?? [])];
      const currentIdx = order.indexOf(appId);
      const nextIdx = Math.max(0, Math.min(order.length - 1, targetPositionOneBased - 1));
      if (currentIdx === -1 || currentIdx === nextIdx) return prev;
      order.splice(currentIdx, 1);
      order.splice(nextIdx, 0, appId);
      return { ...prev, [groupId]: order };
    });
  };

  const handleSaveTieResolution = async (group: TieGroupDetail) => {
    if (!currentUser || !selectedProgramId) return;
    const order = tieOrders[group.groupId] ?? group.candidates.map((c) => c.applicationId);
    const reason = (tieReasons[group.groupId] ?? '').trim();
    if (reason.length < MIN_TIE_RESOLUTION_REASON_LENGTH) {
      toast.error(
        `Please enter a reason of at least ${MIN_TIE_RESOLUTION_REASON_LENGTH} characters.`
      );
      return;
    }

    setResolvingGroupId(group.groupId);
    try {
      await resultService.resolveTie(
        selectedProgramId,
        group.groupId,
        order,
        reason,
        currentUser.id
      );
      toast.success('Tie resolved and merit positions recalculated.');
      await loadUnitResults(selectedProgramId);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to resolve tie.');
    } finally {
      setResolvingGroupId(null);
    }
  };

  const openCorrectionModalForRow = (row?: AdminResultRow) => {
    if (!normalizedConfig) return;
    if (row) {
      setCorrectRoll(row.rollNumber);
      const map: Record<string, string> = {};
      normalizedConfig.marksDistribution.sections.forEach((sec) => {
        map[sec.name] = String(row.sectionScores[sec.name] ?? 0);
      });
      setCorrectScores(map);
    } else {
      setCorrectRoll('');
      const map: Record<string, string> = {};
      normalizedConfig.marksDistribution.sections.forEach((sec) => {
        map[sec.name] = '0';
      });
      setCorrectScores(map);
    }
    setCorrectReason('');
    setCorrectModalOpen(true);
  };

  const handleCommitCorrection = async () => {
    if (!currentUser || !selectedProgramId || !normalizedConfig) return;
    const numericMap: Record<string, number> = {};
    for (const sec of normalizedConfig.marksDistribution.sections) {
      const val = Number(correctScores[sec.name]);
      if (!Number.isFinite(val)) {
        toast.error(`Enter a valid numeric mark for "${sec.name}".`);
        return;
      }
      numericMap[sec.name] = val;
    }

    setCorrecting(true);
    try {
      const out = await resultService.correctMarks(
        selectedProgramId,
        correctRoll,
        numericMap,
        correctReason,
        currentUser.id
      );
      toast.success(
        `Updated Roll ${out.correctedRoll}. Notified ${out.affectedApplicantsCount} affected applicant(s).`
      );
      setCorrectModalOpen(false);
      await loadUnitResults(selectedProgramId);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Correction failed.');
    } finally {
      setCorrecting(false);
    }
  };

  const handleExportResultsCsv = async (meritOnly: boolean) => {
    if (!selectedProgram) return;
    try {
      const csv = await resultService.exportResultsCsv(
        selectedProgram.id,
        meritOnly
          ? { meritOnly: true }
          : {
              search: search || undefined,
              passStatus: passFilter,
              tieOnly,
            },
        meritOnly ? meritRows : filteredResults
      );
      downloadCsv(
        meritOnly
          ? `unit_${selectedProgram.unitCode.toLowerCase()}_merit_list.csv`
          : `unit_${selectedProgram.unitCode.toLowerCase()}_results.csv`,
        csv
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to export CSV.');
    }
  };

  const handlePrintMeritList = () => {
    document.body.classList.add('aams-printing-report');
    const cleanup = () => {
      document.body.classList.remove('aams-printing-report');
      window.removeEventListener('afterprint', cleanup);
    };
    window.addEventListener('afterprint', cleanup);
    window.print();
    window.setTimeout(cleanup, 800);
  };

  const showGrades = Boolean(
    normalizedConfig?.enableGpaScale && normalizedConfig.gradingScale.length > 0
  );

  const resultColumns: TableColumn<AdminResultRow>[] = [
    {
      key: 'meritPosition',
      header: 'Position',
      align: 'right',
      tabular: true,
      sortable: true,
      sortValue: (r) => r.meritPosition ?? 999999,
      render: (r) =>
        r.meritPosition !== null ? (
          <span className="font-bold text-cou-text-main">{r.meritPosition}</span>
        ) : (
          '—'
        ),
    },
    {
      key: 'rollNumber',
      header: 'Roll',
      tabular: true,
      sortable: true,
      render: (r) => <span className="font-semibold">{r.rollNumber}</span>,
    },
    {
      key: 'applicantName',
      header: 'Name',
      sortable: true,
      render: (r) => r.applicantName,
    },
    {
      key: 'totalMarks',
      header: 'Total Marks',
      align: 'right',
      tabular: true,
      sortable: true,
      render: (r) => (r.passStatus === 'ABSENT' ? 'ABSENT' : r.totalMarks),
    },
    ...(showGrades
      ? ([
          {
            key: 'grade',
            header: 'Grade / GPA',
            tabular: true,
            render: (r) =>
              r.passStatus === 'ABSENT' || !r.grade
                ? '—'
                : `${r.grade} (${r.gpa !== undefined ? r.gpa.toFixed(2) : '—'})`,
          },
        ] as TableColumn<AdminResultRow>[])
      : []),
    {
      key: 'passStatus',
      header: 'Pass Status',
      render: (r) => <StatusBadge status={r.passStatus} />,
    },
    {
      key: 'tieStatus',
      header: 'Tie Flag',
      hideOnTablet: true,
      render: (r) =>
        r.tieStatus === 'NONE' ? (
          <span className="text-xs text-cou-text-muted">—</span>
        ) : (
          <StatusBadge status={r.tieStatus} />
        ),
    },
  ];

  const meritColumns: TableColumn<AdminResultRow>[] = [
    {
      key: 'meritPosition',
      header: 'Merit Position',
      align: 'right',
      tabular: true,
      render: (r) =>
        r.meritPosition !== null ? (
          <span className="font-bold text-cou-blue-dark">{r.meritPosition}</span>
        ) : (
          'Pending Tie'
        ),
    },
    {
      key: 'rollNumber',
      header: 'Roll Number',
      tabular: true,
      render: (r) => <span className="font-semibold">{r.rollNumber}</span>,
    },
    {
      key: 'applicantName',
      header: 'Applicant Name',
      render: (r) => r.applicantName,
    },
    {
      key: 'totalMarks',
      header: 'Total Marks',
      align: 'right',
      tabular: true,
      render: (r) => r.totalMarks,
    },
    ...(showGrades
      ? ([
          {
            key: 'grade',
            header: 'Grade / GPA',
            tabular: true,
            render: (r) =>
              r.grade
                ? `${r.grade} (${r.gpa !== undefined ? r.gpa.toFixed(2) : '—'})`
                : '—',
          },
        ] as TableColumn<AdminResultRow>[])
      : []),
  ];

  if (loading) {
    return <LoadingState rows={5} label="Loading result review console..." />;
  }

  if (error) {
    return <ErrorState message={error} onRetry={() => void loadPrograms()} />;
  }

  return (
    <div className="mx-auto max-w-[1280px] space-y-6 pb-24 md:pb-0">
      <header className="aams-no-print flex flex-col gap-3 border-b border-cou-border pb-4 md:flex-row md:items-end md:justify-between">
        <div className="space-y-1.5">
          <Breadcrumb
            items={[
              { label: 'Admin', to: '/admin/dashboard' },
              { label: 'Result Review and Publish' },
            ]}
          />
          <h1 className="text-2xl font-bold tracking-tight text-cou-text-main">
            Result Review and Publish
          </h1>
          <p className="text-sm text-cou-text-muted">
            Calculate merit rankings, manually resolve remaining ties, and publish official unit results.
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

      {statusError ? (
        <ErrorState
          message={statusError}
          onRetry={() => void loadUnitResults(selectedProgramId)}
        />
      ) : statusLoading ? (
        <LoadingState rows={5} label="Loading result calculation and merit state..." />
      ) : !selectedProgram || !resStatus ? (
        <Card banner="Results">
          <EmptyState
            title="No unit selected"
            description="Select an admission unit to manage results."
          />
        </Card>
      ) : (
        <>
          <div className="aams-no-print grid grid-cols-2 gap-4 lg:grid-cols-4">
            <StatCard label="Eligible Applicants" value={resStatus.eligibleCount} />
            <StatCard label="Calculated Results" value={resStatus.calculatedCount} />
            <StatCard
              label="Pass / Fail / Absent"
              value={`${passCount} / ${failCount} / ${absentCount}`}
            />
            <StatCard label="Unresolved Ties" value={resStatus.unresolvedTieCount} />
          </div>

          <Card banner="Result Finalization Progress" className="aams-no-print">
            <div className="space-y-4">
              <Stepper steps={buildWorkflowSteps(resStatus)} />

              <div className="hidden md:flex flex-wrap items-center justify-end gap-2.5 border-t border-cou-border pt-3">
                <Button
                  type="button"
                  variant="secondary"
                  disabled={!resStatus.canCalculate || actionBusy}
                  onClick={() => setCalcDialogOpen(true)}
                >
                  <Calculator className="h-4 w-4" aria-hidden="true" />
                  <span>Calculate Results</span>
                </Button>

                {!resStatus.isPublished ? (
                  <Button
                    type="button"
                    variant="apply-green"
                    disabled={!resStatus.canPublish || actionBusy}
                    onClick={() => setPublishDialogOpen(true)}
                  >
                    <Send className="h-4 w-4" aria-hidden="true" />
                    <span>Publish Results</span>
                  </Button>
                ) : (
                  <Button
                    type="button"
                    variant="danger"
                    disabled={actionBusy}
                    onClick={() => setUnpublishDialogOpen(true)}
                  >
                    <Undo2 className="h-4 w-4" aria-hidden="true" />
                    <span>Unpublish Results</span>
                  </Button>
                )}
              </div>
            </div>
          </Card>

          {/* Blockers & Outdated Alerts */}
          <div className="aams-no-print space-y-3">
            {resStatus.isOutdated && (
              <Alert
                variant="warning"
                title="Results are outdated"
                message="Unit configuration or entered marks changed after calculation. Click Calculate Results to refresh scores and merit positions before publishing."
              />
            )}

            {resStatus.isUpdatedAfterPublish && (
              <Alert
                variant="info"
                title="Merit List Updated After Publication"
                message="One or more post-publication marks corrections were applied and audited."
              />
            )}

            {!resStatus.canCalculate && !resStatus.isPublished && (
              <Alert
                variant="warning"
                title="Calculation Blocked"
                message={resStatus.calculationBlockedReasons.join(' ')}
              />
            )}

            {!resStatus.canPublish &&
              !resStatus.isPublished &&
              resStatus.publishBlockedReasons.length > 0 && (
                <Alert
                  variant="info"
                  title="Publication Requirements Pending"
                  message={resStatus.publishBlockedReasons.join(' ')}
                />
              )}
          </div>

          <div className="aams-no-print">
            <Tabs
              activeId={tab}
              onChange={(id) =>
                setTab(id as 'results' | 'merit' | 'ties' | 'corrections')
              }
              ariaLabel="Result Review Tabs"
              items={[
                { id: 'results', label: 'Results', count: resultRows.length },
                { id: 'merit', label: 'Merit List', count: meritRows.length },
                { id: 'ties', label: 'Ties', count: resStatus.unresolvedTieCount },
                { id: 'corrections', label: 'Corrections', count: auditLogs.length },
              ]}
            />
          </div>

          {tab === 'results' && (
            <Card banner={`Unit ${selectedProgram.unitCode} Results`}>
              <div className="space-y-4">
                <div className="grid grid-cols-1 gap-3 md:grid-cols-12 md:items-end">
                  <div className="md:col-span-5">
                    <SearchInput
                      value={search}
                      onChange={setSearch}
                      placeholder="Search by roll, name, or application no..."
                    />
                  </div>
                  <div className="md:col-span-3">
                    <Select
                      label="Pass Status"
                      value={passFilter}
                      onChange={(e) =>
                        setPassFilter(
                          e.target.value as 'ALL' | 'PASS' | 'FAIL' | 'ABSENT'
                        )
                      }
                      options={[
                        { value: 'ALL', label: 'All Statuses' },
                        { value: 'PASS', label: 'Pass' },
                        { value: 'FAIL', label: 'Fail' },
                        { value: 'ABSENT', label: 'Absent' },
                      ]}
                    />
                  </div>
                  <div className="md:col-span-2">
                    <Checkbox
                      label="Ties only"
                      checked={tieOnly}
                      onChange={(e) => setTieOnly(e.target.checked)}
                    />
                  </div>
                  <div className="md:col-span-2 flex justify-end">
                    <Button
                      type="button"
                      variant="secondary"
                      disabled={filteredResults.length === 0}
                      onClick={() => void handleExportResultsCsv(false)}
                      className="w-full"
                    >
                      <Download className="h-4 w-4" aria-hidden="true" />
                      <span>Export CSV</span>
                    </Button>
                  </div>
                </div>

                <Table
                  columns={resultColumns}
                  rows={filteredResults}
                  rowKey={(r) => r.resultId}
                  pagination
                  pageSize={12}
                  emptyTitle="No calculated results yet"
                  emptyDescription="Enter marks for all eligible applicants and click Calculate Results."
                />
              </div>
            </Card>
          )}

          {tab === 'merit' && (
            <div className="aams-print-report-root">
              <Card banner={`Unit ${selectedProgram.unitCode} Official Merit List (PASS Only)`}>
                <div className="space-y-4">
                  <div className="aams-no-print flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2 text-xs text-cou-text-muted">
                      <StatusBadge
                        status={resStatus.isPublished ? 'PUBLISHED' : 'UNPUBLISHED'}
                      />
                      {resStatus.isUpdatedAfterPublish && (
                        <span className="font-semibold text-cou-blue-dark">
                          Updated after publication
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap gap-2">
                      <Button
                        type="button"
                        variant="secondary"
                        disabled={meritRows.length === 0}
                        onClick={() => void handleExportResultsCsv(true)}
                      >
                        <Download className="h-4 w-4" aria-hidden="true" />
                        <span>Export CSV</span>
                      </Button>
                      <Button
                        type="button"
                        variant="primary-blue"
                        disabled={meritRows.length === 0}
                        onClick={handlePrintMeritList}
                      >
                        <Printer className="h-4 w-4" aria-hidden="true" />
                        <span>Print Merit List</span>
                      </Button>
                    </div>
                  </div>

                  <Table
                    columns={meritColumns}
                    rows={meritRows}
                    rowKey={(r) => r.resultId}
                    pagination
                    pageSize={15}
                    emptyTitle="No merit entries yet"
                    emptyDescription="Calculate results with passing applicants to view the Merit List."
                  />
                </div>
              </Card>
            </div>
          )}

          {tab === 'ties' && (
            <Card banner="Manual Tie Resolution">
              {resStatus.tieGroups.length === 0 ? (
                <EmptyState
                  title="No ties requiring review"
                  description="No applicants tied across all configured tie-breaking criteria."
                />
              ) : (
                <div className="space-y-5">
                  {resStatus.tieGroups.map((group, gIdx) => {
                    const order =
                      tieOrders[group.groupId] ??
                      group.candidates.map((c) => c.applicationId);
                    const candidateById = new Map(
                      group.candidates.map((c) => [c.applicationId, c])
                    );

                    return (
                      <div
                        key={group.groupId}
                        className="rounded-[4px] border border-cou-border bg-cou-bg-page p-4 space-y-4"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-cou-border pb-3">
                          <div>
                            <h3 className="text-sm font-bold text-cou-text-main">
                              Tie Group #{gIdx + 1} · {group.candidates.length} Tied Applicants
                            </h3>
                            <p className="text-xs text-cou-text-muted tabular-nums">
                              Total Marks: {group.totalMarks} · HSC GPA: {group.hscGpa.toFixed(2)} · SSC GPA: {group.sscGpa.toFixed(2)}
                            </p>
                          </div>
                          <StatusBadge
                            status={
                              group.resolved
                                ? 'RESOLVED_BY_ADMIN'
                                : 'MANUAL_REVIEW_REQUIRED'
                            }
                          />
                        </div>

                        <ol className="space-y-2">
                          {order.map((appId, idx) => {
                            const cand = candidateById.get(appId);
                            if (!cand) return null;
                            return (
                              <li
                                key={appId}
                                className="flex flex-wrap items-center justify-between gap-3 rounded-[4px] border border-cou-border bg-white p-3"
                              >
                                <div className="min-w-0">
                                  <p className="text-sm font-bold text-cou-text-main tabular-nums">
                                    Order #{idx + 1}: {cand.rollNumber} — {cand.applicantName}
                                  </p>
                                  <p className="text-xs text-cou-text-muted tabular-nums">
                                    App {cand.applicationNo} · Marks {cand.totalMarks} · HSC {cand.hscGpa.toFixed(2)} · SSC {cand.sscGpa.toFixed(2)}
                                  </p>
                                </div>

                                <div className="flex items-center gap-2">
                                  <select
                                    aria-label={`Rank order for ${cand.rollNumber}`}
                                    disabled={resStatus.isPublished}
                                    value={String(idx + 1)}
                                    onChange={(e) =>
                                      setTieCandidateRank(
                                        group.groupId,
                                        appId,
                                        Number(e.target.value)
                                      )
                                    }
                                    className="min-h-[40px] rounded-[4px] border border-cou-border bg-white px-2.5 text-sm tabular-nums disabled:bg-cou-bg-page"
                                  >
                                    {order.map((_, posIdx) => (
                                      <option key={posIdx + 1} value={String(posIdx + 1)}>
                                        Rank #{posIdx + 1}
                                      </option>
                                    ))}
                                  </select>
                                  <Button
                                    type="button"
                                    variant="secondary"
                                    className="md:!min-h-[34px] !px-2.5 !py-1 text-xs"
                                    disabled={resStatus.isPublished || idx === 0}
                                    aria-label={`Move ${cand.rollNumber} up`}
                                    onClick={() =>
                                      moveTieCandidate(group.groupId, idx, -1)
                                    }
                                  >
                                    <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
                                  </Button>
                                  <Button
                                    type="button"
                                    variant="secondary"
                                    className="md:!min-h-[34px] !px-2.5 !py-1 text-xs"
                                    disabled={
                                      resStatus.isPublished || idx === order.length - 1
                                    }
                                    aria-label={`Move ${cand.rollNumber} down`}
                                    onClick={() =>
                                      moveTieCandidate(group.groupId, idx, 1)
                                    }
                                  >
                                    <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
                                  </Button>
                                </div>
                              </li>
                            );
                          })}
                        </ol>

                        <TextArea
                          label="Resolution Reason"
                          required
                          disabled={resStatus.isPublished}
                          placeholder="State the academic committee tie-breaking rationale (min 10 characters)..."
                          value={tieReasons[group.groupId] ?? ''}
                          onChange={(e) =>
                            setTieReasons((prev) => ({
                              ...prev,
                              [group.groupId]: e.target.value,
                            }))
                          }
                        />

                        <div className="flex justify-end">
                          <Button
                            type="button"
                            variant="primary-blue"
                            disabled={
                              resStatus.isPublished ||
                              resolvingGroupId === group.groupId
                            }
                            loading={resolvingGroupId === group.groupId}
                            onClick={() => void handleSaveTieResolution(group)}
                            className="w-full sm:w-auto"
                          >
                            Save Tie Order &amp; Recalculate
                          </Button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </Card>
          )}

          {tab === 'corrections' && (
            <div className="space-y-5">
              <Card banner="Post-Publication Marks Correction">
                {!resStatus.isPublished ? (
                  <EmptyState
                    title="Results are not published yet"
                    description="Before publishing, edit marks directly from Marks Entry. Correct Marks becomes available here once results are published."
                  />
                ) : (
                  <div className="space-y-4">
                    <Alert
                      variant="info"
                      title="Audited Post-Publication Correction"
                      message="Correcting an applicant's marks recalculates all merit positions atomically, logs before/after snapshots, marks the Merit List updated, and notifies every applicant whose result changed."
                    >
                      <div className="pt-2">
                        <Button
                          type="button"
                          variant="primary-blue"
                          className="md:!min-h-[34px] !px-2.5 !py-1 text-xs"
                          onClick={() => openCorrectionModalForRow()}
                        >
                          <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Correct Marks by Roll</span>
                        </Button>
                      </div>
                    </Alert>

                    <div className="space-y-2">
                      {resultRows.slice(0, 15).map((r) => (
                        <div
                          key={r.resultId}
                          className="flex flex-wrap items-center justify-between gap-2 rounded-[4px] border border-cou-border bg-white px-3.5 py-2.5"
                        >
                          <div>
                            <p className="text-sm font-bold text-cou-text-main tabular-nums">
                              {r.rollNumber} — {r.applicantName}
                            </p>
                            <p className="text-xs text-cou-text-muted tabular-nums">
                              Total: {r.passStatus === 'ABSENT' ? 'ABSENT' : r.totalMarks} ·{' '}
                              {r.passStatus}
                              {r.meritPosition !== null
                                ? ` · Merit #${r.meritPosition}`
                                : ''}
                            </p>
                          </div>
                          <Button
                            type="button"
                            variant="secondary"
                            className="md:!min-h-[34px] !px-2.5 !py-1 text-xs"
                            onClick={() => openCorrectionModalForRow(r)}
                          >
                            <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Correct Marks</span>
                          </Button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </Card>

              <Card banner="Result Audit Trail">
                {auditLogs.length === 0 ? (
                  <EmptyState
                    title="No audit events recorded"
                    description="Calculation, tie resolution, publish/unpublish, and marks corrections are logged here."
                  />
                ) : (
                  <ul className="divide-y divide-cou-border">
                    {auditLogs.map((log) => (
                      <li key={log.id} className="py-3 first:pt-0 last:pb-0 space-y-1">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-xs font-bold uppercase tracking-wide text-cou-blue-dark">
                            {log.action.replace(/_/g, ' ')}
                          </span>
                          <time className="text-xs text-cou-text-muted tabular-nums">
                            {new Date(log.createdAt).toLocaleString()}
                          </time>
                        </div>
                        <p className="text-sm text-cou-text-main">{log.reason}</p>
                        <p className="text-[11px] text-cou-text-muted break-all tabular-nums">
                          Target: {log.entityId}
                        </p>
                      </li>
                    ))}
                  </ul>
                )}
              </Card>
            </div>
          )}

          {/* Sticky Mobile Bottom Bar (<768px) */}
          <div className="aams-no-print fixed inset-x-0 bottom-0 z-30 flex items-center gap-2.5 border-t border-cou-border bg-white px-4 py-3 shadow-lg md:hidden">
            <Button
              type="button"
              variant="secondary"
              disabled={!resStatus.canCalculate || actionBusy}
              onClick={() => setCalcDialogOpen(true)}
              className="min-h-[44px] flex-1"
            >
              <Calculator className="h-4 w-4" aria-hidden="true" />
              <span>Calculate</span>
            </Button>

            {!resStatus.isPublished ? (
              <Button
                type="button"
                variant="apply-green"
                disabled={!resStatus.canPublish || actionBusy}
                onClick={() => setPublishDialogOpen(true)}
                className="min-h-[44px] flex-1"
              >
                <Send className="h-4 w-4" aria-hidden="true" />
                <span>Publish</span>
              </Button>
            ) : (
              <Button
                type="button"
                variant="danger"
                disabled={actionBusy}
                onClick={() => setUnpublishDialogOpen(true)}
                className="min-h-[44px] flex-1"
              >
                <Undo2 className="h-4 w-4" aria-hidden="true" />
                <span>Unpublish</span>
              </Button>
            )}
          </div>
        </>
      )}

      <ConfirmDialog
        open={calcDialogOpen}
        onClose={() => setCalcDialogOpen(false)}
        onConfirm={() => void handleCalculate()}
        title="Calculate Results"
        message={`Compute total marks, pass/fail status, grades (if enabled), and merit rankings for Unit ${
          selectedProgram?.unitCode ?? ''
        }? Results remain unpublished until you explicitly publish them.`}
        confirmLabel="Calculate Now"
        loading={actionBusy}
      />

      <ConfirmDialog
        open={publishDialogOpen}
        onClose={() => setPublishDialogOpen(false)}
        onConfirm={() => void handlePublish()}
        title="Publish Official Results"
        message={`Publish results for ${
          resStatus?.calculatedCount ?? 0
        } applicant(s) in Unit ${selectedProgram?.unitCode ?? ''}? Applicants will immediately see their results and receive notifications.`}
        confirmLabel="Publish Results"
        loading={actionBusy}
      />

      <ConfirmDialog
        open={unpublishDialogOpen}
        onClose={() => setUnpublishDialogOpen(false)}
        onConfirm={(reason) => handleUnpublish(reason)}
        title="Unpublish Results"
        message="This will hide published results from all applicants in this unit and revert their application status back to Seat Assigned."
        confirmLabel="Unpublish Results"
        variant="danger"
        requireReason
        minReasonLength={MIN_RESULT_UNPUBLISH_REASON_LENGTH}
        reasonLabel="Reason for unpublishing"
        reasonPlaceholder="Explain why published results are being withdrawn (min 10 characters)..."
        loading={actionBusy}
      />

      <Modal
        open={correctModalOpen}
        onClose={() => setCorrectModalOpen(false)}
        title="Correct Published Marks"
        size="md"
        footer={
          <>
            <Button
              type="button"
              variant="secondary"
              disabled={correcting}
              onClick={() => setCorrectModalOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="primary-blue"
              loading={correcting}
              onClick={() => void handleCommitCorrection()}
            >
              Save Correction &amp; Recalculate
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <TextInput
            label="Applicant Roll Number"
            required
            placeholder="e.g. A00001"
            value={correctRoll}
            onChange={(e) => setCorrectRoll(e.target.value)}
          />

          {normalizedConfig && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {normalizedConfig.marksDistribution.sections.map((sec) => (
                <TextInput
                  key={sec.id}
                  label={`${sec.name} (max ${sec.maxMarks})`}
                  type="number"
                  min={0}
                  max={sec.maxMarks}
                  step="any"
                  tabular
                  required
                  value={correctScores[sec.name] ?? ''}
                  onChange={(e) =>
                    setCorrectScores((prev) => ({
                      ...prev,
                      [sec.name]: e.target.value,
                    }))
                  }
                />
              ))}
            </div>
          )}

          {normalizedConfig && (
            <InfoRow
              label="New Total Preview"
              value={`${Object.values(correctScores).reduce(
                (s, v) => s + (Number.isFinite(Number(v)) ? Number(v) : 0),
                0
              )} / ${normalizedConfig.marksDistribution.totalMaxMarks}`}
            />
          )}

          <TextArea
            label="Correction Reason"
            required
            hint={`Minimum ${MIN_MARKS_CORRECTION_REASON_LENGTH} characters required for audit log.`}
            placeholder="Describe the re-check or answer script correction reference..."
            value={correctReason}
            onChange={(e) => setCorrectReason(e.target.value)}
          />
        </div>
      </Modal>
    </div>
  );
}
