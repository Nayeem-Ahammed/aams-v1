import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import type {
  AcademicRecord,
  AdmissionCycle,
  Applicant,
  Application,
  ApplicationFormData,
  Program,
  User,
} from '../../data/types';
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
import { QUOTA_OPTIONS } from '../../services/validators';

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
  applicant: Applicant
): ApplicationFormData {
  const snap = app.formSnapshot;
  return {
    dateOfBirth: snap?.dateOfBirth ?? applicant.dateOfBirth ?? '',
    gender: snap?.gender ?? applicant.gender ?? '',
    nationality: snap?.nationality ?? applicant.nationality ?? 'Bangladeshi',
    religion: snap?.religion ?? applicant.religion ?? '',
    bloodGroup: snap?.bloodGroup ?? applicant.bloodGroup ?? '',
    fatherName: snap?.fatherName ?? applicant.fatherName ?? applicant.guardianName ?? '',
    motherName: snap?.motherName ?? applicant.motherName ?? '',
    guardianPhone: snap?.guardianPhone ?? applicant.guardianPhone ?? '',
    guardianOccupation: snap?.guardianOccupation ?? applicant.guardianOccupation ?? '',
    presentAddress: snap?.presentAddress ?? applicant.presentAddress ?? applicant.address ?? '',
    permanentAddress: snap?.permanentAddress ?? applicant.permanentAddress ?? applicant.address ?? '',
    sameAsPresentAddress: snap?.sameAsPresentAddress ?? applicant.sameAsPresentAddress ?? false,
    district: snap?.district ?? applicant.district ?? '',
    quota:
      snap?.quota ??
      (applicant.quota && applicant.quota !== 'General' ? applicant.quota : 'None'),
  };
}

export function ApplicantApplicationPage() {
  const navigate = useNavigate();
  const toast = useToast();
  const mountedRef = useRef(true);

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [user, setUser] = useState<User | null>(null);
  const [cycle, setCycle] = useState<AdmissionCycle | null>(null);
  const [application, setApplication] = useState<Application | null>(null);
  const [program, setProgram] = useState<Program | null>(null);
  const [academicRecord, setAcademicRecord] = useState<AcademicRecord | null>(null);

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

      const applicant = await applicantProfileService.getApplicantByUserId(currentUser.id);
      if (!mountedRef.current) return;
      if (!applicant) {
        setLoadError('Applicant profile could not be loaded.');
        setLoading(false);
        return;
      }

      setUser(currentUser);
      setCycle(activeCycle);

      const [app, record] = await Promise.all([
        activeCycle
          ? applicationService.getMyApplication(applicant.id, activeCycle.id)
          : Promise.resolve(null),
        academicRecordService.getMyAcademicRecord(applicant.id),
      ]);
      if (!mountedRef.current) return;

      setAcademicRecord(record);
      setApplication(app);

      if (app) {
        const prog = await programService.getProgramById(app.programId);
        if (!mountedRef.current) return;
        setProgram(prog);
        setForm(initialFormFromData(app, applicant));
        setSavedAtLabel(formatTimeHHMM(app.updatedAt));
      }

      setHasUnsavedChanges(false);
      setLoading(false);
    } catch {
      if (mountedRef.current) {
        setLoadError('Unable to load application details.');
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    void loadPage();
  }, [loadPage]);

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
    if (!academicRecord || !program) {
      return { eligible: false, reasons: ['Academic record or program details missing.'] };
    }
    return evaluateEligibility(academicRecord, program);
  }, [academicRecord, program]);

  const profileValidationErrors = useMemo(
    () => validateApplicationFormFields(user?.fullName ?? '', form),
    [user?.fullName, form]
  );
  const isProfileComplete = Object.keys(profileValidationErrors).length === 0;

  const canSubmit =
    Boolean(application && application.status === 'DRAFT') &&
    cycleWindow.open &&
    eligibilityCheck.eligible &&
    isProfileComplete;

  const submitDisableReason = useMemo(() => {
    if (!cycleWindow.open) {
      return cycleWindow.reason ?? 'The admission cycle is closed.';
    }
    if (!eligibilityCheck.eligible) {
      return `You are no longer eligible for this unit: ${eligibilityCheck.reasons.join(' ')}`;
    }
    if (!isProfileComplete) {
      return 'Complete all required personal, guardian, address, and quota fields before submitting.';
    }
    return null;
  }, [cycleWindow.open, cycleWindow.reason, eligibilityCheck, isProfileComplete]);

  const handleOpenSubmitConfirm = async () => {
    setActionError(null);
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
    setSubmitting(true);
    setActionError(null);
    try {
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
            description="Save your SSC and HSC academic information and select an eligible unit before filling out your application."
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

  // Submitted or later status: read-only summary
  if (application.status !== 'DRAFT') {
    const nextAction = getNextAction(application, Boolean(academicRecord));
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
            Application Form
          </h1>
          <p className="text-xs font-medium text-cou-text-muted tabular-nums">
            Draft {application.applicationNo}
            {savedAtLabel ? ` · Saved at ${savedAtLabel}` : ''}
          </p>
        </div>
      </header>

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
