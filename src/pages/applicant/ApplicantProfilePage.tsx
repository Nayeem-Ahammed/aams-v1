import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  Camera,
  CheckCircle2,
  GraduationCap,
  Lock,
  Save,
  Trash2,
  UserCircle,
} from 'lucide-react';
import { isApiMode } from '../../config/dataSource';
import type {
  AcademicRecord,
  AdmissionCycle,
  Applicant,
  ApplicantVerificationRecord,
  Application,
  ApplicationFormData,
  User,
} from '../../data/types';
import { ApiError } from '../../lib/apiClient';
import {
  Alert,
  Breadcrumb,
  Button,
  Checkbox,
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
import { academicDatasetClientService } from '../../services/academicDatasetClientService';
import { academicRecordService } from '../../services/academicRecordService';
import { applicantProfileService } from '../../services/applicantProfileService';
import {
  applicationService,
  validateApplicationFormFields,
} from '../../services/applicationService';
import { authService } from '../../services/authService';
import { cycleService } from '../../services/cycleService';
import { documentService } from '../../services/documentService';
import { formatAcademicGroup } from '../../services/eligibilityEngine';
import { QUOTA_OPTIONS, validateFullName } from '../../services/validators';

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

const MAX_PROFILE_PHOTO_BYTES = 200 * 1024;
const ALLOWED_PHOTO_MIME_TYPES = new Set(['image/jpeg', 'image/png']);

function buildProfileForm(applicant: Applicant, application: Application | null): ApplicationFormData {
  const snap = application?.formSnapshot;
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

function formatDate(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Failed to read image file.'));
      }
    };
    reader.onerror = () => reject(new Error('Failed to read image file.'));
    reader.readAsDataURL(file);
  });
}

