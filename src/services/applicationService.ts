import { isApiMode } from '../config/dataSource';
import type {
  AcademicRecord,
  AdmissionCycle,
  Applicant,
  Application,
  ApplicationFormData,
  Notification,
  Program,
  User,
} from '../data/types';
import {
  AAMS_STORAGE_KEYS,
  getCollection,
  getStorageItem,
  initializeSeedData,
  removeStorageItem,
  setCollection,
  setStorageItem,
  simulatedDelay,
} from '../data/store';
import { ApiError, apiRequest } from '../lib/apiClient';
import { evaluateEligibility } from './eligibilityEngine';
import {
  assertAdminOrNoApplicantRestriction,
  assertApplicantOwnership,
  assertApplicationOwnership,
} from './ownership';
import {
  validateDateOfBirth,
  validateFullName,
  validateGuardianPhone,
  validateTextLength,
} from './validators';

export interface NextActionGuide {
  label: string;
  to: string;
  description: string;
}

export function getTodayIsoDate(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function isCycleOpenForApplication(
  cycle: AdmissionCycle | null,
  todayIso = getTodayIsoDate()
): { open: boolean; reason?: string } {
  if (!cycle) {
    return { open: false, reason: 'No active admission cycle found.' };
  }
  if (cycle.status !== 'OPEN') {
    return {
      open: false,
      reason: `Admission cycle ${cycle.name} is currently ${cycle.status.toLowerCase()}.`,
    };
  }
  if (todayIso < cycle.applicationStart) {
    return {
      open: false,
      reason: `Applications open on ${cycle.applicationStart}.`,
    };
  }
  if (todayIso > cycle.applicationEnd) {
    return {
      open: false,
      reason: `The application deadline (${cycle.applicationEnd}) has passed.`,
    };
  }
  return { open: true };
}

export function generateApplicationNo(
  existingApplications: Application[],
  cycle: AdmissionCycle
): string {
  const yearMatch = cycle.applicationStart.match(/^(\d{4})/) ?? cycle.academicYear.match(/^(\d{4})/);
  const year = yearMatch ? yearMatch[1] : String(new Date().getFullYear());
  const prefix = `AAMS-${year}-`;

  let maxSeq = 0;
  for (const app of existingApplications) {
    if (app.applicationNo.startsWith(prefix)) {
      const seqPart = Number.parseInt(app.applicationNo.slice(prefix.length), 10);
      if (!Number.isNaN(seqPart) && seqPart > maxSeq) {
        maxSeq = seqPart;
      }
    }
  }

  let nextSeq = maxSeq + 1;
  let candidate = `${prefix}${String(nextSeq).padStart(6, '0')}`;
  const used = new Set(existingApplications.map((a) => a.applicationNo));
  while (used.has(candidate)) {
    nextSeq += 1;
    candidate = `${prefix}${String(nextSeq).padStart(6, '0')}`;
  }
  return candidate;
}

export function validateApplicationFormFields(
  fullName: string,
  form: ApplicationFormData
): Record<string, string> {
  const errors: Record<string, string> = {};

  const nameErr = validateFullName(fullName);
  if (nameErr) errors.fullName = nameErr;

  const dobErr = validateDateOfBirth(form.dateOfBirth, 15);
  if (dobErr) errors.dateOfBirth = dobErr;

  if (!form.gender.trim()) {
    errors.gender = 'Gender is required.';
  }

  const natErr = validateTextLength(form.nationality, {
    label: 'Nationality',
    required: true,
    min: 2,
    max: 60,
  });
  if (natErr) errors.nationality = natErr;

  const religionErr = validateTextLength(form.religion ?? '', {
    label: 'Religion',
    required: false,
    max: 40,
  });
  if (religionErr) errors.religion = religionErr;

  const bloodErr = validateTextLength(form.bloodGroup ?? '', {
    label: 'Blood group',
    required: false,
    max: 10,
  });
  if (bloodErr) errors.bloodGroup = bloodErr;

  const fatherErr = validateTextLength(form.fatherName, {
    label: "Father's name",
    required: true,
    min: 3,
    max: 100,
  });
  if (fatherErr) errors.fatherName = fatherErr;

  const motherErr = validateTextLength(form.motherName, {
    label: "Mother's name",
    required: true,
    min: 3,
    max: 100,
  });
  if (motherErr) errors.motherName = motherErr;

  const phoneErr = validateGuardianPhone(form.guardianPhone);
  if (phoneErr) errors.guardianPhone = phoneErr;

  const occErr = validateTextLength(form.guardianOccupation ?? '', {
    label: 'Guardian occupation',
    required: false,
    max: 80,
  });
  if (occErr) errors.guardianOccupation = occErr;

  const presentErr = validateTextLength(form.presentAddress, {
    label: 'Present address',
    required: true,
    min: 5,
    max: 250,
  });
  if (presentErr) errors.presentAddress = presentErr;

  const effectivePermanent = form.sameAsPresentAddress
    ? form.presentAddress
    : form.permanentAddress;
  const permErr = validateTextLength(effectivePermanent, {
    label: 'Permanent address',
    required: true,
    min: 5,
    max: 250,
  });
  if (permErr) errors.permanentAddress = permErr;

  const districtErr = validateTextLength(form.district, {
    label: 'District',
    required: true,
    min: 2,
    max: 60,
  });
  if (districtErr) errors.district = districtErr;

  if (!form.quota.trim()) {
    errors.quota = 'Quota selection is required.';
  }

  return errors;
}

export function getNextAction(
  application: Application | null,
  hasAcademicRecord: boolean
): NextActionGuide {
  if (!hasAcademicRecord) {
    return {
      label: 'Check Eligibility',
      to: '/applicant/eligibility',
      description: 'Save your SSC and HSC academic details to evaluate unit eligibility.',
    };
  }
  if (!application) {
    return {
      label: 'Select Unit & Apply',
      to: '/applicant/eligibility',
      description: 'Choose one eligible admission unit and start your application.',
    };
  }

  switch (application.status) {
    case 'DRAFT':
      return {
        label: 'Complete & Submit Application',
        to: '/applicant/application',
        description: 'Complete your personal, guardian, and address information and submit.',
      };
    case 'SUBMITTED':
    case 'DOC_EXCEPTION':
    case 'DOCUMENTS_REJECTED':
      return {
        label: 'Upload Photo & Signature',
        to: '/applicant/documents',
        description: 'Upload your 300×300 photo and 20×100 signature and submit.',
      };
    case 'DOCUMENTS_VERIFIED':
    case 'PAYMENT_PENDING':
    case 'PAYMENT_FAILED':
      return {
        label: 'Complete Fee Payment',
        to: '/applicant/payment',
        description: 'Pay the application fee to confirm your admission test application.',
      };
    case 'CONFIRMED':
      return {
        label: 'View Admit Card',
        to: '/applicant/admit-card',
        description: 'Admit card will be available soon.',
      };
    case 'ADMIT_CARD_ISSUED':
      return {
        label: 'Download your admit card',
        to: '/applicant/admit-card',
        description: 'Download your admit card.',
      };
    case 'SEAT_ASSIGNED':
      return {
        label: 'View your seat plan',
        to: '/applicant/seat-plan',
        description: 'View your seat plan.',
      };
    case 'RESULT_PUBLISHED':
      return {
        label: 'View your result',
        to: '/applicant/result',
        description: 'View your result.',
      };
    default:
      return {
        label: 'View Application Status',
        to: '/applicant/status',
        description: 'Track your current admission status.',
      };
  }
}

function buildInitialFormSnapshot(applicant: Applicant): ApplicationFormData {
  return {
    dateOfBirth: applicant.dateOfBirth || '',
    gender: applicant.gender || '',
    nationality: applicant.nationality || 'Bangladeshi',
    religion: applicant.religion || '',
    bloodGroup: applicant.bloodGroup || '',
    fatherName: applicant.fatherName || applicant.guardianName || '',
    motherName: applicant.motherName || '',
    guardianPhone: applicant.guardianPhone || '',
    guardianOccupation: applicant.guardianOccupation || '',
    presentAddress: applicant.presentAddress || applicant.address || '',
    permanentAddress: applicant.permanentAddress || applicant.address || '',
    sameAsPresentAddress: applicant.sameAsPresentAddress ?? false,
    district: applicant.district || '',
    quota: applicant.quota && applicant.quota !== 'General' ? applicant.quota : 'None',
  };
}

export const applicationService = {
  async getMyApplication(applicantId: string, cycleId?: string): Promise<Application | null> {
    if (isApiMode()) {
      const query = cycleId ? `?cycleId=${encodeURIComponent(cycleId)}` : '';
      const res = await apiRequest<{ application: Application | null }>(
        `/api/applicant/application${query}`
      );
      return res.application;
    }

    initializeSeedData();
    await simulatedDelay(80);
    assertApplicantOwnership(applicantId);
    const applications = getCollection<Application>(AAMS_STORAGE_KEYS.APPLICATIONS);
    if (cycleId) {
      return (
        applications.find(
          (app) => app.applicantId === applicantId && app.cycleId === cycleId
        ) ?? null
      );
    }
    return applications.find((app) => app.applicantId === applicantId) ?? null;
  },

  async getApplicationById(applicationId: string): Promise<Application | null> {
    if (isApiMode()) {
      try {
        const res = await apiRequest<{ application: Application }>(
          `/api/applicant/applications/${encodeURIComponent(applicationId)}`
        );
        return res.application;
      } catch (err) {
        if (err instanceof ApiError && err.status === 404) {
          return null;
        }
        throw err;
      }
    }

    initializeSeedData();
    await simulatedDelay(60);
    assertApplicationOwnership(applicationId);
    const applications = getCollection<Application>(AAMS_STORAGE_KEYS.APPLICATIONS);
    return applications.find((app) => app.id === applicationId) ?? null;
  },

  async getApplicationsByCycle(cycleId: string): Promise<Application[]> {
    initializeSeedData();
    await simulatedDelay(70);
    assertAdminOrNoApplicantRestriction();
    const applications = getCollection<Application>(AAMS_STORAGE_KEYS.APPLICATIONS);
    return applications.filter((app) => app.cycleId === cycleId);
  },

  async createDraft(
    applicantId: string,
    cycleId: string,
    programId: string
  ): Promise<Application> {
    if (isApiMode()) {
      const res = await apiRequest<{ application: Application }>(
        '/api/applicant/application/draft',
        {
          method: 'POST',
          body: JSON.stringify({ cycleId, programId }),
        }
      );
      return res.application;
    }

    initializeSeedData();
    await simulatedDelay(140);
    assertApplicantOwnership(applicantId);

    const cycles = getCollection<AdmissionCycle>(AAMS_STORAGE_KEYS.CYCLES);
    const cycle = cycles.find((c) => c.id === cycleId) ?? null;
    const windowCheck = isCycleOpenForApplication(cycle);
    if (!windowCheck.open || !cycle) {
      throw new Error(windowCheck.reason ?? 'Admission cycle is not open.');
    }

    const applications = getCollection<Application>(AAMS_STORAGE_KEYS.APPLICATIONS);
    const duplicate = applications.find(
      (app) => app.applicantId === applicantId && app.cycleId === cycleId
    );
    if (duplicate) {
      throw new Error(
        'You already have an application for this admission cycle (one application per applicant per cycle).'
      );
    }

    const programs = getCollection<Program>(AAMS_STORAGE_KEYS.PROGRAMS);
    const program = programs.find((p) => p.id === programId && p.cycleId === cycleId);
    if (!program) {
      throw new Error('Selected admission unit was not found in this cycle.');
    }

    const records = getCollection<AcademicRecord>(AAMS_STORAGE_KEYS.ACADEMIC_RECORDS);
    const academicRecord = records.find((r) => r.applicantId === applicantId);
    if (!academicRecord) {
      throw new Error('Please save your academic information before starting an application.');
    }

    const eligibility = evaluateEligibility(academicRecord, program);
    if (!eligibility.eligible) {
      throw new Error(
        `You are not eligible for Unit ${program.unitCode}: ${eligibility.reasons.join(' ')}`
      );
    }

    const applicants = getCollection<Applicant>(AAMS_STORAGE_KEYS.APPLICANTS);
    const applicant = applicants.find((a) => a.id === applicantId);
    if (!applicant) {
      throw new Error('Applicant record not found.');
    }

    const now = new Date().toISOString();
    const newApplication: Application = {
      id: `app_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      applicantId,
      cycleId,
      programId,
      applicationNo: generateApplicationNo(applications, cycle),
      status: 'DRAFT',
      eligibilityStatus: 'ELIGIBLE',
      formSnapshot: buildInitialFormSnapshot(applicant),
      updatedAt: now,
    };

    setCollection(AAMS_STORAGE_KEYS.APPLICATIONS, [...applications, newApplication]);
    return newApplication;
  },

  async changeDraftProgram(applicationId: string, programId: string): Promise<Application> {
    if (isApiMode()) {
      const res = await apiRequest<{ application: Application }>(
        `/api/applicant/application/${encodeURIComponent(applicationId)}/program`,
        {
          method: 'PATCH',
          body: JSON.stringify({ programId }),
        }
      );
      return res.application;
    }

    initializeSeedData();
    await simulatedDelay(120);
    assertApplicationOwnership(applicationId);

    const applications = getCollection<Application>(AAMS_STORAGE_KEYS.APPLICATIONS);
    const existing = applications.find((a) => a.id === applicationId);
    if (!existing) {
      throw new Error('Application not found.');
    }
    if (existing.status !== 'DRAFT') {
      throw new Error('Unit cannot be changed after application submission.');
    }

    const cycles = getCollection<AdmissionCycle>(AAMS_STORAGE_KEYS.CYCLES);
    const cycle = cycles.find((c) => c.id === existing.cycleId) ?? null;
    const windowCheck = isCycleOpenForApplication(cycle);
    if (!windowCheck.open) {
      throw new Error(windowCheck.reason ?? 'Admission cycle is not open.');
    }

    const programs = getCollection<Program>(AAMS_STORAGE_KEYS.PROGRAMS);
    const program = programs.find(
      (p) => p.id === programId && p.cycleId === existing.cycleId
    );
    if (!program) {
      throw new Error('Selected admission unit was not found in this cycle.');
    }

    const records = getCollection<AcademicRecord>(AAMS_STORAGE_KEYS.ACADEMIC_RECORDS);
    const academicRecord = records.find((r) => r.applicantId === existing.applicantId);
    if (!academicRecord) {
      throw new Error('Academic record not found.');
    }

    const eligibility = evaluateEligibility(academicRecord, program);
    if (!eligibility.eligible) {
      throw new Error(
        `You are not eligible for Unit ${program.unitCode}: ${eligibility.reasons.join(' ')}`
      );
    }

    const updated: Application = {
      ...existing,
      programId,
      eligibilityStatus: 'ELIGIBLE',
      updatedAt: new Date().toISOString(),
    };

    setCollection(
      AAMS_STORAGE_KEYS.APPLICATIONS,
      applications.map((a) => (a.id === applicationId ? updated : a))
    );
    return updated;
  },

  async saveDraft(
    applicationId: string,
    formData: ApplicationFormData
  ): Promise<Application> {
    if (isApiMode()) {
      const res = await apiRequest<{ application: Application }>(
        `/api/applicant/application/${encodeURIComponent(applicationId)}/draft`,
        {
          method: 'PUT',
          body: JSON.stringify(formData),
        }
      );
      return res.application;
    }

    initializeSeedData();
    await simulatedDelay(90);
    assertApplicationOwnership(applicationId);

    const applications = getCollection<Application>(AAMS_STORAGE_KEYS.APPLICATIONS);
    const existing = applications.find((a) => a.id === applicationId);
    if (!existing) {
      throw new Error('Application not found.');
    }
    if (existing.status !== 'DRAFT') {
      throw new Error('Application cannot be edited after submission.');
    }

    const normalizedForm: ApplicationFormData = {
      ...formData,
      permanentAddress: formData.sameAsPresentAddress
        ? formData.presentAddress
        : formData.permanentAddress,
    };

    const updatedApp: Application = {
      ...existing,
      formSnapshot: normalizedForm,
      updatedAt: new Date().toISOString(),
    };

    const applicants = getCollection<Applicant>(AAMS_STORAGE_KEYS.APPLICANTS);
    const updatedApplicants = applicants.map((appProfile) =>
      appProfile.id === existing.applicantId
        ? {
            ...appProfile,
            dateOfBirth: normalizedForm.dateOfBirth,
            gender: normalizedForm.gender,
            nationality: normalizedForm.nationality,
            religion: normalizedForm.religion,
            bloodGroup: normalizedForm.bloodGroup,
            fatherName: normalizedForm.fatherName,
            motherName: normalizedForm.motherName,
            guardianPhone: normalizedForm.guardianPhone,
            guardianOccupation: normalizedForm.guardianOccupation,
            guardianName:
              normalizedForm.fatherName.trim() ||
              normalizedForm.motherName.trim() ||
              appProfile.guardianName,
            presentAddress: normalizedForm.presentAddress,
            permanentAddress: normalizedForm.permanentAddress,
            sameAsPresentAddress: normalizedForm.sameAsPresentAddress,
            district: normalizedForm.district,
            address: normalizedForm.presentAddress.trim() || appProfile.address,
            quota: normalizedForm.quota,
          }
        : appProfile
    );

    setCollection(
      AAMS_STORAGE_KEYS.APPLICATIONS,
      applications.map((a) => (a.id === applicationId ? updatedApp : a))
    );
    setCollection(AAMS_STORAGE_KEYS.APPLICANTS, updatedApplicants);

    return updatedApp;
  },

  async submitApplication(applicationId: string): Promise<Application> {
    if (isApiMode()) {
      const res = await apiRequest<{ application: Application }>(
        `/api/applicant/application/${encodeURIComponent(applicationId)}/submit`,
        {
          method: 'POST',
          body: JSON.stringify({}),
        }
      );
      return res.application;
    }

    initializeSeedData();
    await simulatedDelay(180);
    assertApplicationOwnership(applicationId);

    const applications = getCollection<Application>(AAMS_STORAGE_KEYS.APPLICATIONS);
    const existing = applications.find((a) => a.id === applicationId);
    if (!existing) {
      throw new Error('Application not found.');
    }
    if (existing.status !== 'DRAFT') {
      throw new Error('This application has already been submitted.');
    }

    const cycles = getCollection<AdmissionCycle>(AAMS_STORAGE_KEYS.CYCLES);
    const cycle = cycles.find((c) => c.id === existing.cycleId) ?? null;
    const windowCheck = isCycleOpenForApplication(cycle);
    if (!windowCheck.open) {
      throw new Error(windowCheck.reason ?? 'Admission cycle is not open.');
    }

    const programs = getCollection<Program>(AAMS_STORAGE_KEYS.PROGRAMS);
    const program = programs.find(
      (p) => p.id === existing.programId && p.cycleId === existing.cycleId
    );
    if (!program) {
      throw new Error('Selected admission unit was not found.');
    }

    const records = getCollection<AcademicRecord>(AAMS_STORAGE_KEYS.ACADEMIC_RECORDS);
    const academicRecord = records.find((r) => r.applicantId === existing.applicantId);
    if (!academicRecord) {
      throw new Error('Academic record is missing. Complete eligibility check first.');
    }

    const eligibility = evaluateEligibility(academicRecord, program);
    if (!eligibility.eligible) {
      throw new Error(
        `You are no longer eligible for Unit ${program.unitCode}: ${eligibility.reasons.join(' ')}`
      );
    }

    const applicants = getCollection<Applicant>(AAMS_STORAGE_KEYS.APPLICANTS);
    const applicant = applicants.find((a) => a.id === existing.applicantId);
    if (!applicant) {
      throw new Error('Applicant profile not found.');
    }

    const users = getCollection<User>(AAMS_STORAGE_KEYS.USERS);
    const user = users.find((u) => u.id === applicant.userId);
    if (!user) {
      throw new Error('Applicant account not found.');
    }

    const form = existing.formSnapshot ?? buildInitialFormSnapshot(applicant);
    const validationErrors = validateApplicationFormFields(user.fullName, form);
    const firstError = Object.values(validationErrors)[0];
    if (firstError) {
      throw new Error(`Application form is incomplete: ${firstError}`);
    }

    const now = new Date().toISOString();
    const normalizedForm: ApplicationFormData = {
      ...form,
      permanentAddress: form.sameAsPresentAddress ? form.presentAddress : form.permanentAddress,
    };

    const updatedApp: Application = {
      ...existing,
      status: 'SUBMITTED',
      eligibilityStatus: 'ELIGIBLE',
      formSnapshot: normalizedForm,
      submittedAt: now,
      updatedAt: now,
    };

    const nextApplications = applications.map((a) =>
      a.id === applicationId ? updatedApp : a
    );
    const nextApplicants = applicants.map((a) =>
      a.id === applicant.id
        ? {
            ...a,
            dateOfBirth: normalizedForm.dateOfBirth,
            gender: normalizedForm.gender,
            nationality: normalizedForm.nationality,
            religion: normalizedForm.religion,
            bloodGroup: normalizedForm.bloodGroup,
            fatherName: normalizedForm.fatherName,
            motherName: normalizedForm.motherName,
            guardianPhone: normalizedForm.guardianPhone,
            guardianOccupation: normalizedForm.guardianOccupation,
            guardianName:
              normalizedForm.fatherName.trim() ||
              normalizedForm.motherName.trim() ||
              a.guardianName,
            presentAddress: normalizedForm.presentAddress,
            permanentAddress: normalizedForm.permanentAddress,
            sameAsPresentAddress: normalizedForm.sameAsPresentAddress,
            district: normalizedForm.district,
            address: normalizedForm.presentAddress.trim() || a.address,
            quota: normalizedForm.quota,
          }
        : a
    );

    const existingNotifications = getCollection<Notification>(AAMS_STORAGE_KEYS.NOTIFICATIONS);
    const submittedNotification: Notification = {
      id: `notif_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      userId: user.id,
      title: 'Application submitted',
      message: `Your application ${updatedApp.applicationNo} for Unit ${program.unitCode} (${program.name}) has been submitted.`,
      isRead: false,
      createdAt: now,
    };
    const nextNotifications = [submittedNotification, ...existingNotifications];

    // Atomic localStorage commit with rollback on failure
    const prevAppsRaw = getStorageItem(AAMS_STORAGE_KEYS.APPLICATIONS);
    const prevApplicantsRaw = getStorageItem(AAMS_STORAGE_KEYS.APPLICANTS);
    const prevNotificationsRaw = getStorageItem(AAMS_STORAGE_KEYS.NOTIFICATIONS);

    try {
      setCollection(AAMS_STORAGE_KEYS.APPLICATIONS, nextApplications);
      setCollection(AAMS_STORAGE_KEYS.APPLICANTS, nextApplicants);
      setCollection(AAMS_STORAGE_KEYS.NOTIFICATIONS, nextNotifications);
    } catch (err) {
      if (prevAppsRaw !== null) setStorageItem(AAMS_STORAGE_KEYS.APPLICATIONS, prevAppsRaw);
      else removeStorageItem(AAMS_STORAGE_KEYS.APPLICATIONS);

      if (prevApplicantsRaw !== null) {
        setStorageItem(AAMS_STORAGE_KEYS.APPLICANTS, prevApplicantsRaw);
      } else {
        removeStorageItem(AAMS_STORAGE_KEYS.APPLICANTS);
      }

      if (prevNotificationsRaw !== null) {
        setStorageItem(AAMS_STORAGE_KEYS.NOTIFICATIONS, prevNotificationsRaw);
      } else {
        removeStorageItem(AAMS_STORAGE_KEYS.NOTIFICATIONS);
      }
      throw err;
    }

    return updatedApp;
  },
};
