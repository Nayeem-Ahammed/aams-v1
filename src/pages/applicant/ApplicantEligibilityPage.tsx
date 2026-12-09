import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight, CheckCircle2, ShieldCheck } from 'lucide-react';
import type {
  AcademicGroup,
  AcademicRecord,
  AdmissionCycle,
  Applicant,
  ApplicantVerificationRecord,
  Application,
  Program,
} from '../../data/types';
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
  useToast,
} from '../../components';
import { academicDatasetClientService } from '../../services/academicDatasetClientService';
import { academicRecordService } from '../../services/academicRecordService';
import { applicantProfileService } from '../../services/applicantProfileService';
import {
  applicationService,
  isCycleOpenForApplication,
} from '../../services/applicationService';
import { authService } from '../../services/authService';
import { cycleService } from '../../services/cycleService';
import { formatAcademicGroup } from '../../services/eligibilityEngine';
import {
  eligibilityService,
  type UnitEligibilityResult,
} from '../../services/eligibilityService';
import {
  ACADEMIC_GROUPS,
  ACADEMIC_VERIFICATION_BOARDS,
  EDUCATION_BOARDS,
  validateAcademicGroup,
  validateBoard,
  validateGpa,
  validatePassingYears,
  validateRollNumber,
} from '../../services/validators';

interface AcademicFormState {
  sscBoard: string;
  sscRoll: string;
  sscYear: string;
  sscGroup: string;
  sscGpa: string;
  hscBoard: string;
  hscRoll: string;
  hscYear: string;
  hscGroup: string;
  hscGpa: string;
}

const EMPTY_FORM: AcademicFormState = {
  sscBoard: '',
  sscRoll: '',
  sscYear: '2024',
  sscGroup: 'SCIENCE',
  sscGpa: '',
  hscBoard: '',
  hscRoll: '',
  hscYear: '2026',
  hscGroup: '',
  hscGpa: '',
};

function recordToForm(record: AcademicRecord): AcademicFormState {
  return {
    sscBoard: record.sscBoard,
    sscRoll: record.sscRoll,
    sscYear: String(record.sscYear),
    sscGroup: record.sscGroup,
    sscGpa: record.sscGpa.toFixed(2),
    hscBoard: record.hscBoard,
    hscRoll: record.hscRoll,
    hscYear: String(record.hscYear),
    hscGroup: record.hscGroup,
    hscGpa: record.hscGpa.toFixed(2),
  };
}

function verificationToForm(
  verification: ApplicantVerificationRecord,
  fallback?: AcademicRecord | null
): AcademicFormState {
  return {
    sscBoard: verification.ssc.board_name,
    sscRoll: verification.ssc.roll,
    sscYear: String(fallback?.sscYear ?? 2024),
    sscGroup: verification.hscGroup ?? fallback?.sscGroup ?? 'SCIENCE',
    sscGpa: verification.ssc.gpa.toFixed(2),
    hscBoard: verification.hsc.board_name,
    hscRoll: verification.hsc.roll,
    hscYear: String(fallback?.hscYear ?? 2026),
    hscGroup: verification.hscGroup ?? fallback?.hscGroup ?? '',
    hscGpa: verification.hsc.gpa.toFixed(2),
  };
}

