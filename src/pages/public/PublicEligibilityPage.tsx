import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, CheckCircle2, Search } from 'lucide-react';
import type { AdmissionCycle } from '../../data/types';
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
  boardRecordService,
  type PublicEligibilityCheckResponse,
} from '../../services/boardRecordService';
import { cycleService } from '../../services/cycleService';
import { formatAcademicGroup } from '../../services/eligibilityEngine';
import {
  EDUCATION_BOARDS,
  validateBoard,
  validatePassingYears,
  validateRollNumber,
} from '../../services/validators';

interface LookupFormState {
  sscBoard: string;
  sscRoll: string;
  sscYear: string;
  hscBoard: string;
  hscRoll: string;
  hscYear: string;
}

const EMPTY_FORM: LookupFormState = {
  sscBoard: '',
  sscRoll: '',
  sscYear: '',
  hscBoard: '',
  hscRoll: '',
  hscYear: '',
};

export function PublicEligibilityPage() {
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [cycle, setCycle] = useState<AdmissionCycle | null>(null);
  const [uploadedCount, setUploadedCount] = useState(0);

  const [form, setForm] = useState<LookupFormState>(EMPTY_FORM);
  const [fieldErrors, setFieldErrors] = useState<
    Partial<Record<keyof LookupFormState, string>>
  >({});
  const [checking, setChecking] = useState(false);
  const [checkError, setCheckError] = useState<string | null>(null);
  const [lookupResponse, setLookupResponse] =
    useState<PublicEligibilityCheckResponse | null>(null);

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

  const updateField = (key: keyof LookupFormState, value: string) => {
    setForm((prev) => ({ ...prev, [key]: value }));
    if (fieldErrors[key]) {
      setFieldErrors((prev) => ({ ...prev, [key]: undefined }));
    }
  };

  const validateLookupForm = (): Partial<Record<keyof LookupFormState, string>> => {
    const errors: Partial<Record<keyof LookupFormState, string>> = {};

    const sscBoardErr = validateBoard(form.sscBoard, 'SSC board');
    if (sscBoardErr) errors.sscBoard = sscBoardErr;

    const sscRollErr = validateRollNumber(form.sscRoll, 'SSC roll');
    if (sscRollErr) errors.sscRoll = sscRollErr;

    const hscBoardErr = validateBoard(form.hscBoard, 'HSC board');
    if (hscBoardErr) errors.hscBoard = hscBoardErr;

    const hscRollErr = validateRollNumber(form.hscRoll, 'HSC roll');
    if (hscRollErr) errors.hscRoll = hscRollErr;

    if (form.sscYear.trim() && form.hscYear.trim()) {
      const { sscYearError, hscYearError } = validatePassingYears(
        form.sscYear,
        form.hscYear
      );
      if (sscYearError) errors.sscYear = sscYearError;
      if (hscYearError) errors.hscYear = hscYearError;
    } else if (form.sscYear.trim()) {
      const yr = Number(form.sscYear.trim());
      if (!/^\d{4}$/.test(form.sscYear.trim()) || yr < 2015 || yr > 2030) {
        errors.sscYear = 'Enter a valid 4-digit SSC passing year.';
      }
    } else if (form.hscYear.trim()) {
      const yr = Number(form.hscYear.trim());
      if (!/^\d{4}$/.test(form.hscYear.trim()) || yr < 2017 || yr > 2032) {
        errors.hscYear = 'Enter a valid 4-digit HSC passing year.';
      }
    }

    return errors;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setCheckError(null);
    const errors = validateLookupForm();
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) return;

    setChecking(true);
    try {
      const response = await boardRecordService.checkPublicEligibility({
        sscBoard: form.sscBoard,
        sscRoll: form.sscRoll,
        sscYear: form.sscYear,
        hscBoard: form.hscBoard,
        hscRoll: form.hscRoll,
        hscYear: form.hscYear,
      });
      setUploadedCount(response.totalUploadedRecords);
      setLookupResponse(response);
    } catch (err) {
      setCheckError(
        err instanceof Error ? err.message : 'Unable to check eligibility.'
      );
    } finally {
      setChecking(false);
    }
  };

  const boardOptions = EDUCATION_BOARDS.map((b) => ({ value: b, label: b }));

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

  const matchedRecord = lookupResponse?.record ?? null;
  const unitResults = lookupResponse?.results ?? [];
  const eligibleUnitsCount = unitResults.filter((r) => r.eligible).length;

  return (
    <div className="mx-auto max-w-7xl space-y-6 px-4 py-8">
      <header className="space-y-1.5">
        <Breadcrumb
          items={[{ label: 'Home', to: '/' }, { label: 'Check Eligibility' }]}
        />
        <h1 className="text-2xl font-bold tracking-tight text-cou-text-main">
          Academic Eligibility Check
        </h1>
        <p className="text-sm text-cou-text-muted tabular-nums">
          {cycle ? `Admission Cycle ${cycle.name} · ` : ''}
          Enter your SSC and HSC board and roll numbers to check your eligible admission
          units without logging in.
        </p>
      </header>

      {uploadedCount === 0 && (
        <Alert
          variant="warning"
          title="Student Board Dataset Not Uploaded Yet"
          message="No student board records have been uploaded by the admission office yet. Once the administrator uploads the student board JSON file, you can look up your record here."
        />
      )}

      {/* Step 1: Lookup Form */}
      <Card banner="Step 1: Verify Your SSC & HSC Information">
        <div className="space-y-5">
          {checkError && <Alert variant="error" message={checkError} />}

          <form onSubmit={(e) => void handleSubmit(e)} noValidate className="space-y-6">
            <div className="space-y-3">
              <h2 className="border-b border-cou-border pb-2 text-sm font-bold text-cou-text-main">
                SSC / Equivalent Examination
              </h2>
              <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                <Select
                  label="SSC Board"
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
                  placeholder="e.g. 123456"
                />
                <TextInput
                  label="SSC Passing Year (Optional)"
                  inputMode="numeric"
                  tabular
                  value={form.sscYear}
                  onChange={(e) => updateField('sscYear', e.target.value)}
                  error={fieldErrors.sscYear}
                  placeholder="e.g. 2024"
                />
              </div>
            </div>

            <div className="space-y-3">
              <h2 className="border-b border-cou-border pb-2 text-sm font-bold text-cou-text-main">
                HSC / Equivalent Examination
              </h2>
              <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                <Select
                  label="HSC Board"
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
                  placeholder="e.g. 654321"
                />
                <TextInput
                  label="HSC Passing Year (Optional)"
                  inputMode="numeric"
                  tabular
                  value={form.hscYear}
                  onChange={(e) => updateField('hscYear', e.target.value)}
                  error={fieldErrors.hscYear}
                  placeholder="e.g. 2026"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-cou-border pt-4">
              <p className="text-xs text-cou-text-muted tabular-nums">
                {uploadedCount > 0
                  ? `${uploadedCount.toLocaleString()} verified board record(s) available for lookup.`
                  : 'Waiting for administrator to upload board records.'}
              </p>
              <Button
                type="submit"
                variant="primary-blue"
                loading={checking}
                className="w-full sm:w-auto"
              >
                <Search className="h-4 w-4" aria-hidden="true" />
                <span>{checking ? 'Checking...' : 'Check Eligibility'}</span>
              </Button>
            </div>
          </form>
        </div>
      </Card>

      {/* Not Found State */}
      {lookupResponse && !lookupResponse.found && (
        <Alert
          variant="error"
          title="No Matching Record Found"
          message={`No board record matched SSC Roll ${form.sscRoll.trim()} (${form.sscBoard}) and HSC Roll ${form.hscRoll.trim()} (${form.hscBoard}). Please verify your roll numbers, boards, and passing years.`}
        />
      )}

      {/* Found Record + Unit Eligibility Results */}
      {lookupResponse && lookupResponse.found && matchedRecord && (
        <>
          <Card banner="Verified Academic Record">
            <div className="space-y-4">
              {matchedRecord.studentName && (
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-cou-border pb-3">
                  <div>
                    <p className="text-xs text-cou-text-muted">Student Name</p>
                    <p className="text-base font-bold text-cou-text-main">
                      {matchedRecord.studentName}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="text-xs text-cou-text-muted">Combined GPA</p>
                    <p className="text-base font-bold text-cou-blue-dark tabular-nums">
                      {(matchedRecord.sscGpa + matchedRecord.hscGpa).toFixed(2)}
                    </p>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <div className="rounded-[4px] border border-cou-border bg-cou-bg-page p-4">
                  <p className="text-xs font-semibold text-cou-blue-dark">
                    SSC / Equivalent Record
                  </p>
                  <dl className="mt-2.5 grid grid-cols-2 gap-y-2 text-xs">
                    <div>
                      <dt className="text-cou-text-muted">Board</dt>
                      <dd className="font-semibold text-cou-text-main">
                        {matchedRecord.sscBoard}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-cou-text-muted">Roll Number</dt>
                      <dd className="font-semibold text-cou-text-main tabular-nums">
                        {matchedRecord.sscRoll}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-cou-text-muted">Passing Year</dt>
                      <dd className="font-semibold text-cou-text-main tabular-nums">
                        {matchedRecord.sscYear}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-cou-text-muted">Group</dt>
                      <dd className="font-semibold text-cou-text-main">
                        {formatAcademicGroup(matchedRecord.sscGroup)}
                      </dd>
                    </div>
                    <div className="col-span-2 border-t border-cou-border pt-2">
                      <dt className="text-cou-text-muted">SSC GPA</dt>
                      <dd className="text-sm font-bold text-cou-text-main tabular-nums">
                        {matchedRecord.sscGpa.toFixed(2)}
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
                        {matchedRecord.hscBoard}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-cou-text-muted">Roll Number</dt>
                      <dd className="font-semibold text-cou-text-main tabular-nums">
                        {matchedRecord.hscRoll}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-cou-text-muted">Passing Year</dt>
                      <dd className="font-semibold text-cou-text-main tabular-nums">
                        {matchedRecord.hscYear}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-cou-text-muted">Group</dt>
                      <dd className="font-semibold text-cou-text-main">
                        {formatAcademicGroup(matchedRecord.hscGroup)}
                      </dd>
                    </div>
                    <div className="col-span-2 border-t border-cou-border pt-2">
                      <dt className="text-cou-text-muted">HSC GPA</dt>
                      <dd className="text-sm font-bold text-cou-text-main tabular-nums">
                        {matchedRecord.hscGpa.toFixed(2)}
                      </dd>
                    </div>
                  </dl>
                </div>
              </div>
            </div>
          </Card>

          <Card banner="Step 2: Eligibility Result">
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
                  {!matchedRecord.studentName && (
                    <p className="text-xs font-semibold text-cou-text-main tabular-nums">
                      Combined GPA: {(matchedRecord.sscGpa + matchedRecord.hscGpa).toFixed(2)}
                    </p>
                  )}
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