export function ApplicantProfilePage() {
  const toast = useToast();
  const mountedRef = useRef(true);
  const photoInputRef = useRef<HTMLInputElement | null>(null);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [user, setUser] = useState<User | null>(null);
  const [applicant, setApplicant] = useState<Applicant | null>(null);
  const [cycle, setCycle] = useState<AdmissionCycle | null>(null);
  const [application, setApplication] = useState<Application | null>(null);
  const [applications, setApplications] = useState<Application[]>([]);
  const [academicRecord, setAcademicRecord] = useState<AcademicRecord | null>(null);
  const [verification, setVerification] = useState<ApplicantVerificationRecord | null>(null);
  const [documentPhotoUrl, setDocumentPhotoUrl] = useState<string | null>(null);

  // Account identity state (Full Name + Profile Photo)
  const [fullNameInput, setFullNameInput] = useState('');
  const [photoDraftUrl, setPhotoDraftUrl] = useState<string | undefined>(undefined);
  const [identityError, setIdentityError] = useState<string | null>(null);
  const [nameFieldError, setNameFieldError] = useState<string | null>(null);
  const [savingIdentity, setSavingIdentity] = useState(false);

  // Personal / Guardian / Address / Quota form state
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
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const loadProfile = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [currentUser, activeCycle] = await Promise.all([
        authService.getCurrentUser(),
        cycleService.getActiveCycle(),
      ]);
      if (!mountedRef.current) return;
      if (!currentUser) {
        setError('Unable to load user session.');
        setLoading(false);
        return;
      }

      const applicantRecord = await applicantProfileService.getApplicantByUserId(currentUser.id);
      if (!mountedRef.current) return;
      if (!applicantRecord) {
        setError('Applicant profile could not be found.');
        setLoading(false);
        return;
      }

      const [apps, record, serverVerification] = await Promise.all([
        activeCycle
          ? applicationService.getApplicationsByApplicant(applicantRecord.id, activeCycle.id)
          : applicationService.getApplicationsByApplicant(applicantRecord.id),
        academicRecordService.getMyAcademicRecord(applicantRecord.id).catch(() => null),
        isApiMode()
          ? academicDatasetClientService.getMyVerification().catch(() => null)
          : Promise.resolve(null),
      ]);
      if (!mountedRef.current) return;
      const app = apps.find((a) => a.status !== 'DRAFT') ?? apps[0] ?? null;

      setUser(currentUser);
      setApplicant(applicantRecord);
      setCycle(activeCycle);
      setApplications(apps);
      setApplication(app);
      setAcademicRecord(record);
      setVerification(serverVerification);
      setFullNameInput(currentUser.fullName);
      setPhotoDraftUrl(applicantRecord.profilePhotoDataUrl);
      setForm(buildProfileForm(applicantRecord, app));

      if (app && app.status !== 'DRAFT') {
        try {
          const checklist = await documentService.getDocumentChecklist(app.id);
          const photo = checklist.find((item) => item.docType === 'PHOTO');
          if (mountedRef.current && photo?.document?.previewDataUrl) {
            setDocumentPhotoUrl(photo.document.previewDataUrl);
          }
        } catch {
          // Optional photo preview from uploaded application documents
        }
      }

      setLoading(false);
    } catch {
      if (mountedRef.current) {
        setError('Failed to load applicant profile.');
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    void loadProfile();
  }, [loadProfile]);

  const isEditPermitted = applications.every((a) => a.status === 'DRAFT');

  const handlePhotoFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setIdentityError(null);

    const mime = file.type.toLowerCase();
    if (!ALLOWED_PHOTO_MIME_TYPES.has(mime)) {
      setIdentityError('Please select a JPEG or PNG image file.');
      return;
    }

    if (file.size > MAX_PROFILE_PHOTO_BYTES) {
      setIdentityError('Profile photo must be 200 KB or smaller.');
      return;
    }

    try {
      const dataUrl = await readFileAsDataUrl(file);
      if (mountedRef.current) {
        setPhotoDraftUrl(dataUrl);
      }
    } catch (err) {
      if (mountedRef.current) {
        setIdentityError(err instanceof Error ? err.message : 'Unable to read image file.');
      }
    }
  };

  const handleSaveIdentity = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!applicant || !user) return;
    setIdentityError(null);

    const nameErr = validateFullName(fullNameInput);
    setNameFieldError(nameErr);
    if (nameErr) return;

    setSavingIdentity(true);
    try {
      const result = await applicantProfileService.saveAccountIdentity(applicant.id, {
        fullName: fullNameInput.trim(),
        profilePhotoDataUrl: photoDraftUrl ?? '',
      });
      if (!mountedRef.current) return;
      setUser(result.user);
      setApplicant(result.applicant);
      setFullNameInput(result.user.fullName);
      setPhotoDraftUrl(result.applicant.profilePhotoDataUrl);
      window.dispatchEvent(new Event('aams-profile-updated'));
      toast.success('Name and profile photo updated');
    } catch (err) {
      if (!mountedRef.current) return;
      if (err instanceof ApiError && err.fieldErrors?.fullName) {
        setNameFieldError(err.fieldErrors.fullName);
      }
      setIdentityError(err instanceof Error ? err.message : 'Unable to update name and photo.');
    } finally {
      if (mountedRef.current) setSavingIdentity(false);
    }
  };

  const updateField = <K extends keyof ApplicationFormData>(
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
    if (fieldErrors[key as string]) {
      setFieldErrors((prev) => {
        const copy = { ...prev };
        delete copy[key as string];
        return copy;
      });
    }
  };

  const handleSaveProfileDetails = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!applicant || !isEditPermitted) return;
    setSaveError(null);

    const errors = validateApplicationFormFields(user?.fullName ?? '', form);
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) {
      setSaveError('Please correct the highlighted fields before saving.');
      return;
    }

    setSaving(true);
    try {
      const updatedApplicant = await applicantProfileService.saveMyProfile(applicant.id, form);
      const draftApps = applications.filter((a) => a.status === 'DRAFT');
      if (draftApps.length > 0) {
        const updatedDrafts = await Promise.all(
          draftApps.map((draftApp) => applicationService.saveDraft(draftApp.id, form))
        );
        if (mountedRef.current) {
          const byId = new Map(updatedDrafts.map((d) => [d.id, d]));
          const nextApps = applications.map((a) => byId.get(a.id) ?? a);
          setApplications(nextApps);
          if (application && byId.has(application.id)) {
            setApplication(byId.get(application.id) ?? null);
          }
        }
      }
      if (!mountedRef.current) return;
      setApplicant(updatedApplicant);
      toast.success('Profile details updated successfully');
    } catch (err) {
      if (!mountedRef.current) return;
      if (err instanceof ApiError && err.fieldErrors) {
        setFieldErrors((prev) => ({ ...prev, ...err.fieldErrors }));
      }
      setSaveError(err instanceof Error ? err.message : 'Unable to save profile details.');
    } finally {
      if (mountedRef.current) setSaving(false);
    }
  };

  if (loading) {
    return <LoadingState rows={5} label="Loading your profile..." />;
  }

  if (error || !user || !applicant) {
    return (
      <ErrorState
        message={error ?? 'Profile unavailable.'}
        onRetry={() => void loadProfile()}
      />
    );
  }

  const applicantIdDisplay = application?.applicationNo ?? verification?.student_id ?? applicant.id;
  const activePhotoPreview = photoDraftUrl || documentPhotoUrl || null;

  const hasAcademicRecord = Boolean(academicRecord || verification);
  const sscRoll = academicRecord?.sscRoll ?? verification?.ssc.roll ?? '—';
  const sscBoard = academicRecord?.sscBoard ?? verification?.ssc.board_name ?? '—';
  const sscGpa = (academicRecord?.sscGpa ?? verification?.ssc.gpa)?.toFixed(2) ?? '—';
  const hscRoll = academicRecord?.hscRoll ?? verification?.hsc.roll ?? '—';
  const hscBoard = academicRecord?.hscBoard ?? verification?.hsc.board_name ?? '—';
  const hscGpa = (academicRecord?.hscGpa ?? verification?.hsc.gpa)?.toFixed(2) ?? '—';
  const hscGroup = academicRecord?.hscGroup ?? verification?.hscGroup;

  return (
    <div className="space-y-6">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-1">
          <Breadcrumb
            items={[
              { label: 'Applicant', to: '/applicant/dashboard' },
              { label: 'My Profile' },
            ]}
          />
          <h1 className="text-2xl font-bold tracking-tight text-cou-text-main">My Profile</h1>
          <p className="text-sm text-cou-text-muted">
            Update your name and profile photo, and review your academic and personal records.
          </p>
        </div>

        <Link
          to="/applicant/dashboard"
          className="inline-flex min-h-[40px] items-center justify-center rounded-[4px] border border-cou-border bg-white px-4 py-2 text-xs font-semibold text-cou-text-main hover:bg-cou-bg-page whitespace-nowrap shrink-0"
        >
          Back to Dashboard
        </Link>
      </header>

      {/* Account Overview + Editable Name & Profile Photo */}
      <section className="overflow-hidden rounded-[4px] border border-cou-border bg-white">
        <div className="cou-section-banner flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-white">Account Identity &amp; Profile Photo</h2>
          {application ? (
            <StatusBadge status={application.status} />
          ) : (
            <StatusBadge status="ACTIVE" />
          )}
        </div>

        <form onSubmit={(e) => void handleSaveIdentity(e)} noValidate className="p-5 space-y-5">
          {identityError && (
            <Alert variant="error" title="Profile Update Error" message={identityError} />
          )}

          <div className="flex flex-col gap-6 md:flex-row md:items-start">
            {/* Photo Preview & Upload Controls */}
            <div className="flex flex-col items-start gap-3 shrink-0">
              {activePhotoPreview ? (
                <img
                  src={activePhotoPreview}
                  alt={`${user.fullName} photograph`}
                  className="h-24 w-24 rounded-[4px] border border-cou-border object-cover"
                />
              ) : (
                <div className="flex h-24 w-24 items-center justify-center rounded-[4px] border border-cou-border bg-cou-bg-page text-cou-text-muted">
                  <UserCircle className="h-12 w-12" aria-hidden="true" />
                </div>
              )}

              <input
                ref={photoInputRef}
                type="file"
                accept="image/jpeg,image/png,.jpg,.jpeg,.png"
                onChange={(e) => void handlePhotoFileChange(e)}
                className="sr-only"
                aria-label="Upload profile photo"
              />

              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => photoInputRef.current?.click()}
                  className="!min-h-[36px] !px-3 !py-1.5 text-xs"
                >
                  <Camera className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Change Photo</span>
                </Button>

                {photoDraftUrl && (
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => setPhotoDraftUrl('')}
                    className="!min-h-[36px] !px-2.5 !py-1.5 text-xs text-cou-red"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Remove</span>
                  </Button>
                )}
              </div>
              <p className="text-[11px] text-cou-text-muted">JPEG or PNG, max 200 KB.</p>
            </div>

            {/* Editable Full Name + Account Meta */}
            <div className="flex-1 space-y-4 min-w-0">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <TextInput
                  label="Full Name"
                  required
                  value={fullNameInput}
                  onChange={(e) => {
                    setFullNameInput(e.target.value);
                    if (nameFieldError) setNameFieldError(null);
                  }}
                  error={nameFieldError ?? undefined}
                  hint="You can update your display name here."
                />
                <TextInput
                  label="Applicant ID"
                  readOnly
                  tabular
                  value={applicantIdDisplay}
                  hint={cycle ? `Session ${cycle.academicYear}` : 'Active admission session'}
                />
                <TextInput
                  label="Email Address"
                  readOnly
                  value={user.email}
                  hint={`Registered ${formatDate(user.createdAt)}`}
                />
                <TextInput label="Mobile Number" readOnly tabular value={user.phone} />
              </div>

              <div className="flex flex-wrap items-center justify-end gap-3 border-t border-cou-border pt-3">
                <Button type="submit" loading={savingIdentity}>
                  <Save className="h-4 w-4" aria-hidden="true" />
                  <span>{savingIdentity ? 'Saving...' : 'Save Name & Photo'}</span>
                </Button>
              </div>
            </div>
          </div>
        </form>
      </section>

      {/* Academic Record Section */}
      <section className="rounded-[4px] border border-cou-border bg-white">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-cou-border px-5 py-3.5">
          <div className="flex items-center gap-2">
            <GraduationCap className="h-4 w-4 text-cou-blue" aria-hidden="true" />
            <h2 className="text-base font-semibold text-cou-text-main">Academic Record</h2>
          </div>
          <Link
            to="/applicant/eligibility"
            className="inline-flex items-center gap-1 text-xs font-semibold text-cou-blue hover:underline whitespace-nowrap"
          >
            <span>Open Academic &amp; Eligibility Page</span>
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </div>

        <div className="p-5">
          {hasAcademicRecord ? (
            <div className="space-y-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="rounded-[4px] border border-cou-border bg-cou-bg-page/60 p-4">
                  <h3 className="mb-2 border-b border-cou-border pb-2 text-sm font-semibold text-cou-text-main">
                    SSC Record
                  </h3>
                  <dl>
                    <InfoRow label="Roll" value={sscRoll} />
                    <InfoRow label="Board" value={sscBoard} tabular={false} />
                    {academicRecord?.sscYear !== undefined && (
                      <InfoRow label="Passing Year" value={String(academicRecord.sscYear)} />
                    )}
                    {academicRecord?.sscGroup && (
                      <InfoRow
                        label="Group"
                        value={formatAcademicGroup(academicRecord.sscGroup)}
                        tabular={false}
                      />
                    )}
                    <InfoRow label="GPA" value={sscGpa} />
                  </dl>
                </div>

                <div className="rounded-[4px] border border-cou-border bg-cou-bg-page/60 p-4">
                  <h3 className="mb-2 border-b border-cou-border pb-2 text-sm font-semibold text-cou-text-main">
                    HSC Record
                  </h3>
                  <dl>
                    <InfoRow label="Roll" value={hscRoll} />
                    <InfoRow label="Board" value={hscBoard} tabular={false} />
                    {academicRecord?.hscYear !== undefined && (
                      <InfoRow label="Passing Year" value={String(academicRecord.hscYear)} />
                    )}
                    {hscGroup && (
                      <InfoRow label="Group" value={formatAcademicGroup(hscGroup)} tabular={false} />
                    )}
                    <InfoRow label="GPA" value={hscGpa} />
                  </dl>
                </div>
              </div>

              {verification && (
                <p className="text-xs text-cou-text-muted tabular-nums">
                  Verified Student ID:{' '}
                  <span className="font-semibold text-cou-text-main">{verification.student_id}</span>
                </p>
              )}
            </div>
          ) : (
            <EmptyState
              title="No academic record verified yet"
              description="Verify your SSC and HSC board, roll number, and GPA to view your academic record here."
              action={
                <Link
                  to="/applicant/eligibility"
                  className="inline-flex min-h-[40px] items-center gap-2 rounded-[4px] bg-cou-blue px-4 py-2 text-sm font-semibold text-white hover:bg-cou-blue-dark"
                >
                  <span>Verify Academic Record</span>
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>
              }
            />
          )}
        </div>
      </section>

      {!isEditPermitted ? (
        <Alert
          variant="info"
          title="Submitted Profile Snapshot Locked"
          message="Your personal, guardian, and address details are locked for submitted unit applications and automatically pre-fill any new unit applications (you can still adjust draft unit fields on the Application form or update your display name and profile photo above)."
        />
      ) : (
        <Alert
          variant="info"
          title="Admission Profile Editing Enabled"
          message="Update your personal, guardian, and address information below. Once saved, these profile details automatically pre-fill all unit applications."
        />
      )}

      {saveError && <Alert variant="error" title="Save Failed" message={saveError} />}

      {!isEditPermitted ? (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <section className="rounded-[4px] border border-cou-border bg-white p-5">
            <div className="mb-3 flex items-center justify-between border-b border-cou-border pb-3">
              <h3 className="text-base font-semibold text-cou-text-main">
                Personal &amp; Guardian Details
              </h3>
              <Lock className="h-4 w-4 text-cou-text-muted" aria-hidden="true" />
            </div>
            <dl>
              <InfoRow label="Date of Birth" value={form.dateOfBirth || '—'} />
              <InfoRow label="Gender" value={form.gender || '—'} tabular={false} />
              <InfoRow label="Nationality" value={form.nationality || '—'} tabular={false} />
              <InfoRow label="Religion" value={form.religion || '—'} tabular={false} />
              <InfoRow label="Blood Group" value={form.bloodGroup || '—'} tabular={false} />
              <InfoRow label="Father's Name" value={form.fatherName || '—'} tabular={false} />
              <InfoRow label="Mother's Name" value={form.motherName || '—'} tabular={false} />
              <InfoRow label="Guardian Phone" value={form.guardianPhone || '—'} />
            </dl>
          </section>

          <section className="rounded-[4px] border border-cou-border bg-white p-5">
            <div className="mb-3 flex items-center justify-between border-b border-cou-border pb-3">
              <h3 className="text-base font-semibold text-cou-text-main">
                Address &amp; Quota Details
              </h3>
              <CheckCircle2 className="h-4 w-4 text-cou-green" aria-hidden="true" />
            </div>
            <dl>
              <InfoRow label="Present Address" value={form.presentAddress || '—'} tabular={false} />
              <InfoRow label="Permanent Address" value={form.permanentAddress || '—'} tabular={false} />
              <InfoRow label="District" value={form.district || '—'} tabular={false} />
              <InfoRow label="Quota Category" value={form.quota || 'None'} tabular={false} />
              {application && (
                <InfoRow label="Application No" value={application.applicationNo} />
              )}
            </dl>
          </section>
        </div>
      ) : (
        <form onSubmit={(e) => void handleSaveProfileDetails(e)} noValidate className="space-y-6">
          <section className="rounded-[4px] border border-cou-border bg-white p-5 space-y-4">
            <h3 className="border-b border-cou-border pb-3 text-base font-semibold text-cou-text-main">
              Personal Information
            </h3>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
              <DateInput
                label="Date of Birth"
                required
                value={form.dateOfBirth}
                onChange={(e) => updateField('dateOfBirth', e.target.value)}
                error={fieldErrors.dateOfBirth}
              />
              <Select
                label="Gender"
                required
                placeholder="Select gender"
                value={form.gender}
                onChange={(e) => updateField('gender', e.target.value)}
                options={GENDER_OPTIONS}
                error={fieldErrors.gender}
              />
              <TextInput
                label="Nationality"
                required
                value={form.nationality}
                onChange={(e) => updateField('nationality', e.target.value)}
                error={fieldErrors.nationality}
              />
              <TextInput
                label="Religion (Optional)"
                value={form.religion ?? ''}
                onChange={(e) => updateField('religion', e.target.value)}
                error={fieldErrors.religion}
              />
              <Select
                label="Blood Group (Optional)"
                placeholder="Select blood group"
                value={form.bloodGroup ?? ''}
                onChange={(e) => updateField('bloodGroup', e.target.value)}
                options={BLOOD_GROUP_OPTIONS}
                error={fieldErrors.bloodGroup}
              />
            </div>
          </section>

          <section className="rounded-[4px] border border-cou-border bg-white p-5 space-y-4">
            <h3 className="border-b border-cou-border pb-3 text-base font-semibold text-cou-text-main">
              Guardian &amp; Contact Information
            </h3>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
              <TextInput
                label="Father's Name"
                required
                value={form.fatherName}
                onChange={(e) => updateField('fatherName', e.target.value)}
                error={fieldErrors.fatherName}
              />
              <TextInput
                label="Mother's Name"
                required
                value={form.motherName}
                onChange={(e) => updateField('motherName', e.target.value)}
                error={fieldErrors.motherName}
              />
              <TextInput
                label="Guardian Phone"
                required
                type="tel"
                inputMode="numeric"
                tabular
                value={form.guardianPhone}
                onChange={(e) => updateField('guardianPhone', e.target.value)}
                error={fieldErrors.guardianPhone}
                placeholder="01XXXXXXXXX"
              />
              <TextInput
                label="Guardian Occupation (Optional)"
                value={form.guardianOccupation ?? ''}
                onChange={(e) => updateField('guardianOccupation', e.target.value)}
                error={fieldErrors.guardianOccupation}
              />
            </div>
          </section>

          <section className="rounded-[4px] border border-cou-border bg-white p-5 space-y-4">
            <h3 className="border-b border-cou-border pb-3 text-base font-semibold text-cou-text-main">
              Address &amp; Quota
            </h3>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <TextArea
                label="Present Address"
                required
                value={form.presentAddress}
                onChange={(e) => updateField('presentAddress', e.target.value)}
                error={fieldErrors.presentAddress}
              />
              <div className="space-y-2">
                <TextArea
                  label="Permanent Address"
                  required
                  readOnly={Boolean(form.sameAsPresentAddress)}
                  value={form.sameAsPresentAddress ? form.presentAddress : form.permanentAddress}
                  onChange={(e) => updateField('permanentAddress', e.target.value)}
                  error={fieldErrors.permanentAddress}
                />
                <Checkbox
                  label="Same as present address"
                  checked={Boolean(form.sameAsPresentAddress)}
                  onChange={(e) => updateField('sameAsPresentAddress', e.target.checked)}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <TextInput
                label="District"
                required
                value={form.district}
                onChange={(e) => updateField('district', e.target.value)}
                error={fieldErrors.district}
              />
              <div>
                <RadioGroup
                  name="profile-quota"
                  label="Quota Category"
                  required
                  direction="horizontal"
                  value={form.quota}
                  onChange={(val) => updateField('quota', val)}
                  options={QUOTA_OPTIONS.map((q) => ({ value: q, label: q }))}
                  error={fieldErrors.quota}
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-3 border-t border-cou-border pt-4">
              <Button type="submit" loading={saving}>
                <Save className="h-4 w-4" aria-hidden="true" />
                <span>{saving ? 'Saving Profile...' : 'Save Profile Details'}</span>
              </Button>
            </div>
          </section>
        </form>
      )}
    </div>
  );
}
