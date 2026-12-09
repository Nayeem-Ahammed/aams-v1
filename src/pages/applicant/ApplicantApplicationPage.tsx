import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowRight, ShieldCheck } from 'lucide-react';
import type {
  AcademicGroup,
  AcademicRecord,
  AdmissionCycle,
  Applicant,
  ApplicantVerificationRecord,
  Application,
  ApplicationFormData,
  Program,
  User,
} from '../../data/types';
import { isApiMode } from '../../config/dataSource';
import { ApiError } from '../../lib/apiClient';
import {
  Alert,
  Breadcrumb,
  Button,
  Card,
  Checkbox,
  ConfirmDialog,
  DateInput,
  EmptyState,
  ErrorState,
  InfoRow,
  LoadingState,
  RadioGroup,
  Select,
  StatusBadge,
  TextArea,
  TextInput,
  useToast,
} from '../../components';
import {
  academicDatasetClientService,
  type BackendEligibilityEvaluationResult,
} from '../../services/academicDatasetClientService';
import { academicRecordService } from '../../services/academicRecordService';
import { applicantProfileService } from '../../services/applicantProfileService';
import {
  applicationService,
  getNextAction,
  isCycleOpenForApplication,
  validateApplicationFormFields,
} from '../../services/applicationService';
import { authService } from '../../services/authService';
import { cycleService } from '../../services/cycleService';
import { evaluateEligibility } from '../../services/eligibilityEngine';
import { programService } from '../../services/programService';
import {
  ACADEMIC_GROUPS,
  ACADEMIC_VERIFICATION_BOARDS,
  QUOTA_OPTIONS,
  validateAcademicGroup,
  validateBoard,
  validateGpa,
  validateRollNumber,
} from '../../services/validators';

const GENDER_OPTIONS = [
  { value: 'Male', label: 'Male' },
  { value: 'Female', label: 'Female' },
  { value: 'Other', label: 'Other' },
];

const BLOOD_GROUP_OPTIONS = [
  { value: 'A+', label: 'A+' },
  { value: 'A-', label: 'A-' },
  { value: 'B+', label: 'B+' },
  { value: 'B-', label: 'B-' },
  { value: 'AB+', label: 'AB+' },
  { value: 'AB-', label: 'AB-' },
  { value: 'O+', label: 'O+' },
  { value: 'O-', label: 'O-' },
];

interface VerifyInlineState {
  sscBoard: string;
  sscRoll: string;
  sscGpa: string;
  hscBoard: string;
  hscRoll: string;
  hscGpa: string;
  hscGroup: string;
}

const EMPTY_VERIFY_STATE: VerifyInlineState = {
  sscBoard: '',
  sscRoll: '',
  sscGpa: '',
  hscBoard: '',
  hscRoll: '',
  hscGpa: '',
  hscGroup: '',
};

