import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Plus, RotateCcw, Save, Trash2 } from 'lucide-react';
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
  Select,
  TextInput,
  useToast,
} from '../../components';
import {
  BASE_TIE_BREAKER_OPTIONS,
  MIN_RESULT_CONFIG_REASON_LENGTH,
  formatTieBreakerLabel,
  makeSectionTieBreaker,
  normalizeResultConfig,
  normalizeTieBreakerKey,
} from '../../data/resultRules';
import type {
  GradeScaleEntry,
  MarksDistributionSection,
  Program,
  ResultConfig,
  TieBreakerKey,
  User,
} from '../../data/types';
import { authService } from '../../services/authService';
import { cycleService } from '../../services/cycleService';
import { programService } from '../../services/programService';
import {
  resultConfigService,
  type ProgramResultConfigState,
} from '../../services/resultConfigService';
import { resultService } from '../../services/resultService';

export function AdminResultSettingsPage() {
  const mountedRef = useRef(true);
  const toast = useToast();

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [programs, setPrograms] = useState<Program[]>([]);
  const [selectedProgramId, setSelectedProgramId] = useState<string>('');

  const [configLoading, setConfigLoading] = useState(false);
  const [configError, setConfigError] = useState<string | null>(null);
  const [configState, setConfigState] = useState<ProgramResultConfigState | null>(null);
  const [draftConfig, setDraftConfig] = useState<ResultConfig | null>(null);
  const [isOutdated, setIsOutdated] = useState(false);

  const [newTieCriterion, setNewTieCriterion] = useState<string>('TOTAL_MARKS');
  const [saving, setSaving] = useState(false);
  const [saveReasonModalOpen, setSaveReasonModalOpen] = useState(false);
  const [resetDialogOpen, setResetDialogOpen] = useState(false);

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
        setError(err instanceof Error ? err.message : 'Unable to load result settings.');
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    void loadPrograms();
  }, [loadPrograms]);

  const loadSelectedConfig = useCallback(async (programId: string) => {
    if (!programId) return;
    setConfigLoading(true);
    setConfigError(null);
    try {
      const [state, resStatus] = await Promise.all([
        resultConfigService.getConfig(programId),
        resultService.getResultStatus(programId),
      ]);
      if (!mountedRef.current) return;
      setConfigState(state);
      setDraftConfig(normalizeResultConfig(state.config));
      setIsOutdated(resStatus.isOutdated);
      setConfigLoading(false);
    } catch (err) {
      if (mountedRef.current) {
        setConfigError(
          err instanceof Error ? err.message : 'Failed to load unit configuration.'
        );
        setConfigLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    if (selectedProgramId) {
      void loadSelectedConfig(selectedProgramId);
    }
  }, [selectedProgramId, loadSelectedConfig]);

  const validation = useMemo(() => {
    if (!draftConfig) return null;
    return resultConfigService.validateConfig(draftConfig);
  }, [draftConfig]);

  const availableTieOptions = useMemo(() => {
    if (!draftConfig) return [];
    const existingSet = new Set(
      draftConfig.tieBreakers.map((k) => String(normalizeTieBreakerKey(k)).toLowerCase())
    );
    const options: Array<{ value: string; label: string }> = [];

    for (const base of BASE_TIE_BREAKER_OPTIONS) {
      if (!existingSet.has(base.key.toLowerCase())) {
        options.push({ value: base.key, label: base.label });
      }
    }

    for (const sec of draftConfig.marksDistribution.sections) {
      const name = sec.name.trim();
      if (!name) continue;
      const key = makeSectionTieBreaker(name);
      if (!existingSet.has(key.toLowerCase())) {
        options.push({ value: key, label: `Section Marks (${name})` });
      }
    }

    return options;
  }, [draftConfig]);

  useEffect(() => {
    if (
      availableTieOptions.length > 0 &&
      !availableTieOptions.some((o) => o.value === newTieCriterion)
    ) {
      setNewTieCriterion(availableTieOptions[0].value);
    }
  }, [availableTieOptions, newTieCriterion]);

  const isLocked = Boolean(configState && !configState.canEdit);

  const updateSections = (updater: (secs: MarksDistributionSection[]) => MarksDistributionSection[]) => {
    setDraftConfig((prev) => {
      if (!prev) return prev;
      const nextSections = updater(prev.marksDistribution.sections);
      const total = nextSections.reduce(
        (sum, s) => sum + (Number.isFinite(s.maxMarks) ? s.maxMarks : 0),
        0
      );
      return {
        ...prev,
        marksDistribution: {
          sections: nextSections,
          totalMaxMarks: total,
        },
      };
    });
  };

  const updateGradingScale = (updater: (rows: GradeScaleEntry[]) => GradeScaleEntry[]) => {
    setDraftConfig((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        gradingScale: updater(prev.gradingScale),
      };
    });
  };

  const updateTieBreakers = (updater: (list: TieBreakerKey[]) => TieBreakerKey[]) => {
    setDraftConfig((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        tieBreakers: updater(prev.tieBreakers),
      };
    });
  };

  const commitSave = async (reason?: string) => {
    if (!currentUser || !draftConfig || !selectedProgramId) return;
    setSaving(true);
    try {
      await resultConfigService.saveConfig(
        selectedProgramId,
        draftConfig,
        currentUser.id,
        reason
      );
      toast.success('Result configuration saved.');
      setSaveReasonModalOpen(false);
      await loadSelectedConfig(selectedProgramId);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to save configuration.');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveClick = () => {
    if (!validation || !validation.valid) {
      toast.error('Please resolve all inline validation errors before saving.');
      return;
    }
    if (configState?.requiresReason) {
      setSaveReasonModalOpen(true);
      return;
    }
    void commitSave();
  };

  const handleConfirmReset = async (reason?: string) => {
    if (!currentUser || !selectedProgramId) return;
    setSaving(true);
    try {
      await resultConfigService.resetToDefaults(selectedProgramId, currentUser.id, reason);
      toast.success('Result configuration reset to unit defaults.');
      setResetDialogOpen(false);
      await loadSelectedConfig(selectedProgramId);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to reset configuration.');
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return <LoadingState rows={5} label="Loading result settings..." />;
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
              { label: 'Result Settings' },
            ]}
          />
          <h1 className="text-2xl font-bold tracking-tight text-cou-text-main">
            Result Settings
          </h1>
          <p className="text-sm text-cou-text-muted">
            Configure section marks distribution, pass mark, optional grading scale, and tie-breaking order per unit.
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

      {programs.length === 0 ? (
        <Card banner="Result Settings">
          <EmptyState
            title="No admission units configured"
            description="Create an admission unit under Cycles and Programs before configuring result rules."
          />
        </Card>
      ) : configLoading ? (
        <LoadingState rows={5} label="Loading unit configuration..." />
      ) : configError ? (
        <ErrorState
          message={configError}
          onRetry={() => void loadSelectedConfig(selectedProgramId)}
        />
      ) : !draftConfig || !validation ? null : (
        <>
          {isLocked && (
            <Alert
              variant="error"
              title="Configuration Locked (Results Published)"
              message="Results for this unit are currently published. Unpublish results on Result Review and Publish before modifying marks distribution, pass mark, grading scale, or tie-breakers."
            />
          )}

          {!isLocked && configState?.hasMarks && (
            <Alert
              variant="warning"
              title="Marks Already Entered"
              message="Saving configuration changes requires a documented reason (at least 10 characters) for the audit log, and results must be recalculated afterwards."
            />
          )}

          {isOutdated && (
            <Alert
              variant="warning"
              title="Results are outdated"
              message="Calculated results no longer match the current unit configuration or marks. Recalculate results on Result Review and Publish."
            />
          )}

          {validation.warnings.map((warn, idx) => (
            <Alert key={idx} variant="warning" title="Grading Scale Coverage" message={warn} />
          ))}

          {/* Summary Bar */}
          <Card title="Current Configuration Summary">
            <dl className="grid grid-cols-1 gap-x-8 sm:grid-cols-2 lg:grid-cols-4">
              <InfoRow
                label="Sections"
                value={draftConfig.marksDistribution.sections.length}
              />
              <InfoRow label="Computed Total Marks" value={validation.computedTotal} />
              <InfoRow label="Pass Mark" value={draftConfig.passMark} />
              <InfoRow
                label="Grading Mode"
                value={
                  draftConfig.enableGpaScale && draftConfig.gradingScale.length > 0
                    ? `${draftConfig.gradingScale.length} Grade Bands`
                    : 'Marks Only'
                }
                tabular={false}
              />
            </dl>
          </Card>

          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            {/* 1. Marks Distribution */}
            <Card banner="Marks Distribution">
              <div className="space-y-4">
                {validation.errors.sections && (
                  <Alert variant="error" message={validation.errors.sections} />
                )}

                <div className="space-y-3">
                  {draftConfig.marksDistribution.sections.map((sec, idx) => (
                    <div
                      key={sec.id}
                      className="rounded-[4px] border border-cou-border bg-cou-bg-page p-3 space-y-2"
                    >
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-12 sm:items-end">
                        <div className="sm:col-span-7">
                          <TextInput
                            label={`Section ${idx + 1} Name`}
                            required
                            disabled={isLocked}
                            value={sec.name}
                            onChange={(e) => {
                              const val = e.target.value;
                              updateSections((secs) =>
                                secs.map((item, i) =>
                                  i === idx ? { ...item, name: val } : item
                                )
                              );
                            }}
                          />
                        </div>
                        <div className="sm:col-span-3">
                          <TextInput
                            label="Max Marks"
                            type="number"
                            min={1}
                            step={1}
                            tabular
                            required
                            disabled={isLocked}
                            value={Number.isFinite(sec.maxMarks) ? String(sec.maxMarks) : ''}
                            onChange={(e) => {
                              const parsed =
                                e.target.value === '' ? 0 : Number(e.target.value);
                              updateSections((secs) =>
                                secs.map((item, i) =>
                                  i === idx ? { ...item, maxMarks: parsed } : item
                                )
                              );
                            }}
                          />
                        </div>
                        <div className="sm:col-span-2 flex justify-end">
                          <Button
                            type="button"
                            variant="danger"
                            disabled={
                              isLocked ||
                              draftConfig.marksDistribution.sections.length <= 1
                            }
                            aria-label={`Remove section ${sec.name || idx + 1}`}
                            onClick={() =>
                              updateSections((secs) =>
                                secs.filter((_, i) => i !== idx)
                              )
                            }
                            className="w-full sm:w-auto md:!min-h-[34px] !px-2.5 !py-1 text-xs"
                          >
                            <Trash2 className="h-4 w-4" aria-hidden="true" />
                          </Button>
                        </div>
                      </div>
                      {validation.sectionErrors[idx] && (
                        <p className="text-xs text-cou-red">
                          {validation.sectionErrors[idx]}
                        </p>
                      )}
                    </div>
                  ))}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-cou-border pt-3">
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={isLocked}
                    onClick={() =>
                      updateSections((secs) => [
                        ...secs,
                        {
                          id: `sec_${Date.now()}_${secs.length + 1}`,
                          name: `Section ${secs.length + 1}`,
                          maxMarks: 20,
                        },
                      ])
                    }
                    className="w-full sm:w-auto"
                  >
                    <Plus className="h-4 w-4" aria-hidden="true" />
                    <span>Add Section</span>
                  </Button>

                  <p className="text-sm font-bold text-cou-text-main tabular-nums">
                    Total Max Marks: {validation.computedTotal}
                  </p>
                </div>
              </div>
            </Card>

            {/* 2. Pass Mark */}
            <Card banner="Pass Mark">
              <div className="space-y-4">
                <TextInput
                  label="Minimum Total Marks to Pass"
                  type="number"
                  min={0}
                  max={validation.computedTotal}
                  step="any"
                  tabular
                  required
                  disabled={isLocked}
                  hint={`Must be between 0 and ${validation.computedTotal} (computed total max marks). Applicants scoring strictly below this mark fail; absent applicants are marked Absent.`}
                  error={validation.errors.passMark}
                  value={
                    Number.isFinite(draftConfig.passMark)
                      ? String(draftConfig.passMark)
                      : ''
                  }
                  onChange={(e) => {
                    const num = e.target.value === '' ? 0 : Number(e.target.value);
                    setDraftConfig((prev) => (prev ? { ...prev, passMark: num } : prev));
                  }}
                />
              </div>
            </Card>

            {/* 3. Grading Scale */}
            <Card banner="Grading Scale">
              <div className="space-y-4">
                <Checkbox
                  label="Use grades and GPA scale (uncheck for marks-only results)"
                  disabled={isLocked}
                  checked={draftConfig.enableGpaScale}
                  onChange={(e) =>
                    setDraftConfig((prev) =>
                      prev ? { ...prev, enableGpaScale: e.target.checked } : prev
                    )
                  }
                />

                {validation.errors.gradingScale && (
                  <Alert variant="error" message={validation.errors.gradingScale} />
                )}

                {!draftConfig.enableGpaScale ? (
                  <Alert
                    variant="info"
                    title="Marks-Only Mode"
                    message="Grade and GPA fields will be omitted from merit lists and applicant result cards."
                  />
                ) : draftConfig.gradingScale.length === 0 ? (
                  <EmptyState
                    title="No grade bands defined"
                    description="Add grade bands below or uncheck Use grades for marks-only output."
                  />
                ) : (
                  <div className="space-y-2.5">
                    {draftConfig.gradingScale.map((row, idx) => (
                      <div
                        key={idx}
                        className="rounded-[4px] border border-cou-border bg-cou-bg-page p-3 space-y-2"
                      >
                        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-12 sm:items-end">
                          <div className="sm:col-span-3">
                            <TextInput
                              label="Min Marks"
                              type="number"
                              min={0}
                              max={validation.computedTotal}
                              tabular
                              disabled={isLocked}
                              value={String(row.minMarks)}
                              onChange={(e) => {
                                const val =
                                  e.target.value === '' ? 0 : Number(e.target.value);
                                updateGradingScale((rows) =>
                                  rows.map((r, i) =>
                                    i === idx ? { ...r, minMarks: val } : r
                                  )
                                );
                              }}
                            />
                          </div>
                          <div className="sm:col-span-3">
                            <TextInput
                              label="Max Marks"
                              type="number"
                              min={0}
                              max={validation.computedTotal}
                              tabular
                              disabled={isLocked}
                              value={String(row.maxMarks)}
                              onChange={(e) => {
                                const val =
                                  e.target.value === '' ? 0 : Number(e.target.value);
                                updateGradingScale((rows) =>
                                  rows.map((r, i) =>
                                    i === idx ? { ...r, maxMarks: val } : r
                                  )
                                );
                              }}
                            />
                          </div>
                          <div className="sm:col-span-2">
                            <TextInput
                              label="Grade"
                              disabled={isLocked}
                              value={row.grade}
                              onChange={(e) => {
                                const val = e.target.value;
                                updateGradingScale((rows) =>
                                  rows.map((r, i) =>
                                    i === idx ? { ...r, grade: val } : r
                                  )
                                );
                              }}
                            />
                          </div>
                          <div className="sm:col-span-2">
                            <TextInput
                              label="GPA"
                              type="number"
                              min={0}
                              max={5}
                              step="0.01"
                              tabular
                              disabled={isLocked}
                              value={String(row.gpa)}
                              onChange={(e) => {
                                const val =
                                  e.target.value === '' ? 0 : Number(e.target.value);
                                updateGradingScale((rows) =>
                                  rows.map((r, i) => (i === idx ? { ...r, gpa: val } : r))
                                );
                              }}
                            />
                          </div>
                          <div className="col-span-2 sm:col-span-2 flex justify-end">
                            <Button
                              type="button"
                              variant="danger"
                              disabled={isLocked}
                              aria-label={`Remove grade row ${row.grade || idx + 1}`}
                              onClick={() =>
                                updateGradingScale((rows) =>
                                  rows.filter((_, i) => i !== idx)
                                )
                              }
                              className="w-full sm:w-auto md:!min-h-[34px] !px-2.5 !py-1 text-xs"
                            >
                              <Trash2 className="h-4 w-4" aria-hidden="true" />
                            </Button>
                          </div>
                        </div>
                        {validation.gradeErrors[idx] && (
                          <p className="text-xs text-cou-red">
                            {validation.gradeErrors[idx]}
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                {draftConfig.enableGpaScale && (
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={isLocked}
                    onClick={() =>
                      updateGradingScale((rows) => [
                        ...rows,
                        {
                          minMarks: 0,
                          maxMarks: Math.min(39, validation.computedTotal),
                          grade: 'B',
                          gpa: 3.0,
                        },
                      ])
                    }
                    className="w-full sm:w-auto"
                  >
                    <Plus className="h-4 w-4" aria-hidden="true" />
                    <span>Add Grade Band</span>
                  </Button>
                )}
              </div>
            </Card>

            {/* 4. Tie-Breaking Order */}
            <Card banner="Tie-Breaking Order">
              <div className="space-y-4">
                <p className="text-xs text-cou-text-muted">
                  PASS applicants are ranked sequentially using these criteria. Roll number is never used; remaining ties are flagged for Admin manual review.
                </p>

                {validation.errors.tieBreakers && (
                  <Alert variant="error" message={validation.errors.tieBreakers} />
                )}

                <ol className="space-y-2">
                  {draftConfig.tieBreakers.map((tb, idx) => (
                    <li
                      key={`${tb}_${idx}`}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-[4px] border border-cou-border bg-cou-bg-page px-3 py-2"
                    >
                      <span className="text-sm font-semibold text-cou-text-main">
                        <span className="mr-2 text-xs text-cou-text-muted tabular-nums">
                          #{idx + 1}
                        </span>
                        {formatTieBreakerLabel(tb)}
                      </span>

                      <div className="flex items-center gap-1.5">
                        <Button
                          type="button"
                          variant="secondary"
                          className="md:!min-h-[34px] !px-2.5 !py-1 text-xs"
                          disabled={isLocked || idx === 0}
                          aria-label={`Move ${formatTieBreakerLabel(tb)} up`}
                          onClick={() =>
                            updateTieBreakers((list) => {
                              const copy = [...list];
                              [copy[idx - 1], copy[idx]] = [copy[idx], copy[idx - 1]];
                              return copy;
                            })
                          }
                        >
                          <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
                        </Button>
                        <Button
                          type="button"
                          variant="secondary"
                          className="md:!min-h-[34px] !px-2.5 !py-1 text-xs"
                          disabled={
                            isLocked || idx === draftConfig.tieBreakers.length - 1
                          }
                          aria-label={`Move ${formatTieBreakerLabel(tb)} down`}
                          onClick={() =>
                            updateTieBreakers((list) => {
                              const copy = [...list];
                              [copy[idx + 1], copy[idx]] = [copy[idx], copy[idx + 1]];
                              return copy;
                            })
                          }
                        >
                          <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
                        </Button>
                        <Button
                          type="button"
                          variant="danger"
                          className="md:!min-h-[34px] !px-2.5 !py-1 text-xs"
                          disabled={isLocked || draftConfig.tieBreakers.length <= 1}
                          aria-label={`Remove ${formatTieBreakerLabel(tb)}`}
                          onClick={() =>
                            updateTieBreakers((list) =>
                              list.filter((_, i) => i !== idx)
                            )
                          }
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        </Button>
                      </div>
                    </li>
                  ))}
                </ol>

                {availableTieOptions.length > 0 && (
                  <div className="flex flex-col gap-2.5 border-t border-cou-border pt-3 sm:flex-row sm:items-end">
                    <div className="flex-1">
                      <Select
                        label="Add Criterion"
                        disabled={isLocked}
                        value={newTieCriterion}
                        onChange={(e) => setNewTieCriterion(e.target.value)}
                        options={availableTieOptions}
                      />
                    </div>
                    <Button
                      type="button"
                      variant="secondary"
                      disabled={isLocked || !newTieCriterion}
                      onClick={() =>
                        updateTieBreakers((list) => [
                          ...list,
                          newTieCriterion as TieBreakerKey,
                        ])
                      }
                      className="w-full sm:w-auto"
                    >
                      <Plus className="h-4 w-4" aria-hidden="true" />
                      <span>Add</span>
                    </Button>
                  </div>
                )}
              </div>
            </Card>
          </div>

          <div className="flex flex-col-reverse gap-3 border-t border-cou-border pt-4 sm:flex-row sm:items-center sm:justify-between">
            <Button
              type="button"
              variant="secondary"
              disabled={isLocked || saving}
              onClick={() => setResetDialogOpen(true)}
              className="w-full sm:w-auto"
            >
              <RotateCcw className="h-4 w-4" aria-hidden="true" />
              <span>Reset to defaults</span>
            </Button>

            <Button
              type="button"
              variant="primary-blue"
              disabled={isLocked || saving}
              loading={saving}
              onClick={handleSaveClick}
              className="w-full sm:w-auto"
            >
              <Save className="h-4 w-4" aria-hidden="true" />
              <span>Save Configuration</span>
            </Button>
          </div>
        </>
      )}

      <ConfirmDialog
        open={saveReasonModalOpen}
        onClose={() => setSaveReasonModalOpen(false)}
        onConfirm={(reason) => commitSave(reason)}
        title="Confirm Configuration Update"
        message="Marks already exist for this unit. Saving configuration changes will mark any calculated results as outdated until recalculated."
        confirmLabel="Save & Log Audit"
        requireReason
        minReasonLength={MIN_RESULT_CONFIG_REASON_LENGTH}
        reasonLabel="Reason for changing result settings"
        reasonPlaceholder="Explain why result rules are being modified (min 10 characters)..."
        loading={saving}
      />

      <ConfirmDialog
        open={resetDialogOpen}
        onClose={() => setResetDialogOpen(false)}
        onConfirm={(reason) => handleConfirmReset(reason)}
        title="Reset Result Settings to Defaults"
        message="Restore default section marks distribution, pass mark, grading scale, and tie-breakers for this unit?"
        confirmLabel="Reset to Defaults"
        variant="danger"
        requireReason={Boolean(configState?.requiresReason)}
        minReasonLength={MIN_RESULT_CONFIG_REASON_LENGTH}
        reasonLabel="Reason for reset"
        reasonPlaceholder="Enter reason (min 10 characters)..."
        loading={saving}
      />
    </div>
  );
}