export function ApplicantEligibilityPage() {
  const navigate = useNavigate();
  const toast = useToast();
  const mountedRef = useRef(true);
  const apiEnabled = isApiMode();

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [cycle, setCycle] = useState<AdmissionCycle | null>(null);
  const [applicant, setApplicant] = useState<Applicant | null>(null);
  const [savedRecord, setSavedRecord] = useState<AcademicRecord | null>(null);
  const [verification, setVerification] = useState<ApplicantVerificationRecord | null>(null);
  const [existingApps, setExistingApps] = useState<Application[]>([]);
  const existingApp = existingApps[0] ?? null;
  const [unitResults, setUnitResults] = useState<UnitEligibilityResult[]>([]);
  const [eligibilityLoading, setEligibilityLoading] = useState(false);
  const [eligibilityError, setEligibilityError] = useState<string | null>(null);

  const [form, setForm] = useState<AcademicFormState>(EMPTY_FORM);
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<keyof AcademicFormState, string>>>({});
  const [saveError, setSaveError] = useState<string | null>(null);
  const [savingRecord, setSavingRecord] = useState(false);

  const [selectedProgramId, setSelectedProgramId] = useState<string>('');
  const [proceedError, setProceedError] = useState<string | null>(null);
  const [proceeding, setProceeding] = useState(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const loadEligibilityResults = useCallback(
    async (
      applicantId: string,
      cycleId: string,
      preferredProgramId?: string,
      hscGroup?: AcademicGroup
    ) => {
      setEligibilityLoading(true);
      setEligibilityError(null);
      try {
        let results: UnitEligibilityResult[];
        if (apiEnabled) {
          const backendEval = await academicDatasetClientService.evaluateMyEligibility({
            cycleId,
            ...(hscGroup ? { hscGroup } : {}),
          });
          if (!mountedRef.current) return;
          if (backendEval.verification) {
            setVerification(backendEval.verification);
          }
          results = backendEval.results.map((item) => ({
            program: item.program as Program,
            eligible: item.eligible,
            reasons: item.reasons,
          }));
        } else {
          results = await eligibilityService.evaluateAllUnits(applicantId, cycleId);
        }
        if (!mountedRef.current) return;
        setUnitResults(results);

        if (
          preferredProgramId &&
          results.some((r) => r.program.id === preferredProgramId && r.eligible)
        ) {
          setSelectedProgramId(preferredProgramId);
        } else {
          setSelectedProgramId((prev) => {
            if (prev && results.some((r) => r.program.id === prev && r.eligible)) {
              return prev;
            }
            return '';
          });
        }
      } catch (err) {
        if (mountedRef.current) {
          setEligibilityError(
            err instanceof Error ? err.message : 'Unable to evaluate unit eligibility.'
          );
        }
      } finally {
        if (mountedRef.current) {
          setEligibilityLoading(false);
        }
      }
    },
    [apiEnabled]
  );

  const loadPage = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [user, activeCycle] = await Promise.all([
        authService.getCurrentUser(),
        cycleService.getActiveCycle(),
      ]);
      if (!mountedRef.current) return;

      if (!user) {
        setLoadError('User session not found. Please sign in again.');
        setLoading(false);
        return;
      }

      const profile = await applicantProfileService.getApplicantByUserId(user.id);
      if (!mountedRef.current) return;
      if (!profile) {
        setLoadError('Applicant profile could not be loaded.');
        setLoading(false);
        return;
      }

      setCycle(activeCycle);
      setApplicant(profile);

      const [record, apps, serverVerification] = await Promise.all([
        academicRecordService.getMyAcademicRecord(profile.id),
        activeCycle
          ? applicationService.getApplicationsByApplicant(profile.id, activeCycle.id)
          : Promise.resolve([]),
        apiEnabled
          ? academicDatasetClientService.getMyVerification().catch(() => null)
          : Promise.resolve(null),
      ]);
      if (!mountedRef.current) return;

      const app = apps[0] ?? null;
      setSavedRecord(record);
      setExistingApps(apps);
      setVerification(serverVerification);

      if (apiEnabled && serverVerification) {
        setForm(verificationToForm(serverVerification, record));
      } else if (record) {
        setForm(recordToForm(record));
      }

      setLoading(false);

      if (apiEnabled) {
        if (serverVerification && activeCycle) {
          await loadEligibilityResults(
            profile.id,
            activeCycle.id,
            app?.programId,
            serverVerification.hscGroup
          );
        }
      } else if (record && activeCycle) {
        await loadEligibilityResults(profile.id, activeCycle.id, app?.programId);
      }
    } catch {
      if (mountedRef.current) {
        setLoadError('Failed to load eligibility information.');
        setLoading(false);
      }
    }
  }, [apiEnabled, loadEligibilityResults]);

  useEffect(() => {
    void loadPage();
  }, [loadPage]);

  const isLocked = existingApps.some((a) => a.status !== 'DRAFT');
  const cycleWindow = isCycleOpenForApplication(cycle);

  const updateField = (key: keyof AcademicFormState, value: string) => {
    setForm((prev) => ({ ...prev, [key]: value }));
    if (fieldErrors[key]) {
      setFieldErrors((prev) => ({ ...prev, [key]: undefined }));
    }
  };

  const validateAcademicForm = (): Partial<Record<keyof AcademicFormState, string>> => {
    const errors: Partial<Record<keyof AcademicFormState, string>> = {};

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

    if (!apiEnabled) {
      const sscGroupErr = validateAcademicGroup(form.sscGroup, 'SSC group');
      if (sscGroupErr) errors.sscGroup = sscGroupErr;

      const hscGroupErr = validateAcademicGroup(form.hscGroup, 'HSC group');
      if (hscGroupErr) errors.hscGroup = hscGroupErr;

      const { sscYearError, hscYearError } = validatePassingYears(form.sscYear, form.hscYear);
      if (sscYearError) errors.sscYear = sscYearError;
      if (hscYearError) errors.hscYear = hscYearError;
    } else {
      if (form.hscGroup.trim()) {
        const hscGroupErr = validateAcademicGroup(form.hscGroup, 'HSC group');
        if (hscGroupErr) errors.hscGroup = hscGroupErr;
      }
      if (form.sscYear.trim() && form.hscYear.trim()) {
        const { sscYearError, hscYearError } = validatePassingYears(form.sscYear, form.hscYear);
        if (sscYearError) errors.sscYear = sscYearError;
        if (hscYearError) errors.hscYear = hscYearError;
      }
    }

    return errors;
  };

  const handleSaveAcademic = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isLocked || !applicant) return;

    setSaveError(null);
    const errors = validateAcademicForm();
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) return;

    setSavingRecord(true);
    try {
      if (apiEnabled) {
        const selectedHscGroup = form.hscGroup.trim()
          ? (form.hscGroup.trim() as AcademicGroup)
          : undefined;

        const verifyRes = await academicDatasetClientService.verifyMyAcademicDetails({
          sscBoard: form.sscBoard.trim(),
          sscRoll: form.sscRoll.trim(),
          sscGpa: Number(form.sscGpa),
          hscBoard: form.hscBoard.trim(),
          hscRoll: form.hscRoll.trim(),
          hscGpa: Number(form.hscGpa),
          ...(selectedHscGroup ? { hscGroup: selectedHscGroup } : {}),
        });
        if (!mountedRef.current) return;

        const verified = verifyRes.verification;
        if (!verifyRes.verified || !verified) {
          throw new Error(verifyRes.message || 'Academic verification failed.');
        }

        setVerification(verified);

        const resolvedGroup: AcademicGroup =
          verified.hscGroup ?? selectedHscGroup ?? savedRecord?.hscGroup ?? 'SCIENCE';
        let saved: AcademicRecord | null = null;
        try {
          saved = await academicRecordService.saveMyAcademicRecord(
            applicant.id,
            {
              sscBoard: verified.ssc.board_name,
              sscRoll: verified.ssc.roll,
              sscYear: Number(form.sscYear) || 2024,
              sscGroup: resolvedGroup,
              sscGpa: verified.ssc.gpa,
              hscBoard: verified.hsc.board_name,
              hscRoll: verified.hsc.roll,
              hscYear: Number(form.hscYear) || 2026,
              hscGroup: resolvedGroup,
              hscGpa: verified.hsc.gpa,
            },
            cycle?.id
          );
        } catch {
          // Local mirror is optional when backend verification succeeds
        }
        if (!mountedRef.current) return;
        if (saved) {
          setSavedRecord(saved);
        }
        setForm(verificationToForm(verified, saved));
        toast.success('SSC & HSC records verified against official dataset.');

        if (cycle) {
          await loadEligibilityResults(
            applicant.id,
            cycle.id,
            existingApp?.programId,
            verified.hscGroup ?? selectedHscGroup
          );
        }
      } else {
        const saved = await academicRecordService.saveMyAcademicRecord(
          applicant.id,
          {
            sscBoard: form.sscBoard,
            sscRoll: form.sscRoll,
            sscYear: Number(form.sscYear),
            sscGroup: form.sscGroup as AcademicGroup,
            sscGpa: Number(form.sscGpa),
            hscBoard: form.hscBoard,
            hscRoll: form.hscRoll,
            hscYear: Number(form.hscYear),
            hscGroup: form.hscGroup as AcademicGroup,
            hscGpa: Number(form.hscGpa),
          },
          cycle?.id
        );
        if (!mountedRef.current) return;
        setSavedRecord(saved);
        setForm(recordToForm(saved));
        toast.success('Academic information saved');

        if (cycle) {
          await loadEligibilityResults(applicant.id, cycle.id, existingApp?.programId);
        }
      }
    } catch (err) {
      if (mountedRef.current) {
        if (err instanceof ApiError && err.fieldErrors) {
          setFieldErrors((prev) => ({
            ...prev,
            ...(err.fieldErrors as Partial<Record<keyof AcademicFormState, string>>),
          }));
        }
        if (apiEnabled) {
          setUnitResults([]);
        }
        setSaveError(
          err instanceof Error ? err.message : 'Unable to verify academic information.'
        );
      }
    } finally {
      if (mountedRef.current) {
        setSavingRecord(false);
      }
    }
  };

  const handleContinueToApplication = async () => {
    if (!applicant || !cycle || !selectedProgramId) return;
    setProceedError(null);
    setProceeding(true);
    try {
      const existingForUnit = await applicationService.getApplicationByApplicantAndUnit(
        applicant.id,
        selectedProgramId,
        cycle.id
      );
      if (!existingForUnit) {
        await applicationService.createApplication(applicant.id, selectedProgramId, {
          cycleId: cycle.id,
          programId: selectedProgramId,
          requireAcademicRecord: true,
        });
        toast.success('Draft application started');
      }
      navigate(`/applicant/application?unitId=${encodeURIComponent(selectedProgramId)}`);
    } catch (err) {
      if (mountedRef.current) {
        setProceedError(
          err instanceof Error ? err.message : 'Unable to continue to application.'
        );
      }
    } finally {
      if (mountedRef.current) {
        setProceeding(false);
      }
    }
  };

  const boardOptions = (apiEnabled ? ACADEMIC_VERIFICATION_BOARDS : EDUCATION_BOARDS).map((b) => ({
    value: b,
    label: b,
  }));
  const groupOptions = ACADEMIC_GROUPS.map((g) => ({ value: g.value, label: g.label }));

  const existingProgramName =
    existingApp && unitResults.find((r) => r.program.id === existingApp.programId)?.program.name;

  const canSelectUnit = cycleWindow.open;
  const eligibleUnitsCount = unitResults.filter((r) => r.eligible).length;
  const hasVerifiedRecord = apiEnabled ? Boolean(verification) : Boolean(savedRecord);
  const canContinue =
    hasVerifiedRecord &&
    Boolean(selectedProgramId) &&
    cycleWindow.open &&
    canSelectUnit &&
    unitResults.some((r) => r.program.id === selectedProgramId && r.eligible);

  if (loading) {
    return (
      <div className="space-y-4">
        <LoadingState rows={5} label="Loading eligibility page..." />
      </div>
    );
  }

  if (loadError) {
    return <ErrorState message={loadError} onRetry={() => void loadPage()} />;
  }

  if (!cycle) {
    return (
      <EmptyState
        title="No active admission cycle"
        description="There is currently no active admission cycle configured. Please check back later."
      />
    );
  }

  return (
    <div className="space-y-6">
      <header className="space-y-1.5">
        <Breadcrumb
          items={[
            { label: 'Applicant', to: '/applicant/dashboard' },
            { label: 'Eligibility' },
          ]}
        />
        <h1 className="text-2xl font-bold tracking-tight text-cou-text-main">
          Academic Verification &amp; Eligibility Check
        </h1>
        <p className="text-sm text-cou-text-muted tabular-nums">
          Admission Cycle {cycle.name} · Verify your SSC and HSC board records against official
          academic data to evaluate eligible units and select one unit for your application.
        </p>
      </header>

      {existingApp && (
        <Alert
          variant="info"
          title={`You have already started an application for ${
            existingProgramName ?? 'your selected unit'
          }`}
          message={
            existingApp.status === 'DRAFT'
              ? `Application ${existingApp.applicationNo} is saved as Draft. You can continue editing it or switch units below.`
              : `Application ${existingApp.applicationNo} has been submitted and unit selection is now locked.`
          }
        >
          <div className="mt-2">
            <Link
              to="/applicant/application"
              className="inline-flex min-h-[44px] md:min-h-[36px] items-center gap-1.5 rounded-[4px] border border-cou-blue bg-white px-3 py-1.5 text-xs font-semibold text-cou-blue hover:bg-cou-blue-light whitespace-nowrap"
            >
              <span>Go to Application</span>
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          </div>
        </Alert>
      )}

      {/* Step 1: Academic Verification */}
      <Card banner="Step 1: Academic Verification (SSC & HSC)">
        <div className="space-y-5">
          {isLocked && (
            <Alert
              variant="warning"
              message="Academic information is locked after application submission and cannot be edited."
            />
          )}

          {apiEnabled && verification && (
            <Alert
              variant="success"
              title={`Verified against Official Academic Dataset (${verification.student_id})`}
              message={`SSC (${verification.ssc.board_name} · Roll ${verification.ssc.roll} · GPA ${verification.ssc.gpa.toFixed(
                2
              )}) and HSC (${verification.hsc.board_name} · Roll ${
                verification.hsc.roll
              } · GPA ${verification.hsc.gpa.toFixed(2)}) matched official board records.`}
            />
          )}

          {saveError && <Alert variant="error" title="Academic Verification Failed" message={saveError} />}

          <form onSubmit={(e) => void handleSaveAcademic(e)} noValidate className="space-y-6">
            {/* SSC Section */}
            <div className="space-y-3">
              <h3 className="border-b border-cou-border pb-2 text-sm font-bold text-cou-text-main">
                SSC / Equivalent Examination
              </h3>
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
                <Select
                  label="SSC Education Board"
                  required
                  disabled={isLocked}
                  placeholder="Select board"
                  value={form.sscBoard}
                  onChange={(e) => updateField('sscBoard', e.target.value)}
                  options={boardOptions}
                  error={fieldErrors.sscBoard}
                />
                <TextInput
                  label="SSC Roll Number"
                  required
                  readOnly={isLocked}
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
                  readOnly={isLocked}
                  inputMode="decimal"
                  tabular
                  value={form.sscGpa}
                  onChange={(e) => updateField('sscGpa', e.target.value)}
                  error={fieldErrors.sscGpa}
                  placeholder="e.g. 5.00"
                />
                {!apiEnabled && (
                  <>
                    <TextInput
                      label="SSC Passing Year"
                      required
                      readOnly={isLocked}
                      inputMode="numeric"
                      tabular
                      value={form.sscYear}
                      onChange={(e) => updateField('sscYear', e.target.value)}
                      error={fieldErrors.sscYear}
                      placeholder="e.g. 2024"
                    />
                    <Select
                      label="SSC Group"
                      required
                      disabled={isLocked}
                      placeholder="Select group"
                      value={form.sscGroup}
                      onChange={(e) => updateField('sscGroup', e.target.value)}
                      options={groupOptions}
                      error={fieldErrors.sscGroup}
                    />
                  </>
                )}
              </div>
            </div>

            {/* HSC Section */}
            <div className="space-y-3">
              <h3 className="border-b border-cou-border pb-2 text-sm font-bold text-cou-text-main">
                HSC / Equivalent Examination
              </h3>
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
                <Select
                  label="HSC Education Board"
                  required
                  disabled={isLocked}
                  placeholder="Select board"
                  value={form.hscBoard}
                  onChange={(e) => updateField('hscBoard', e.target.value)}
                  options={boardOptions}
                  error={fieldErrors.hscBoard}
                />
                <TextInput
                  label="HSC Roll Number"
                  required
                  readOnly={isLocked}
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
                  readOnly={isLocked}
                  inputMode="decimal"
                  tabular
                  value={form.hscGpa}
                  onChange={(e) => updateField('hscGpa', e.target.value)}
                  error={fieldErrors.hscGpa}
                  placeholder="e.g. 5.00"
                />
                <Select
                  label={apiEnabled ? 'HSC Academic Group (Optional)' : 'HSC Group'}
                  required={!apiEnabled}
                  disabled={isLocked}
                  placeholder={apiEnabled ? 'Optional — select for group rules' : 'Select group'}
                  value={form.hscGroup}
                  onChange={(e) => updateField('hscGroup', e.target.value)}
                  options={groupOptions}
                  error={fieldErrors.hscGroup}
                />
                {!apiEnabled && (
                  <TextInput
                    label="HSC Passing Year"
                    required
                    readOnly={isLocked}
                    inputMode="numeric"
                    tabular
                    value={form.hscYear}
                    onChange={(e) => updateField('hscYear', e.target.value)}
                    error={fieldErrors.hscYear}
                    placeholder="e.g. 2026"
                  />
                )}
              </div>
            </div>

            {!isLocked && (
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-cou-border pt-4">
                <p className="text-xs text-cou-text-muted tabular-nums">
                  {apiEnabled
                    ? verification
                      ? `Verified Combined GPA: ${(
                          verification.ssc.gpa + verification.hsc.gpa
                        ).toFixed(2)}`
                      : 'Your SSC & HSC details will be verified against official backend academic records.'
                    : savedRecord
                      ? `Saved Combined GPA: ${(savedRecord.sscGpa + savedRecord.hscGpa).toFixed(2)}`
                      : 'Save your academic information to view eligible admission units.'}
                </p>
                <Button
                  type="submit"
                  variant="primary-blue"
                  loading={savingRecord}
                  className="w-full sm:w-auto"
                >
                  <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                  <span>
                    {savingRecord
                      ? 'Verifying...'
                      : apiEnabled
                        ? 'Verify & Check Eligibility'
                        : 'Save & Check Eligibility'}
                  </span>
                </Button>
              </div>
            )}
          </form>
        </div>
      </Card>

      {/* Step 2: Eligibility Result */}
      {hasVerifiedRecord && (
        <Card banner="Step 2: Admission Eligibility Evaluation">
          {eligibilityLoading ? (
            <LoadingState rows={3} label="Evaluating unit eligibility..." />
          ) : eligibilityError ? (
            <ErrorState
              message={eligibilityError}
              onRetry={() =>
                void loadEligibilityResults(
                  applicant!.id,
                  cycle.id,
                  existingApp?.programId,
                  verification?.hscGroup
                )
              }
            />
          ) : unitResults.length === 0 ? (
            <EmptyState
              title="No admission units found"
              description="No admission programs are configured for this cycle."
            />
          ) : (
            <div className="space-y-5">
              {!cycleWindow.open && (
                <Alert
                  variant="warning"
                  message={
                    cycleWindow.reason ??
                    'Applications cannot be started because this cycle is not currently accepting submissions.'
                  }
                />
              )}

              {proceedError && <Alert variant="error" message={proceedError} />}

              <p className="text-sm text-cou-text-muted">
                Eligibility below is computed strictly from your verified backend academic record.
                Select one eligible unit to continue your application.
              </p>

              <div
                className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3"
                role="radiogroup"
                aria-label="Eligible admission units"
              >
                {unitResults.map(({ program, eligible, reasons }) => {
                  const isSelected = selectedProgramId === program.id;
                  const selectable = eligible && canSelectUnit && cycleWindow.open;

                  return (
                    <label
                      key={program.id}
                      className={`flex flex-col justify-between rounded-[4px] border p-4 transition-colors ${
                        selectable ? 'cursor-pointer' : 'cursor-default'
                      } ${
                        isSelected
                          ? 'border-cou-blue bg-cou-blue-light/35'
                          : 'border-cou-border bg-white'
                      } ${!eligible ? 'bg-cou-bg-page/70' : ''}`}
                    >
                      <div className="space-y-3">
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex min-w-0 items-start gap-2.5">
                            {eligible && (
                              <input
                                type="radio"
                                name="selected-unit"
                                value={program.id}
                                checked={isSelected}
                                disabled={!selectable}
                                onChange={() => setSelectedProgramId(program.id)}
                                className="mt-1 h-4 w-4 shrink-0 accent-cou-blue"
                              />
                            )}
                            <div className="min-w-0">
                              <p className="text-xs font-semibold text-cou-blue-dark">
                                Unit {program.unitCode}
                              </p>
                              <h3 className="text-sm font-bold text-cou-text-main">
                                {program.name}
                              </h3>
                            </div>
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

                        {eligible && isSelected && (
                          <div className="flex items-center gap-1.5 text-xs font-semibold text-cou-blue-dark">
                            <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                            <span>Selected for application</span>
                          </div>
                        )}
                      </div>
                    </label>
                  );
                })}
              </div>

              {eligibleUnitsCount === 0 && (
                <Alert
                  variant="error"
                  message="Based on your verified academic record, you do not meet the criteria for any active unit in this cycle."
                />
              )}

              {canSelectUnit && (
                <div className="flex flex-wrap items-center justify-end gap-3 border-t border-cou-border pt-4">
                  <Button
                    type="button"
                    variant="apply-green"
                    disabled={!canContinue}
                    loading={proceeding}
                    onClick={() => void handleContinueToApplication()}
                    className="w-full sm:w-auto"
                  >
                    {proceeding ? 'Preparing Application...' : 'Continue to Application'}
                  </Button>
                </div>
              )}
            </div>
          )}
        </Card>
      )}
    </div>
  );
}
