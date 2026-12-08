import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, CheckCircle2, ShieldCheck } from 'lucide-react';
import type { AcademicGroup, AdmissionCycle } from '../../data/types';
import { isApiMode } from '../../config/dataSource';
import { ApiError } from '../../lib/apiClient';
import {
  Alert,
  Breadcrumb,
  Button,
  Card,
  EmptyState,
  ErrorState,
  LoadingState,
  Select,
  StatusBadge,
  TextInput,
} from '../../components';
import {
  academicDatasetClientService,
  type BackendEligibilityEvaluationResult,
} from '../../services/academicDatasetClientService';
import { boardRecordService } from '../../services/boardRecordService';
import { cycleService } from '../../services/cycleService';
import { formatAcademicGroup } from '../../services/eligibilityEngine';
import {
  ACADEMIC_GROUPS,
  ACADEMIC_VERIFICATION_BOARDS,
  EDUCATION_BOARDS,
  validateAcademicGroup,
  validateBoard,
  validateGpa,
  validateRollNumber,
} from '../../services/validators';

interface PublicVerifyFormState {
  sscBoard: string;
  sscRoll: string;
  sscGpa: string;
  hscBoard: string;
  hscRoll: string;
  hscGpa: string;
  hscGroup: string;
}

const EMPTY_FORM: PublicVerifyFormState = {
  sscBoard: '',
  sscRoll: '',
  sscGpa: '',
  hscBoard: '',
  hscRoll: '',
  hscGpa: '',
  hscGroup: '',
};