function formatTimeHHMM(isoOrDate: string | Date): string {
  const date = isoOrDate instanceof Date ? isoOrDate : new Date(isoOrDate);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString('en-US', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

function formatDateTime(iso?: string): string {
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

function initialFormFromData(
  app: Application,
  applicant: Applicant,
  allApps: Application[] = []
): ApplicationFormData {
  const snap = app.formSnapshot;
  const priorSnap = allApps
    .filter((a) => a.id !== app.id && Boolean(a.formSnapshot))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0]?.formSnapshot;

  return {
    dateOfBirth: snap?.dateOfBirth || priorSnap?.dateOfBirth || applicant.dateOfBirth || '',
    gender: snap?.gender || priorSnap?.gender || applicant.gender || '',
    nationality:
      snap?.nationality || priorSnap?.nationality || applicant.nationality || 'Bangladeshi',
    religion: snap?.religion ?? priorSnap?.religion ?? applicant.religion ?? '',
    bloodGroup: snap?.bloodGroup ?? priorSnap?.bloodGroup ?? applicant.bloodGroup ?? '',
    fatherName:
      snap?.fatherName || priorSnap?.fatherName || applicant.fatherName || applicant.guardianName || '',
    motherName: snap?.motherName || priorSnap?.motherName || applicant.motherName || '',
    guardianPhone:
      snap?.guardianPhone || priorSnap?.guardianPhone || applicant.guardianPhone || '',
    guardianOccupation:
      snap?.guardianOccupation ?? priorSnap?.guardianOccupation ?? applicant.guardianOccupation ?? '',
    presentAddress:
      snap?.presentAddress || priorSnap?.presentAddress || applicant.presentAddress || applicant.address || '',
    permanentAddress:
      snap?.permanentAddress ||
      priorSnap?.permanentAddress ||
      applicant.permanentAddress ||
      applicant.address ||
      '',
    sameAsPresentAddress:
      snap?.sameAsPresentAddress ?? priorSnap?.sameAsPresentAddress ?? applicant.sameAsPresentAddress ?? false,
    district: snap?.district || priorSnap?.district || applicant.district || '',
    quota:
      snap?.quota ||
      priorSnap?.quota ||
      (applicant.quota && applicant.quota !== 'General' ? applicant.quota : 'None'),
  };
}

export function ApplicantApplicationPage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedAppId = searchParams.get('applicationId') ?? undefined;
  const requestedUnitId = searchParams.get('unitId') ?? undefined;
  const toast = useToast();
  const mountedRef = useRef(true);
  const apiEnabled = isApiMode();

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [user, setUser] = useState<User | null>(null);
  const [applicant, setApplicant] = useState<Applicant | null>(null);
  const [cycle, setCycle] = useState<AdmissionCycle | null>(null);
  const [applications, setApplications] = useState<Application[]>([]);
  const [programsById, setProgramsById] = useState<Record<string, Program>>({});
  const [application, setApplication] = useState<Application | null>(null);
  const [program, setProgram] = useState<Program | null>(null);
  const [academicRecord, setAcademicRecord] = useState<AcademicRecord | null>(null);
  const [hasSavedProfileDefaults, setHasSavedProfileDefaults] = useState(false);

  // Authoritative backend academic verification state
  const [verification, setVerification] = useState<ApplicantVerificationRecord | null>(null);
  const [backendEval, setBackendEval] = useState<BackendEligibilityEvaluationResult | null>(null);
  const [showVerifyForm, setShowVerifyForm] = useState(false);
  const [verifyForm, setVerifyForm] = useState<VerifyInlineState>(EMPTY_VERIFY_STATE);
  const [verifyFieldErrors, setVerifyFieldErrors] = useState<
    Partial<Record<keyof VerifyInlineState, string>>
  >({});
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const [verifying, setVerifying] = useState(false);

  const [form, setForm] = useState<ApplicationFormData>({
    dateOfBirth: '',
    gender: '',
    nationality: 'Bangladeshi',
    religion: '',
    bloodGroup: '',
    fatherName: '',
    motherName: '',
    guardianPhone: '',
    guardianOccupation: '',
    presentAddress: '',
    permanentAddress: '',
    sameAsPresentAddress: false,
    district: '',
    quota: 'None',
  });

  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [savingDraft, setSavingDraft] = useState(false);
  const [savedAtLabel, setSavedAtLabel] = useState<string>('');
  const [actionError, setActionError] = useState<string | null>(null);

  const [confirmOpen, setConfirmOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!hasUnsavedChanges || application?.status !== 'DRAFT') return undefined;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [hasUnsavedChanges, application?.status]);

  const loadPage = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [currentUser, activeCycle] = await Promise.all([
        authService.getCurrentUser(),
        cycleService.getActiveCycle(),
      ]);
      if (!mountedRef.current) return;

      if (!currentUser) {
        setLoadError('User session not found. Please sign in again.');
        setLoading(false);
        return;
      }

      const appProfile = await applicantProfileService.getApplicantByUserId(currentUser.id);
      if (!mountedRef.current) return;
      if (!appProfile) {
        setLoadError('Applicant profile could not be loaded.');
        setLoading(false);
        return;
      }

      setUser(currentUser);
      setApplicant(appProfile);
      setCycle(activeCycle);

      const [apps, record, serverVerification] = await Promise.all([
        activeCycle
          ? applicationService.getApplicationsByApplicant(appProfile.id, activeCycle.id)
          : applicationService.getApplicationsByApplicant(appProfile.id),
        academicRecordService.getMyAcademicRecord(appProfile.id),
        apiEnabled
          ? academicDatasetClientService.getMyVerification().catch(() => null)
          : Promise.resolve(null),
      ]);
      if (!mountedRef.current) return;

      const app =
        (requestedAppId ? apps.find((a) => a.id === requestedAppId) : undefined) ??
        (requestedUnitId ? apps.find((a) => a.programId === requestedUnitId) : undefined) ??
        apps.find((a) => a.status === 'DRAFT') ??
        apps[0] ??
        null;

      const progEntries = await Promise.all(
        Array.from(new Set(apps.map((a) => a.programId))).map(async (pid) => {
          const p = await programService.getProgramById(pid).catch(() => null);
          return p ? ([pid, p] as const) : null;
        })
      );
      if (!mountedRef.current) return;
      const progMap: Record<string, Program> = {};
      for (const entry of progEntries) {
        if (entry) progMap[entry[0]] = entry[1];
      }

      setAcademicRecord(record);
      setApplications(apps);
      setProgramsById(progMap);
      setApplication(app);
      setVerification(serverVerification);

      if (apiEnabled) {
        if (serverVerification) {
          setVerifyForm({
            sscBoard: serverVerification.ssc.board_name,
            sscRoll: serverVerification.ssc.roll,
            sscGpa: serverVerification.ssc.gpa.toFixed(2),
            hscBoard: serverVerification.hsc.board_name,
            hscRoll: serverVerification.hsc.roll,
            hscGpa: serverVerification.hsc.gpa.toFixed(2),
            hscGroup: serverVerification.hscGroup ?? '',
          });
          setShowVerifyForm(false);

          if (activeCycle) {
            const evalRes = await academicDatasetClientService
              .evaluateMyEligibility({
                cycleId: activeCycle.id,
                ...(serverVerification.hscGroup
                  ? { hscGroup: serverVerification.hscGroup }
                  : {}),
              })
              .catch(() => null);
            if (mountedRef.current) {
              setBackendEval(evalRes);
            }
          }
        } else {
          setShowVerifyForm(true);
          setBackendEval(null);
        }
      }

      if (app) {
        const prog =
          progMap[app.programId] ??
          (await programService.getProgramById(app.programId).catch(() => null));
        if (!mountedRef.current) return;
        setProgram(prog);
        setForm(initialFormFromData(app, appProfile, apps));
        setSavedAtLabel(formatTimeHHMM(app.updatedAt));
        const hasPriorSaved = apps.some((a) => a.id !== app.id && Boolean(a.formSnapshot));
        const hasSavedApplicantProfile = Boolean(
          appProfile.dateOfBirth &&
            appProfile.fatherName &&
            appProfile.motherName &&
            appProfile.presentAddress &&
            appProfile.district
        );
        setHasSavedProfileDefaults(hasPriorSaved || hasSavedApplicantProfile);
      } else {
        setProgram(null);
        setHasSavedProfileDefaults(false);
      }

      setHasUnsavedChanges(false);
      setLoading(false);
    } catch {
      if (mountedRef.current) {
        setLoadError('Unable to load application details.');
        setLoading(false);
      }
    }
  }, [apiEnabled, requestedAppId, requestedUnitId]);

  useEffect(() => {
    void loadPage();
  }, [loadPage]);

  const updateVerifyField = (key: keyof VerifyInlineState, value: string) => {
    setVerifyForm((prev) => ({ ...prev, [key]: value }));
    if (verifyFieldErrors[key]) {
      setVerifyFieldErrors((prev) => ({ ...prev, [key]: undefined }));
    }
  };

  const handleVerifyInApplication = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!applicant || !apiEnabled) return;

    setVerifyError(null);
    const errors: Partial<Record<keyof VerifyInlineState, string>> = {};
    const sscBoardErr = validateBoard(verifyForm.sscBoard, 'SSC board');
    if (sscBoardErr) errors.sscBoard = sscBoardErr;
    const sscRollErr = validateRollNumber(verifyForm.sscRoll, 'SSC roll');
    if (sscRollErr) errors.sscRoll = sscRollErr;
    const sscGpaErr = validateGpa(verifyForm.sscGpa, 'SSC GPA');
    if (sscGpaErr) errors.sscGpa = sscGpaErr;
    const hscBoardErr = validateBoard(verifyForm.hscBoard, 'HSC board');
    if (hscBoardErr) errors.hscBoard = hscBoardErr;
    const hscRollErr = validateRollNumber(verifyForm.hscRoll, 'HSC roll');
    if (hscRollErr) errors.hscRoll = hscRollErr;
    const hscGpaErr = validateGpa(verifyForm.hscGpa, 'HSC GPA');
    if (hscGpaErr) errors.hscGpa = hscGpaErr;
    if (verifyForm.hscGroup.trim()) {
      const grpErr = validateAcademicGroup(verifyForm.hscGroup, 'HSC group');
      if (grpErr) errors.hscGroup = grpErr;
    }

    setVerifyFieldErrors(errors);
    if (Object.keys(errors).length > 0) return;

    setVerifying(true);
    try {
      const selectedGroup = verifyForm.hscGroup.trim()
        ? (verifyForm.hscGroup.trim() as AcademicGroup)
        : undefined;

      const verifyRes = await academicDatasetClientService.verifyMyAcademicDetails({
        sscBoard: verifyForm.sscBoard.trim(),
        sscRoll: verifyForm.sscRoll.trim(),
        sscGpa: Number(verifyForm.sscGpa),
        hscBoard: verifyForm.hscBoard.trim(),
        hscRoll: verifyForm.hscRoll.trim(),
        hscGpa: Number(verifyForm.hscGpa),
        ...(selectedGroup ? { hscGroup: selectedGroup } : {}),
      });
      if (!mountedRef.current) return;

      const verified = verifyRes.verification;
      if (!verifyRes.verified || !verified) {
        throw new Error(verifyRes.message || 'Academic verification failed.');
      }

      const evalRes = await academicDatasetClientService.evaluateMyEligibility({
        cycleId: cycle?.id,
        ...(selectedGroup ? { hscGroup: selectedGroup } : {}),
      });
      if (!mountedRef.current) return;

      setVerification(verified);
      setBackendEval(evalRes);
      setShowVerifyForm(false);

      const resolvedGroup: AcademicGroup =
        verified.hscGroup ?? selectedGroup ?? academicRecord?.hscGroup ?? 'SCIENCE';
      try {
        const synced = await academicRecordService.saveMyAcademicRecord(
          applicant.id,
          {
            sscBoard: verified.ssc.board_name,
            sscRoll: verified.ssc.roll,
            sscYear: academicRecord?.sscYear ?? 2024,
            sscGroup: resolvedGroup,
            sscGpa: verified.ssc.gpa,
            hscBoard: verified.hsc.board_name,
            hscRoll: verified.hsc.roll,
            hscYear: academicRecord?.hscYear ?? 2026,
            hscGroup: resolvedGroup,
            hscGpa: verified.hsc.gpa,
          },
          cycle?.id
        );
        if (mountedRef.current) {
          setAcademicRecord(synced);
        }
      } catch {
        // Local mirror is optional in API mode
      }
      if (!mountedRef.current) return;

      toast.success('Academic records verified and eligibility updated from backend.');
    } catch (err) {
      if (!mountedRef.current) return;
      if (err instanceof ApiError && err.fieldErrors) {
        setVerifyFieldErrors((prev) => ({
          ...prev,
          ...(err.fieldErrors as Partial<Record<keyof VerifyInlineState, string>>),
        }));
      }
      setVerifyError(
        err instanceof Error ? err.message : 'Unable to verify SSC & HSC records.'
      );
    } finally {
      if (mountedRef.current) {
        setVerifying(false);
      }
    }
  };

  const updateFormField = <K extends keyof ApplicationFormData>(
    key: K,
    value: ApplicationFormData[K]
  ) => {
    setForm((prev) => {
      const next = { ...prev, [key]: value };
      if (key === 'presentAddress' && prev.sameAsPresentAddress) {
        next.permanentAddress = String(value);
      }
      if (key === 'sameAsPresentAddress' && value === true) {
        next.permanentAddress = prev.presentAddress;
      }
      return next;
    });
    setHasUnsavedChanges(true);
    if (fieldErrors[key as string]) {
      setFieldErrors((prev) => {
        const copy = { ...prev };
        delete copy[key as string];
        return copy;
      });
    }
  };

  const persistDraft = useCallback(
    async (silent: boolean) => {
      if (!application || application.status !== 'DRAFT') return;
      setSavingDraft(true);
      if (!silent) setActionError(null);
      try {
        const updated = await applicationService.saveDraft(application.id, form);
        if (!mountedRef.current) return;
        setApplication(updated);
        setHasUnsavedChanges(false);
        setSavedAtLabel(formatTimeHHMM(updated.updatedAt));
        if (!silent) {
          toast.success('Draft saved');
        }
      } catch (err) {
        if (!mountedRef.current) return;
        if (!silent) {
          setActionError(
            err instanceof Error ? err.message : 'Unable to save draft.'
          );
        }
      } finally {
        if (mountedRef.current) {
          setSavingDraft(false);
        }
      }
    },
    [application, form, toast]
  );

  const handleFieldBlur = () => {
    if (hasUnsavedChanges && application?.status === 'DRAFT' && !savingDraft) {
      void persistDraft(true);
    }
  };

  const cycleWindow = isCycleOpenForApplication(cycle);

  const eligibilityCheck = useMemo(() => {
    if (apiEnabled) {
      if (!verification) {
        return {
          eligible: false,
          reasons: ['Verify your SSC and HSC records against official data above before submitting.'],
        };
      }
      if (!program) {
        return { eligible: false, reasons: ['Program details missing.'] };
      }
      if (!backendEval) {
        return {
          eligible: false,
          reasons: ['Backend eligibility evaluation is pending. Click Verify Academic Record above.'],
        };
      }
      const matchedUnit = backendEval.results.find((r) => r.program.id === program.id);
      if (!matchedUnit) {
        return {
          eligible: false,
          reasons: ['Selected unit was not found in backend eligibility evaluation.'],
        };
      }
      return {
        eligible: matchedUnit.eligible,
        reasons: matchedUnit.reasons,
      };
    }

    if (!academicRecord || !program) {
      return { eligible: false, reasons: ['Academic record or program details missing.'] };
    }
    return evaluateEligibility(academicRecord, program);
  }, [academicRecord, apiEnabled, backendEval, program, verification]);

  const profileValidationErrors = useMemo(
    () => validateApplicationFormFields(user?.fullName ?? '', form),
    [user?.fullName, form]
  );
  const isProfileComplete = Object.keys(profileValidationErrors).length === 0;

  const canSubmit =
    Boolean(application && application.status === 'DRAFT') &&
    cycleWindow.open &&
    (!apiEnabled || Boolean(verification)) &&
    eligibilityCheck.eligible &&
    isProfileComplete;

  const submitDisableReason = useMemo(() => {
    if (!cycleWindow.open) {
      return cycleWindow.reason ?? 'The admission cycle is closed.';
    }
    if (apiEnabled && !verification) {
      return 'Complete SSC and HSC academic verification in Section 2 before submitting your application.';
    }
    if (!eligibilityCheck.eligible) {
      return `You are not eligible for this unit: ${eligibilityCheck.reasons.join(' ')}`;
    }
    if (!isProfileComplete) {
      return 'Complete all required personal, guardian, address, and quota fields before submitting.';
    }
    return null;
  }, [
    apiEnabled,
    cycleWindow.open,
    cycleWindow.reason,
    eligibilityCheck,
    isProfileComplete,
    verification,
  ]);

  const handleOpenSubmitConfirm = async () => {
    setActionError(null);
    if (apiEnabled && !verification) {
      setActionError('Academic verification is required before submitting your application.');
      return;
    }
    const errors = validateApplicationFormFields(user?.fullName ?? '', form);
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) {
      setActionError('Please fix the highlighted fields before submitting.');
      return;
    }
    if (hasUnsavedChanges) {
      await persistDraft(true);
    }
    setConfirmOpen(true);
  };

  const handleConfirmSubmit = async () => {
    if (!application) return;
    if (apiEnabled && !verification) {
      setConfirmOpen(false);
      setActionError('Academic verification is required before submitting your application.');
      return;
    }
    setSubmitting(true);
    setActionError(null);
    try {
      if (apiEnabled) {
        // Re-evaluate directly against backend records to guarantee verified GPAs were not bypassed
        const freshEval = await academicDatasetClientService.evaluateMyEligibility({
          cycleId: cycle?.id,
          ...(verification?.hscGroup ? { hscGroup: verification.hscGroup } : {}),
        });
        const unitEval = freshEval.results.find((r) => r.program.id === application.programId);
        if (!freshEval.verified || !unitEval?.eligible) {
          throw new Error(
            unitEval?.reasons.join(' ') ||
              'Verified academic eligibility check failed for this unit.'
          );
        }
      }

      await applicationService.saveDraft(application.id, form);
      await applicationService.submitApplication(application.id);
      if (!mountedRef.current) return;
      setHasUnsavedChanges(false);
      setConfirmOpen(false);
      toast.success('Application submitted');
      navigate('/applicant/dashboard');
    } catch (err) {
      if (!mountedRef.current) return;
      setConfirmOpen(false);
      if (err instanceof ApiError && err.fieldErrors) {
        setFieldErrors(err.fieldErrors);
      }
      setActionError(
        err instanceof Error ? err.message : 'Unable to submit application.'
      );
    } finally {
      if (mountedRef.current) {
        setSubmitting(false);
      }
    }
  };

  if (loading) {
    return <LoadingState rows={6} label="Loading application..." />;
  }

  if (loadError) {
    return <ErrorState message={loadError} onRetry={() => void loadPage()} />;
  }

  if (!application) {
    return (
      <div className="space-y-5">
        <Breadcrumb
          items={[
            { label: 'Applicant', to: '/applicant/dashboard' },
            { label: 'Application' },
          ]}
        />
        <Card banner="Application Form">
          <EmptyState
            title="Check your eligibility first"
            description="Verify your SSC and HSC academic information and select an eligible unit before filling out your application."
            action={
              <Link
                to="/applicant/eligibility"
                className="inline-flex min-h-[44px] md:min-h-[40px] items-center gap-2 rounded-[4px] bg-cou-blue px-4 py-2 text-sm font-semibold text-white hover:bg-cou-blue-dark whitespace-nowrap"
              >
                Check Eligibility
              </Link>
            }
          />
        </Card>
      </div>
    );
  }

  const unitSwitcher =
    applications.length > 1 ? (
      <div
        role="group"
        aria-label="Select application unit"
        className="flex flex-wrap items-center gap-2"
      >
        <span className="text-xs font-semibold text-cou-text-muted">Unit Application:</span>
        {applications.map((a) => {
          const p = programsById[a.programId];
          const active = application?.id === a.id;
          return (
            <button
              key={a.id}
              type="button"
              onClick={() => setSearchParams({ applicationId: a.id })}
              className={`min-h-[34px] rounded-[4px] border px-3 py-1 text-xs font-semibold transition-colors cursor-pointer ${
                active
                  ? 'border-cou-blue bg-cou-blue text-white'
                  : 'border-cou-border bg-white text-cou-text-main hover:border-cou-blue hover:text-cou-blue'
              }`}
            >
              {p ? `Unit ${p.unitCode}` : a.applicationNo}
              {a.status === 'DRAFT' ? ' (Draft)' : ''}
            </button>
          );
        })}
      </div>
    ) : null;

  // Submitted or later status: read-only summary
  if (application.status !== 'DRAFT') {
    const nextAction = getNextAction(application, Boolean(academicRecord || verification));
    const snap = application.formSnapshot;

    return (
      <div className="space-y-6">
        <header className="space-y-1.5">
          <Breadcrumb
            items={[
              { label: 'Applicant', to: '/applicant/dashboard' },
              { label: 'Application' },
            ]}
          />
          <h1 className="text-2xl font-bold tracking-tight text-cou-text-main">
            Application Summary
          </h1>
          <p className="text-sm text-cou-text-muted">
            Your application has been submitted and is locked for editing.
          </p>
        </header>

        {unitSwitcher}

        <Card banner="Submitted Application Details">
          <div className="space-y-5">
            <dl>
              <InfoRow label="Application Number" value={application.applicationNo} />
              <InfoRow
                label="Selected Unit"
                value={program ? `${program.name} (Unit ${program.unitCode})` : application.programId}
                tabular={false}
              />
              <InfoRow
                label="Application Fee"
                value={program ? `BDT ${program.applicationFee.toLocaleString()}` : '—'}
              />
              <InfoRow
                label="Status"
                value={<StatusBadge status={application.status} />}
                tabular={false}
              />
              <InfoRow
                label="Submitted Date"
                value={formatDateTime(application.submittedAt)}
              />
              {verification && (
                <>
                  <InfoRow label="Verified Student ID" value={verification.student_id} />
                  <InfoRow
                    label="Verified SSC"
                    value={`${verification.ssc.board_name} · Roll ${verification.ssc.roll} · GPA ${verification.ssc.gpa.toFixed(2)}`}
                  />
                  <InfoRow
                    label="Verified HSC"
                    value={`${verification.hsc.board_name} · Roll ${verification.hsc.roll} · GPA ${verification.hsc.gpa.toFixed(2)}`}
                  />
                </>
              )}
              <InfoRow label="Applicant Name" value={user?.fullName ?? '—'} tabular={false} />
              {snap && (
                <>
                  <InfoRow label="Date of Birth" value={snap.dateOfBirth || '—'} />
                  <InfoRow label="Guardian Phone" value={snap.guardianPhone || '—'} />
                  <InfoRow label="District" value={snap.district || '—'} tabular={false} />
                  <InfoRow label="Quota" value={snap.quota || 'None'} tabular={false} />
                </>
              )}
            </dl>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-cou-border pt-4">
              <p className="text-xs text-cou-text-muted">{nextAction.description}</p>
              <Link
                to={nextAction.to}
                className="inline-flex min-h-[44px] md:min-h-[40px] items-center gap-2 rounded-[4px] bg-cou-blue px-4 py-2 text-sm font-semibold text-white hover:bg-cou-blue-dark whitespace-nowrap"
              >
                <span>Go to next step</span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>
            </div>
          </div>
        </Card>
      </div>
    );
  }

  const verifyBoardOptions = ACADEMIC_VERIFICATION_BOARDS.map((b) => ({ value: b, label: b }));
  const verifyGroupOptions = ACADEMIC_GROUPS.map((g) => ({ value: g.value, label: g.label }));

  // DRAFT state: multi-section editable application form
  return (
    <div className="space-y-6 pb-24 md:pb-0">
      <header className="space-y-1.5">
        <Breadcrumb
          items={[
            { label: 'Applicant', to: '/applicant/dashboard' },
            { label: 'Application' },
          ]}
        />
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h1 className="text-2xl font-bold tracking-tight text-cou-text-main">
            Admission Application Form
          </h1>
          <p className="text-xs font-medium text-cou-text-muted tabular-nums">
            Draft {application.applicationNo}
            {savedAtLabel ? ` · Saved at ${savedAtLabel}` : ''}
          </p>
        </div>
      </header>

      {unitSwitcher}

      {hasSavedProfileDefaults && (
        <Alert
          variant="info"
          title="Already saved / Auto-filled from profile"
          message="Your saved personal, guardian, address, and quota details have been carried forward from your profile. Review them or make unit-specific updates below without affecting already-submitted applications."
        />
      )}

      {actionError && <Alert variant="error" message={actionError} />}

      {/* 1. Selected Unit */}
      <Card banner="1. Selected Unit">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <dl className="grid grid-cols-1 gap-x-8 gap-y-2 sm:grid-cols-3 text-sm">
            <div>
              <dt className="text-xs text-cou-text-muted">Unit</dt>
              <dd className="font-semibold text-cou-text-main">
                {program ? `${program.name}` : application.programId}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-cou-text-muted">Application Fee</dt>
              <dd className="font-semibold text-cou-green-dark tabular-nums">
                {program ? `BDT ${program.applicationFee.toLocaleString()}` : '—'}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-cou-text-muted">Exam Date</dt>
              <dd className="font-semibold text-cou-text-main tabular-nums">
                {program ? `${program.examDate} · ${program.examTime}` : '—'}
              </dd>
            </div>
          </dl>

          <Link
            to="/applicant/eligibility"
            className="inline-flex min-h-[44px] md:min-h-[36px] items-center rounded-[4px] border border-cou-border bg-white px-3 py-1.5 text-xs font-semibold text-cou-blue hover:bg-cou-blue-light whitespace-nowrap"
          >
            Change unit
          </Link>
        </div>
      </Card>

      {/* Academic Verification Integrated into Admission Form */}
      {apiEnabled && (
        <Card banner="Academic Verification (SSC & HSC)">
          <div className="space-y-4">
            {verification && !showVerifyForm ? (
              <div className="space-y-4">
                <Alert
                  variant={eligibilityCheck.eligible ? 'success' : 'error'}
                  title={
                    eligibilityCheck.eligible
                      ? `Academic Records Verified (${verification.student_id}) — Eligible for Unit ${program?.unitCode ?? ''}`
                      : `Academic Records Verified (${verification.student_id}) — Ineligible for Unit ${program?.unitCode ?? ''}`
                  }
                  message={
                    eligibilityCheck.eligible
                      ? `Verified on ${formatDateTime(
                          verification.verifiedAt
                        )}. Authoritative GPAs loaded from backend official records.`
                      : eligibilityCheck.reasons.join(' ')
                  }
                />

                <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                  <div className="rounded-[4px] border border-cou-border bg-cou-bg-page p-3.5 text-xs">
                    <p className="font-semibold text-cou-blue-dark">Verified SSC</p>
                    <p className="mt-1 font-medium text-cou-text-main tabular-nums">
                      {verification.ssc.board_name} · Roll {verification.ssc.roll}
                    </p>
                    <p className="mt-0.5 text-cou-text-muted tabular-nums">
                      GPA: <strong className="text-cou-text-main">{verification.ssc.gpa.toFixed(2)}</strong>
                    </p>
                  </div>
                  <div className="rounded-[4px] border border-cou-border bg-cou-bg-page p-3.5 text-xs">
                    <p className="font-semibold text-cou-blue-dark">Verified HSC</p>
                    <p className="mt-1 font-medium text-cou-text-main tabular-nums">
                      {verification.hsc.board_name} · Roll {verification.hsc.roll}
                    </p>
                    <p className="mt-0.5 text-cou-text-muted tabular-nums">
                      GPA: <strong className="text-cou-text-main">{verification.hsc.gpa.toFixed(2)}</strong>
                    </p>
                  </div>
                  <div className="rounded-[4px] border border-cou-border bg-cou-bg-page p-3.5 text-xs flex flex-col justify-between">
                    <div>
                      <p className="font-semibold text-cou-blue-dark">Combined GPA</p>
                      <p className="mt-1 text-base font-bold text-cou-text-main tabular-nums">
                        {(verification.ssc.gpa + verification.hsc.gpa).toFixed(2)}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowVerifyForm(true)}
                      className="mt-2 self-start text-xs font-semibold text-cou-blue hover:underline"
                    >
                      Re-verify academic details
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              <form onSubmit={(e) => void handleVerifyInApplication(e)} noValidate className="space-y-4">
                {!verification && (
                  <Alert
                    variant="warning"
                    title="Verification Required"
                    message="Enter your exact SSC and HSC Education Board, Roll Number, and GPA as recorded by your institution. Backend verification is mandatory before submitting."
                  />
                )}

                {verifyError && (
                  <Alert variant="error" title="Verification Error" message={verifyError} />
                )}

                <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                  <Select
                    label="SSC Education Board"
                    required
                    placeholder="Select SSC board"
                    value={verifyForm.sscBoard}
                    onChange={(e) => updateVerifyField('sscBoard', e.target.value)}
                    options={verifyBoardOptions}
                    error={verifyFieldErrors.sscBoard}
                  />
                  <TextInput
                    label="SSC Roll"
                    required
                    inputMode="numeric"
                    tabular
                    value={verifyForm.sscRoll}
                    onChange={(e) => updateVerifyField('sscRoll', e.target.value)}
                    error={verifyFieldErrors.sscRoll}
                    placeholder="e.g. 100137"
                  />
                  <TextInput
                    label="SSC GPA"
                    required
                    inputMode="decimal"
                    tabular
                    value={verifyForm.sscGpa}
                    onChange={(e) => updateVerifyField('sscGpa', e.target.value)}
                    error={verifyFieldErrors.sscGpa}
                    placeholder="e.g. 5.00"
                  />
                  <Select
                    label="HSC Education Board"
                    required
                    placeholder="Select HSC board"
                    value={verifyForm.hscBoard}
                    onChange={(e) => updateVerifyField('hscBoard', e.target.value)}
                    options={verifyBoardOptions}
                    error={verifyFieldErrors.hscBoard}
                  />
                  <TextInput
                    label="HSC Roll"
                    required
                    inputMode="numeric"
                    tabular
                    value={verifyForm.hscRoll}
                    onChange={(e) => updateVerifyField('hscRoll', e.target.value)}
                    error={verifyFieldErrors.hscRoll}
                    placeholder="e.g. 200173"
                  />
                  <TextInput
                    label="HSC GPA"
                    required
                    inputMode="decimal"
                    tabular
                    value={verifyForm.hscGpa}
                    onChange={(e) => updateVerifyField('hscGpa', e.target.value)}
                    error={verifyFieldErrors.hscGpa}
                    placeholder="e.g. 5.00"
                  />
                  <Select
                    label="HSC Group (Optional)"
                    placeholder="Select group for unit check"
                    value={verifyForm.hscGroup}
                    onChange={(e) => updateVerifyField('hscGroup', e.target.value)}
                    options={verifyGroupOptions}
                    error={verifyFieldErrors.hscGroup}
                  />
                </div>

                <div className="flex flex-wrap items-center justify-end gap-2 border-t border-cou-border pt-3">
                  {verification && (
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={() => setShowVerifyForm(false)}
                    >
                      Cancel
                    </Button>
                  )}
                  <Button
                    type="submit"
                    variant="primary-blue"
                    loading={verifying}
                  >
                    <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                    <span>{verifying ? 'Verifying...' : 'Verify Academic Record'}</span>
                  </Button>
                </div>
              </form>
            )}
          </div>
        </Card>
      )}

      {/* 2. Personal Information */}
      <Card banner="2. Personal Information">
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          <TextInput
            label="Full Name"
            required
            readOnly
            value={user?.fullName ?? ''}
            hint="Managed from your registered account."
          />
          <DateInput
            label="Date of Birth"
            required
            value={form.dateOfBirth}
            onChange={(e) => updateFormField('dateOfBirth', e.target.value)}
            onBlur={handleFieldBlur}
            error={fieldErrors.dateOfBirth}
            hint="Must be at least 15 years old."
          />
          <Select
            label="Gender"
            required
            placeholder="Select gender"
            value={form.gender}
            onChange={(e) => updateFormField('gender', e.target.value)}
            onBlur={handleFieldBlur}
            options={GENDER_OPTIONS}
            error={fieldErrors.gender}
          />
          <TextInput
            label="Nationality"
            required
            value={form.nationality}
            onChange={(e) => updateFormField('nationality', e.target.value)}
            onBlur={handleFieldBlur}
            error={fieldErrors.nationality}
            placeholder="e.g. Bangladeshi"
          />
          <TextInput
            label="Religion (Optional)"
            value={form.religion ?? ''}
            onChange={(e) => updateFormField('religion', e.target.value)}
            onBlur={handleFieldBlur}
            error={fieldErrors.religion}
            placeholder="Optional"
          />
          <Select
            label="Blood Group (Optional)"
            placeholder="Select blood group"
            value={form.bloodGroup ?? ''}
            onChange={(e) => updateFormField('bloodGroup', e.target.value)}
            onBlur={handleFieldBlur}
            options={BLOOD_GROUP_OPTIONS}
            error={fieldErrors.bloodGroup}
          />
        </div>
      </Card>

      {/* 3. Guardian Information */}
      <Card banner="3. Guardian Information">
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          <TextInput
            label="Father's Name"
            required
            value={form.fatherName}
            onChange={(e) => updateFormField('fatherName', e.target.value)}
            onBlur={handleFieldBlur}
            error={fieldErrors.fatherName}
            placeholder="Enter father's full name"
          />
          <TextInput
            label="Mother's Name"
            required
            value={form.motherName}
            onChange={(e) => updateFormField('motherName', e.target.value)}
            onBlur={handleFieldBlur}
            error={fieldErrors.motherName}
            placeholder="Enter mother's full name"
          />
          <TextInput
            label="Guardian Phone"
            required
            type="tel"
            inputMode="numeric"
            tabular
            value={form.guardianPhone}
            onChange={(e) => updateFormField('guardianPhone', e.target.value)}
            onBlur={handleFieldBlur}
            error={fieldErrors.guardianPhone}
            hint="11-digit number (01XXXXXXXXX)."
            placeholder="01XXXXXXXXX"
          />
          <TextInput
            label="Guardian Occupation (Optional)"
            value={form.guardianOccupation ?? ''}
            onChange={(e) => updateFormField('guardianOccupation', e.target.value)}
            onBlur={handleFieldBlur}
            error={fieldErrors.guardianOccupation}
            placeholder="Optional"
          />
        </div>
      </Card>

      {/* 4. Address */}
      <Card banner="4. Address">
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <TextArea
              label="Present Address"
              required
              value={form.presentAddress}
              onChange={(e) => updateFormField('presentAddress', e.target.value)}
              onBlur={handleFieldBlur}
              error={fieldErrors.presentAddress}
              placeholder="House, road, village/area, post office"
            />
            <div className="space-y-2">
              <TextArea
                label="Permanent Address"
                required
                readOnly={Boolean(form.sameAsPresentAddress)}
                value={
                  form.sameAsPresentAddress ? form.presentAddress : form.permanentAddress
                }
                onChange={(e) => updateFormField('permanentAddress', e.target.value)}
                onBlur={handleFieldBlur}
                error={fieldErrors.permanentAddress}
                placeholder="Permanent mailing address"
              />
              <Checkbox
                label="Same as present address"
                checked={Boolean(form.sameAsPresentAddress)}
                onBlur={handleFieldBlur}
                onChange={(e) => {
                  updateFormField('sameAsPresentAddress', e.target.checked);
                }}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
            <TextInput
              label="District"
              required
              value={form.district}
              onChange={(e) => updateFormField('district', e.target.value)}
              onBlur={handleFieldBlur}
              error={fieldErrors.district}
              placeholder="e.g. Cumilla"
            />
          </div>
        </div>
      </Card>

      {/* 5. Quota */}
      <Card banner="5. Quota">
        <div onBlur={handleFieldBlur}>
          <RadioGroup
            name="applicant-quota"
            label="Select Quota Category"
            required
            direction="horizontal"
            value={form.quota}
            onChange={(val) => {
              updateFormField('quota', val);
            }}
            options={QUOTA_OPTIONS.map((q) => ({ value: q, label: q }))}
            hint="Quota claims may require documents later."
            error={fieldErrors.quota}
          />
        </div>
      </Card>

      {/* 6. Review and Submit */}
      <Card banner="6. Review and Submit">
        <div className="space-y-4">
          {submitDisableReason && (
            <Alert variant="warning" message={submitDisableReason} />
          )}

          <dl>
            <InfoRow label="Application Number" value={application.applicationNo} />
            <InfoRow
              label="Selected Unit"
              value={program ? `${program.name} (Unit ${program.unitCode})` : '—'}
              tabular={false}
            />
            <InfoRow
              label="Application Fee"
              value={program ? `BDT ${program.applicationFee.toLocaleString()}` : '—'}
            />
            {apiEnabled && (
              <InfoRow
                label="Academic Verification"
                value={
                  verification
                    ? `Verified (${verification.student_id} · Combined GPA ${(
                        verification.ssc.gpa + verification.hsc.gpa
                      ).toFixed(2)})`
                    : 'Not verified'
                }
                tabular={false}
              />
            )}
            <InfoRow label="Applicant Name" value={user?.fullName ?? '—'} tabular={false} />
            <InfoRow label="Date of Birth" value={form.dateOfBirth || 'Not entered'} />
            <InfoRow label="Guardian Phone" value={form.guardianPhone || 'Not entered'} />
            <InfoRow label="District" value={form.district || 'Not entered'} tabular={false} />
            <InfoRow label="Quota" value={form.quota || 'None'} tabular={false} />
          </dl>

          <p className="text-xs text-cou-text-muted tabular-nums md:hidden">
            {savingDraft
              ? 'Saving draft...'
              : savedAtLabel
                ? `Saved at ${savedAtLabel}`
                : 'Changes autosave on field blur.'}
          </p>

          {/* Desktop / Tablet Action Bar */}
          <div className="hidden md:flex flex-wrap items-center justify-between gap-3 border-t border-cou-border pt-4">
            <p className="text-xs text-cou-text-muted tabular-nums">
              {savingDraft
                ? 'Saving draft...'
                : savedAtLabel
                  ? `Saved at ${savedAtLabel}`
                  : 'Changes autosave on field blur.'}
            </p>

            <div className="flex items-center gap-3">
              <Button
                type="button"
                variant="secondary"
                loading={savingDraft}
                onClick={() => void persistDraft(false)}
              >
                Save Draft
              </Button>
              <Button
                type="button"
                variant="apply-green"
                disabled={!canSubmit}
                onClick={() => void handleOpenSubmitConfirm()}
              >
                Submit Application
              </Button>
            </div>
          </div>
        </div>
      </Card>

      {/* Mobile Sticky Bottom Action Bar */}
      <div className="fixed bottom-0 left-0 right-0 z-30 flex items-center gap-2.5 border-t border-cou-border bg-white px-4 py-2.5 shadow-md md:hidden">
        <Button
          type="button"
          variant="secondary"
          loading={savingDraft}
          onClick={() => void persistDraft(false)}
          className="flex-1"
        >
          Save Draft
        </Button>
        <Button
          type="button"
          variant="apply-green"
          disabled={!canSubmit}
          onClick={() => void handleOpenSubmitConfirm()}
          className="flex-1"
        >
          Submit
        </Button>
      </div>

      <ConfirmDialog
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        onConfirm={handleConfirmSubmit}
        title="Confirm Application Submission"
        message={`You are submitting application ${application.applicationNo} for ${
          program ? program.name : 'your selected unit'
        } (Application Fee: BDT ${
          program ? program.applicationFee.toLocaleString() : '—'
        }). Once submitted, your academic information and selected unit will be locked.`}
        confirmLabel="Submit Application"
        cancelLabel="Review Again"
        variant="primary"
        loading={submitting}
      />
    </div>
  );
}