export function PublicEligibilityPage() {
  const apiEnabled = isApiMode();

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [cycle, setCycle] = useState<AdmissionCycle | null>(null);
  const [uploadedCount, setUploadedCount] = useState(0);

  const [form, setForm] = useState<PublicVerifyFormState>(EMPTY_FORM);
  const [fieldErrors, setFieldErrors] = useState<
    Partial<Record<keyof PublicVerifyFormState, string>>
  >({});
  const [checking, setChecking] = useState(false);
  const [checkError, setCheckError] = useState<string | null>(null);
  const [evaluationResult, setEvaluationResult] =
    useState<BackendEligibilityEvaluationResult | null>(null);

  const loadInitial = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [activeCycle, count] = await Promise.all([
        cycleService.getActiveCycle(),
        boardRecordService.getBoardRecordsCount(),
      ]);
      setCycle(activeCycle);
      setUploadedCount(count);
    } catch (err) {
      setLoadError(
        err instanceof Error ? err.message : 'Unable to load eligibility check page.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadInitial();
  }, [loadInitial]);

  const updateField = (key: keyof PublicVerifyFormState, value: string) => {
    setForm((prev) => ({ ...prev, [key]: value }));
    if (fieldErrors[key]) {
      setFieldErrors((prev) => ({ ...prev, [key]: undefined }));
    }
  };

  const validateVerifyForm = (): Partial<Record<keyof PublicVerifyFormState, string>> => {
    const errors: Partial<Record<keyof PublicVerifyFormState, string>> = {};

    const sscBoardErr = validateBoard(form.sscBoard, 'SSC board');
    if (sscBoardErr) errors.sscBoard = sscBoardErr;

    const sscRollErr = validateRollNumber(form.sscRoll, 'SSC roll');
    if (sscRollErr) errors.sscRoll = sscRollErr;

    const sscGpaErr = validateGpa(form.sscGpa, 'SSC GPA');
    if (sscGpaErr) errors.sscGpa = sscGpaErr;

    const hscBoardErr = validateBoard(form.hscBoard, 'HSC board');
    if (hscBoardErr) errors.hscBoard = hscBoardErr;

    const hscRollErr = validateRollNumber(form.hscRoll, 'HSC roll');
    if (hscRollErr) errors.hscRoll = hscRollErr;

    const hscGpaErr = validateGpa(form.hscGpa, 'HSC GPA');
    if (hscGpaErr) errors.hscGpa = hscGpaErr;

    if (form.hscGroup.trim()) {
      const grpErr = validateAcademicGroup(form.hscGroup, 'HSC group');
      if (grpErr) errors.hscGroup = grpErr;
    }

    return errors;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setCheckError(null);
    setEvaluationResult(null);

    const errors = validateVerifyForm();
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) return;

    setChecking(true);
    try {
      if (apiEnabled) {
        const res = await academicDatasetClientService.verifyAndEvaluatePublic({
          sscBoard: form.sscBoard.trim(),
          sscRoll: form.sscRoll.trim(),
          sscGpa: Number(form.sscGpa),
          hscBoard: form.hscBoard.trim(),
          hscRoll: form.hscRoll.trim(),
          hscGpa: Number(form.hscGpa),
          ...(form.hscGroup.trim() ? { hscGroup: form.hscGroup.trim() as AcademicGroup } : {}),
          ...(cycle?.id ? { cycleId: cycle.id } : {}),
        });
        setEvaluationResult(res);
      } else {
        const legacy = await boardRecordService.checkPublicEligibility({
          sscBoard: form.sscBoard,
          sscRoll: form.sscRoll,
          hscBoard: form.hscBoard,
          hscRoll: form.hscRoll,
        });
        if (!legacy.found || !legacy.record) {
          throw new Error(
            'No matching SSC and HSC academic record was found in local board data.'
          );
        }
        if (
          Math.round(legacy.record.sscGpa * 100) !== Math.round(Number(form.sscGpa) * 100) ||
          Math.round(legacy.record.hscGpa * 100) !== Math.round(Number(form.hscGpa) * 100)
        ) {
          throw new Error('SSC or HSC GPA does not match official board records.');
        }
        setEvaluationResult({
          verified: true,
          verification: {
            id: legacy.record.id,
            applicantId: '',
            student_id: legacy.record.studentName ?? legacy.record.sscRoll,
            ssc: {
              board_name: legacy.record.sscBoard,
              roll: legacy.record.sscRoll,
              gpa: legacy.record.sscGpa,
            },
            hsc: {
              board_name: legacy.record.hscBoard,
              roll: legacy.record.hscRoll,
              gpa: legacy.record.hscGpa,
            },
            hscGroup: legacy.record.hscGroup,
            verifiedAt: legacy.record.uploadedAt,
          },
          cycleId: legacy.cycle?.id ?? null,
          cycleName: legacy.cycle?.name ?? null,
          results: legacy.results,
        });
      }
    } catch (err) {
      if (err instanceof ApiError && err.fieldErrors) {
        setFieldErrors((prev) => ({
          ...prev,
          ...(err.fieldErrors as Partial<Record<keyof PublicVerifyFormState, string>>),
        }));
      }
      setCheckError(
        err instanceof Error ? err.message : 'Unable to verify academic record and eligibility.'
      );
    } finally {
      setChecking(false);
    }
  };

  const boardOptions = (apiEnabled ? ACADEMIC_VERIFICATION_BOARDS : EDUCATION_BOARDS).map((b) => ({
    value: b,
    label: b,
  }));
  const groupOptions = ACADEMIC_GROUPS.map((g) => ({ value: g.value, label: g.label }));

  if (loading) {
    return (
      <div className="mx-auto max-w-7xl px-4 py-8">
        <LoadingState rows={5} label="Loading eligibility checker..." />
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="mx-auto max-w-7xl px-4 py-8">
        <ErrorState message={loadError} onRetry={() => void loadInitial()} />
      </div>
    );
  }

  const verifiedRecord = evaluationResult?.verification ?? null;
  const unitResults = evaluationResult?.results ?? [];
  const eligibleUnitsCount = unitResults.filter((r) => r.eligible).length;

  return (
    <div className="mx-auto max-w-7xl space-y-6 px-4 py-8">
      <header className="space-y-1.5">
        <Breadcrumb
          items={[{ label: 'Home', to: '/' }, { label: 'Check Eligibility' }]}
        />
        <h1 className="text-2xl font-bold tracking-tight text-cou-text-main">
          Academic Verification &amp; Eligibility Check
        </h1>
        <p className="text-sm text-cou-text-muted tabular-nums">
          {cycle ? `Admission Cycle ${cycle.name} · ` : ''}
          Enter your SSC and HSC board, roll number, and GPA to verify against official uploaded
          academic records and check your eligible admission units without logging in.
        </p>
      </header>

      {uploadedCount === 0 && (
        <Alert
          variant="warning"
          title="Student Academic Dataset Not Uploaded Yet"
          message="No student academic records have been imported by the admission office yet. Once the administrator uploads and confirms the academic JSON dataset, you can verify and check your eligibility here."
        />
      )}

      {/* Step 1: Verification & Lookup Form */}
      <Card banner="Step 1: Verify Your SSC & HSC Academic Information">
        <div className="space-y-5">
          {checkError && (
            <Alert variant="error" title="Verification Failed" message={checkError} />
          )}

          <form onSubmit={(e) => void handleSubmit(e)} noValidate className="space-y-6">
            <div className="space-y-3">
              <h2 className="border-b border-cou-border pb-2 text-sm font-bold text-cou-text-main">
                SSC / Equivalent Examination
              </h2>
              <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                <Select
                  label="SSC Education Board"
                  required
                  placeholder="Select board"
                  value={form.sscBoard}
                  onChange={(e) => updateField('sscBoard', e.target.value)}
                  options={boardOptions}
                  error={fieldErrors.sscBoard}
                />
                <TextInput
                  label="SSC Roll Number"
                  required
                  inputMode="numeric"
                  tabular
                  value={form.sscRoll}
                  onChange={(e) => updateField('sscRoll', e.target.value)}
                  error={fieldErrors.sscRoll}
                  placeholder="e.g. 100137"
                />
                <TextInput
                  label="SSC GPA (out of 5.00)"
                  required
                  inputMode="decimal"
                  tabular
                  value={form.sscGpa}
                  onChange={(e) => updateField('sscGpa', e.target.value)}
                  error={fieldErrors.sscGpa}
                  placeholder="e.g. 5.00"
                />
              </div>
            </div>

            <div className="space-y-3">
              <h2 className="border-b border-cou-border pb-2 text-sm font-bold text-cou-text-main">
                HSC / Equivalent Examination
              </h2>
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-4">
                <Select
                  label="HSC Education Board"
                  required
                  placeholder="Select board"
                  value={form.hscBoard}
                  onChange={(e) => updateField('hscBoard', e.target.value)}
                  options={boardOptions}
                  error={fieldErrors.hscBoard}
                />
                <TextInput
                  label="HSC Roll Number"
                  required
                  inputMode="numeric"
                  tabular
                  value={form.hscRoll}
                  onChange={(e) => updateField('hscRoll', e.target.value)}
                  error={fieldErrors.hscRoll}
                  placeholder="e.g. 200173"
                />
                <TextInput
                  label="HSC GPA (out of 5.00)"
                  required
                  inputMode="decimal"
                  tabular
                  value={form.hscGpa}
                  onChange={(e) => updateField('hscGpa', e.target.value)}
                  error={fieldErrors.hscGpa}
                  placeholder="e.g. 5.00"
                />
                <Select
                  label="HSC Group (Optional)"
                  placeholder="Optional"
                  value={form.hscGroup}
                  onChange={(e) => updateField('hscGroup', e.target.value)}
                  options={groupOptions}
                  error={fieldErrors.hscGroup}
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-cou-border pt-4">
              <p className="text-xs text-cou-text-muted tabular-nums">
                {uploadedCount > 0
                  ? `${uploadedCount.toLocaleString()} official student academic record(s) indexed for verification.`
                  : 'Waiting for administrator to import official student academic records.'}
              </p>
              <Button
                type="submit"
                variant="primary-blue"
                loading={checking}
                className="w-full sm:w-auto"
              >
                <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                <span>{checking ? 'Verifying...' : 'Verify & Check Eligibility'}</span>
              </Button>
            </div>
          </form>
        </div>
      </Card>

      {/* Verified Record + Unit Eligibility Results */}
      {evaluationResult?.verified && verifiedRecord && (
        <>
          <Card banner="Verified Academic Record">
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-cou-border pb-3">
                <div>
                  <p className="text-xs text-cou-text-muted">Official Student ID</p>
                  <p className="text-base font-bold text-cou-text-main tabular-nums">
                    {verifiedRecord.student_id}
                  </p>
                </div>
                <div className="text-right">
                  <p className="text-xs text-cou-text-muted">Verified Combined GPA</p>
                  <p className="text-base font-bold text-cou-blue-dark tabular-nums">
                    {(verifiedRecord.ssc.gpa + verifiedRecord.hsc.gpa).toFixed(2)}
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <div className="rounded-[4px] border border-cou-border bg-cou-bg-page p-4">
                  <p className="text-xs font-semibold text-cou-blue-dark">
                    SSC / Equivalent Record
                  </p>
                  <dl className="mt-2.5 grid grid-cols-2 gap-y-2 text-xs">
                    <div>
                      <dt className="text-cou-text-muted">Board</dt>
                      <dd className="font-semibold text-cou-text-main">
                        {verifiedRecord.ssc.board_name}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-cou-text-muted">Roll Number</dt>
                      <dd className="font-semibold text-cou-text-main tabular-nums">
                        {verifiedRecord.ssc.roll}
                      </dd>
                    </div>
                    <div className="col-span-2 border-t border-cou-border pt-2">
                      <dt className="text-cou-text-muted">Verified SSC GPA</dt>
                      <dd className="text-sm font-bold text-cou-text-main tabular-nums">
                        {verifiedRecord.ssc.gpa.toFixed(2)}
                      </dd>
                    </div>
                  </dl>
                </div>

                <div className="rounded-[4px] border border-cou-border bg-cou-bg-page p-4">
                  <p className="text-xs font-semibold text-cou-blue-dark">
                    HSC / Equivalent Record
                  </p>
                  <dl className="mt-2.5 grid grid-cols-2 gap-y-2 text-xs">
                    <div>
                      <dt className="text-cou-text-muted">Board</dt>
                      <dd className="font-semibold text-cou-text-main">
                        {verifiedRecord.hsc.board_name}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-cou-text-muted">Roll Number</dt>
                      <dd className="font-semibold text-cou-text-main tabular-nums">
                        {verifiedRecord.hsc.roll}
                      </dd>
                    </div>
                    <div className="col-span-2 border-t border-cou-border pt-2">
                      <dt className="text-cou-text-muted">Verified HSC GPA</dt>
                      <dd className="text-sm font-bold text-cou-text-main tabular-nums">
                        {verifiedRecord.hsc.gpa.toFixed(2)}
                        {verifiedRecord.hscGroup
                          ? ` · ${formatAcademicGroup(verifiedRecord.hscGroup)}`
                          : ''}
                      </dd>
                    </div>
                  </dl>
                </div>
              </div>
            </div>
          </Card>

          <Card banner="Step 2: Admission Eligibility Evaluation">
            {unitResults.length === 0 ? (
              <EmptyState
                title="No admission units found"
                description="No active admission programs are configured for this cycle."
              />
            ) : (
              <div className="space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-cou-text-muted">
                  <p>
                    You are eligible for{' '}
                    <strong className="text-cou-text-main tabular-nums">
                      {eligibleUnitsCount}
                    </strong>{' '}
                    of {unitResults.length} unit(s) in this admission cycle.
                  </p>
                </div>

                <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
                  {unitResults.map(({ program, eligible, reasons }) => (
                    <div
                      key={program.id}
                      className={`flex flex-col justify-between rounded-[4px] border p-4 ${
                        eligible
                          ? 'border-cou-green/45 bg-cou-green-light/20'
                          : 'border-cou-border bg-cou-bg-page/70'
                      }`}
                    >
                      <div className="space-y-3">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-cou-blue-dark">
                              Unit {program.unitCode}
                            </p>
                            <h3 className="text-sm font-bold text-cou-text-main">
                              {program.name}
                            </h3>
                          </div>
                          <StatusBadge status={eligible ? 'ELIGIBLE' : 'INELIGIBLE'} />
                        </div>

                        <dl className="grid grid-cols-2 gap-2 border-y border-cou-border py-2.5 text-xs">
                          <div>
                            <dt className="text-cou-text-muted">Seats</dt>
                            <dd className="font-semibold text-cou-text-main tabular-nums">
                              {program.totalSeats.toLocaleString()}
                            </dd>
                          </div>
                          <div>
                            <dt className="text-cou-text-muted">Application Fee</dt>
                            <dd className="font-semibold text-cou-green-dark tabular-nums">
                              BDT {program.applicationFee.toLocaleString()}
                            </dd>
                          </div>
                        </dl>

                        <p className="text-xs leading-relaxed text-cou-text-muted tabular-nums">
                          Min SSC {program.minSscGpa.toFixed(2)} · Min HSC{' '}
                          {program.minHscGpa.toFixed(2)} · Combined{' '}
                          {program.minCombinedGpa.toFixed(2)} · Groups:{' '}
                          {program.allowedGroups.map(formatAcademicGroup).join(', ')}
                        </p>

                        {!eligible && reasons.length > 0 && (
                          <ul className="list-disc space-y-1 pl-4 text-xs text-cou-red">
                            {reasons.map((reason) => (
                              <li key={reason}>{reason}</li>
                            ))}
                          </ul>
                        )}

                        {eligible && (
                          <div className="flex items-center gap-1.5 text-xs font-semibold text-cou-green-dark">
                            <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                            <span>Qualified to apply</span>
                          </div>
                        )}
                      </div>
                    </div>
                  ))}
                </div>

                {eligibleUnitsCount === 0 ? (
                  <Alert
                    variant="error"
                    message="Based on your verified academic record, you do not meet the criteria for any active unit in this cycle."
                  />
                ) : (
                  <div className="flex flex-wrap items-center justify-between gap-3 border-t border-cou-border pt-4">
                    <p className="text-xs text-cou-text-muted">
                      Ready to submit your application? Sign up or log in to select your
                      unit and complete your application.
                    </p>
                    <div className="flex flex-wrap items-center gap-3">
                      <Link
                        to="/login"
                        className="cou-unit-btn inline-flex min-h-[40px] items-center justify-center rounded-[4px] px-4 py-2 text-sm"
                      >
                        Applicant Login
                      </Link>
                      <Link
                        to="/register"
                        className="cou-apply-btn inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-[4px] px-5 py-2 text-sm"
                      >
                        <span>Sign Up to Apply</span>
                        <ArrowRight className="h-4 w-4" aria-hidden="true" />
                      </Link>
                    </div>
                  </div>
                )}
              </div>
            )}
          </Card>
        </>
      )}
    </div>
  );
}
