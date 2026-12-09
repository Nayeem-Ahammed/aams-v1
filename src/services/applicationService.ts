import { isApiMode } from '../config/dataSource';
import type {
  AcademicRecord,
  AdmissionCycle,
  Applicant,
  Application,
  ApplicationFormData,
  Document,
  Notification,
  Program,
  User,
} from '../data/types';
import {
  AAMS_STORAGE_KEYS,
  commitCollection,
  commitCollectionsAtomically,
  getCollection,
  initializeSeedData,
  simulatedDelay,
} from '../data/store';
import { ApiError, apiRequest } from '../lib/apiClient';
import { selectReusableDocumentsForApplication } from './documentService';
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

  const appQuery = application.id ? `?applicationId=${encodeURIComponent(application.id)}` : '';

  switch (application.status) {
    case 'DRAFT':
      return {
        label: 'Complete & Submit Application',
        to: `/applicant/application${appQuery}`,
        description: 'Complete your personal, guardian, and address information and submit.',
      };
    case 'SUBMITTED':
    case 'DOC_EXCEPTION':
    case 'DOCUMENTS_REJECTED':
      return {
        label: 'Upload Photo & Signature',
        to: `/applicant/documents${appQuery}`,
        description: 'Upload your 300×300 photo and 100×20 signature and submit.',
      };
    case 'DOCUMENTS_VERIFIED':
    case 'PAYMENT_PENDING':
    case 'PAYMENT_FAILED':
      return {
        label: 'Complete Fee Payment',
        to: `/applicant/payment${appQuery}`,
        description: 'Pay the application fee to confirm your admission test application.',
      };
    case 'CONFIRMED':
      return {
        label: 'View Admit Card',
        to: `/applicant/admit-card${appQuery}`,
        description: 'Admit card will be available soon.',
      };
    case 'ADMIT_CARD_ISSUED':
      return {
        label: 'Download your admit card',
        to: `/applicant/admit-card${appQuery}`,
        description: 'Download your admit card.',
      };
    case 'SEAT_ASSIGNED':
      return {
        label: 'View your seat plan',
        to: `/applicant/seat-plan${appQuery}`,
        description: 'View your seat plan.',
      };
    case 'RESULT_PUBLISHED':
      return {
        label: 'View your result',
        to: `/applicant/result${appQuery}`,
        description: 'View your result.',
      };
    default:
      return {
        label: 'View Application Status',
        to: `/applicant/status${appQuery}`,
        description: 'Track your current admission status.',
      };
  }
}

function buildInitialFormSnapshot(
  applicant: Applicant,
  priorApplications: Application[] = []
): ApplicationFormData {
  const latestPriorSnapshot = [...priorApplications]
    .filter((a) => Boolean(a.formSnapshot))
    .sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''))[0]?.formSnapshot;

  return {
    dateOfBirth: applicant.dateOfBirth || latestPriorSnapshot?.dateOfBirth || '',
    gender: applicant.gender || latestPriorSnapshot?.gender || '',
    nationality: applicant.nationality || latestPriorSnapshot?.nationality || 'Bangladeshi',
    religion: applicant.religion || latestPriorSnapshot?.religion || '',
    bloodGroup: applicant.bloodGroup || latestPriorSnapshot?.bloodGroup || '',
    fatherName:
      applicant.fatherName || applicant.guardianName || latestPriorSnapshot?.fatherName || '',
    motherName: applicant.motherName || latestPriorSnapshot?.motherName || '',
    guardianPhone: applicant.guardianPhone || latestPriorSnapshot?.guardianPhone || '',
    guardianOccupation:
      applicant.guardianOccupation || latestPriorSnapshot?.guardianOccupation || '',
    presentAddress:
      applicant.presentAddress ||
      applicant.address ||
      latestPriorSnapshot?.presentAddress ||
      '',
    permanentAddress:
      applicant.permanentAddress ||
      applicant.address ||
      latestPriorSnapshot?.permanentAddress ||
      '',
    sameAsPresentAddress:
      applicant.sameAsPresentAddress ?? latestPriorSnapshot?.sameAsPresentAddress ?? false,
    district: applicant.district || latestPriorSnapshot?.district || '',
    quota:
      applicant.quota && applicant.quota !== 'General'
        ? applicant.quota
        : latestPriorSnapshot?.quota || 'None',
  };
}

export interface CreateApplicationInput extends Partial<ApplicationFormData> {
  cycleId?: string;
  programId?: string;
  zone?: string;
  status?: Application['status'];
  formSnapshot?: ApplicationFormData;
  requireAcademicRecord?: boolean;
}

function resolveUnitProgram(
  programs: Program[],
  unitId: string,
  cycleId?: string
): Program | undefined {
  const normalized = unitId.trim().toUpperCase();
  const scoped = cycleId ? programs.filter((p) => p.cycleId === cycleId) : programs;
  return (
    scoped.find((p) => p.id === unitId) ??
    scoped.find((p) => p.unitCode.toUpperCase() === normalized) ??
    programs.find((p) => p.id === unitId) ??
    programs.find((p) => p.unitCode.toUpperCase() === normalized)
  );
}

function matchesApplicationUnit(
  app: Application,
  unitId: string,
  resolvedProgram?: Program
): boolean {
  const normalized = unitId.trim().toUpperCase();
  const appUnit = (app.unitId ?? app.programId).trim();
  if (appUnit === unitId || app.programId === unitId) {
    return true;
  }
  if (appUnit.toUpperCase() === normalized || app.programId.toUpperCase() === normalized) {
    return true;
  }
  if (resolvedProgram) {
    if (
      app.programId === resolvedProgram.id ||
      appUnit === resolvedProgram.id ||
      appUnit.toUpperCase() === resolvedProgram.unitCode.toUpperCase()
    ) {
      return true;
    }
  }
  return false;
}

function mergeApplicationFormData(
  base: ApplicationFormData,
  data?: CreateApplicationInput
): ApplicationFormData {
  if (data?.formSnapshot) {
    return data.formSnapshot;
  }
  if (!data) {
    return base;
  }
  return {
    dateOfBirth: data.dateOfBirth ?? base.dateOfBirth,
    gender: data.gender ?? base.gender,
    nationality: data.nationality ?? base.nationality,
    religion: data.religion ?? base.religion,
    bloodGroup: data.bloodGroup ?? base.bloodGroup,
    fatherName: data.fatherName ?? base.fatherName,
    motherName: data.motherName ?? base.motherName,
    guardianPhone: data.guardianPhone ?? base.guardianPhone,
    guardianOccupation: data.guardianOccupation ?? base.guardianOccupation,
    presentAddress: data.presentAddress ?? base.presentAddress,
    permanentAddress: data.permanentAddress ?? base.permanentAddress,
    sameAsPresentAddress: data.sameAsPresentAddress ?? base.sameAsPresentAddress,
    district: data.district ?? base.district,
    quota: data.quota ?? base.quota,
  };
}

export const applicationService = {
  async getApplicationsByApplicant(
    applicantId: string,
    cycleId?: string
  ): Promise<Application[]> {
    if (isApiMode()) {
      const query = cycleId ? `?cycleId=${encodeURIComponent(cycleId)}` : '';
      const res = await apiRequest<{ applications: Application[] }>(
        `/api/applicant/applications${query}`
      );
      return res.applications;
    }

    initializeSeedData();
    await simulatedDelay(80);
    assertApplicantOwnership(applicantId);
    const applications = getCollection<Application>(AAMS_STORAGE_KEYS.APPLICATIONS);
    return applications.filter(
      (app) => app.applicantId === applicantId && (!cycleId || app.cycleId === cycleId)
    );
  },

  async getApplicationByApplicantAndUnit(
    applicantId: string,
    unitId: string,
    cycleId?: string
  ): Promise<Application | null> {
    if (isApiMode()) {
      const queryParams = new URLSearchParams();
      if (cycleId) queryParams.set('cycleId', cycleId);
      const query = queryParams.toString() ? `?${queryParams.toString()}` : '';
      const [appsRes, programsRes] = await Promise.all([
        apiRequest<{ applications: Application[] }>(`/api/applicant/applications${query}`),
        apiRequest<{ programs: Program[] }>('/api/programs').catch(() => ({ programs: [] })),
      ]);
      const resolvedProgram = resolveUnitProgram(programsRes.programs, unitId, cycleId);
      return (
        appsRes.applications.find((app) =>
          matchesApplicationUnit(app, unitId, resolvedProgram)
        ) ?? null
      );
    }

    initializeSeedData();
    await simulatedDelay(60);
    assertApplicantOwnership(applicantId);
    const applications = getCollection<Application>(AAMS_STORAGE_KEYS.APPLICATIONS);
    const programs = getCollection<Program>(AAMS_STORAGE_KEYS.PROGRAMS);
    const resolvedProgram = resolveUnitProgram(programs, unitId, cycleId);

    return (
      applications.find(
        (app) =>
          app.applicantId === applicantId &&
          (!cycleId || app.cycleId === cycleId) &&
          matchesApplicationUnit(app, unitId, resolvedProgram)
      ) ?? null
    );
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

  async createApplication(
    applicantId: string,
    unitId: string,
    data: CreateApplicationInput = {}
  ): Promise<Application> {
    if (!unitId || !unitId.trim()) {
      throw new Error('Unit ID is required.');
    }

    if (isApiMode()) {
      const cyclesRes = !data.cycleId
        ? await apiRequest<{ cycles: AdmissionCycle[] }>('/api/cycles').catch(() => ({
            cycles: [],
          }))
        : null;
      const targetCycleId =
        data.cycleId ??
        cyclesRes?.cycles.find((c) => c.status === 'OPEN')?.id ??
        cyclesRes?.cycles[0]?.id ??
        'cyc_2026_2027';

      let targetProgramId = data.programId ?? unitId;
      const programsRes = await apiRequest<{ programs: Program[] }>(
        `/api/programs?cycleId=${encodeURIComponent(targetCycleId)}`
      ).catch(() => ({ programs: [] }));
      const resolvedProgram = resolveUnitProgram(programsRes.programs, unitId, targetCycleId);
      if (resolvedProgram) {
        targetProgramId = resolvedProgram.id;
      }

      const res = await apiRequest<{ application: Application }>(
        '/api/applicant/application/draft',
        {
          method: 'POST',
          body: JSON.stringify({
            cycleId: targetCycleId,
            programId: targetProgramId,
            zone: data.zone,
          }),
        }
      );
      return res.application;
    }

    initializeSeedData();
    await simulatedDelay(140);
    assertApplicantOwnership(applicantId);

    const cycles = getCollection<AdmissionCycle>(AAMS_STORAGE_KEYS.CYCLES);
    const cycle = data.cycleId
      ? cycles.find((c) => c.id === data.cycleId) ?? null
      : cycles.find((c) => c.status === 'OPEN') ?? cycles[0] ?? null;

    if (data.cycleId || cycle) {
      const windowCheck = isCycleOpenForApplication(cycle);
      if (!windowCheck.open || !cycle) {
        throw new Error(windowCheck.reason ?? 'Admission cycle is not open.');
      }
    }

    const programs = getCollection<Program>(AAMS_STORAGE_KEYS.PROGRAMS);
    const targetUnitOrProgramId = data.programId ?? unitId;
    const program = resolveUnitProgram(programs, targetUnitOrProgramId, cycle?.id);
    if (data.requireAcademicRecord && (!program || (cycle && program.cycleId !== cycle.id))) {
      throw new Error('Selected admission unit was not found in this cycle.');
    }

    const applications = getCollection<Application>(AAMS_STORAGE_KEYS.APPLICATIONS);
    const duplicate = applications.find(
      (app) =>
        app.applicantId === applicantId &&
        (!cycle || !app.cycleId || app.cycleId === cycle.id) &&
        matchesApplicationUnit(app, unitId, program)
    );
    if (duplicate) {
      throw new Error(
        `You have already applied to ${
          program ? `Unit ${program.unitCode} (${program.name})` : `unit ${unitId}`
        }. Only one application per unit is allowed.`
      );
    }

    const records = getCollection<AcademicRecord>(AAMS_STORAGE_KEYS.ACADEMIC_RECORDS);
    const academicRecord = records.find((r) => r.applicantId === applicantId);
    if (data.requireAcademicRecord && !academicRecord) {
      throw new Error('Please save your academic information before starting an application.');
    }

    if (academicRecord && program) {
      const eligibility = evaluateEligibility(academicRecord, program);
      if (!eligibility.eligible) {
        throw new Error(
          `You are not eligible for Unit ${program.unitCode}: ${eligibility.reasons.join(' ')}`
        );
      }
    }

    const applicants = getCollection<Applicant>(AAMS_STORAGE_KEYS.APPLICANTS);
    const applicant = applicants.find((a) => a.id === applicantId);
    if (data.requireAcademicRecord && !applicant) {
      throw new Error('Applicant record not found.');
    }

    const now = new Date().toISOString();
    const resolvedUnitId = program?.id ?? unitId;
    const resolvedProgramId = program?.id ?? data.programId ?? unitId;
    const priorApplicantApps = applications.filter((a) => a.applicantId === applicantId);
    const baseForm: ApplicationFormData = applicant
      ? buildInitialFormSnapshot(applicant, priorApplicantApps)
      : {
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
        };

    const newApplication: Application = {
      id: `app_${Date.now()}_${Math.random().toString(36).slice(2, 6)}_${Math.random()
        .toString(36)
        .slice(2, 4)}`,
      applicantId,
      cycleId: cycle?.id ?? data.cycleId ?? '',
      programId: resolvedProgramId,
      unitId: resolvedUnitId,
      zone: data.zone ?? '',
      applicationNo: cycle
        ? generateApplicationNo(applications, cycle)
        : `AAMS-${new Date().getFullYear()}-${String(applications.length + 1).padStart(6, '0')}`,
      status: data.status ?? 'DRAFT',
      eligibilityStatus: 'ELIGIBLE',
      formSnapshot: mergeApplicationFormData(baseForm, data),
      createdAt: now,
      updatedAt: now,
    };

    await commitCollection(AAMS_STORAGE_KEYS.APPLICATIONS, [...applications, newApplication]);
    return newApplication;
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

    return applicationService.createApplication(applicantId, programId, {
      cycleId,
      programId,
      requireAcademicRecord: true,
    });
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

    const conflictingUnitApp = applications.find(
      (a) =>
        a.id !== applicationId &&
        a.applicantId === existing.applicantId &&
        a.cycleId === existing.cycleId &&
        matchesApplicationUnit(a, programId, program)
    );
    if (conflictingUnitApp) {
      throw new Error(
        `You have already applied to Unit ${program.unitCode} (${program.name}).`
      );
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
      unitId: program.id,
      eligibilityStatus: 'ELIGIBLE',
      updatedAt: new Date().toISOString(),
    };

    await commitCollection(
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

    await commitCollectionsAtomically([
      {
        key: AAMS_STORAGE_KEYS.APPLICATIONS,
        value: applications.map((a) => (a.id === applicationId ? updatedApp : a)),
      },
      { key: AAMS_STORAGE_KEYS.APPLICANTS, value: updatedApplicants },
    ]);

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

    const existingDocs = getCollection<Document>(AAMS_STORAGE_KEYS.DOCUMENTS);
    const appDocs = existingDocs.filter((d) => d.applicationId === applicationId);
    const applicantDocs = existingDocs.filter((d) => d.applicantId === applicant.id);
    const autoAttachedDocs = selectReusableDocumentsForApplication(
      { ...existing, status: 'SUBMITTED' },
      appDocs,
      applicantDocs,
      now
    );

    const updatedApp: Application = {
      ...existing,
      status: 'SUBMITTED',
      eligibilityStatus: 'ELIGIBLE',
      formSnapshot: normalizedForm,
      documentsAutoAttached: autoAttachedDocs.length > 0 ? true : existing.documentsAutoAttached,
      submittedAt: now,
      updatedAt: now,
    };

    const nextApplications = applications.map((a) =>
      a.id === applicationId ? updatedApp : a
    );
    const nextDocuments =
      autoAttachedDocs.length > 0 ? [...existingDocs, ...autoAttachedDocs] : existingDocs;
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
      applicationId: updatedApp.id,
      title: 'Application submitted',
      message: `Your application ${updatedApp.applicationNo} for Unit ${program.unitCode} (${program.name}) has been submitted.`,
      isRead: false,
      createdAt: now,
    };
    const nextNotifications = [submittedNotification, ...existingNotifications];

    const writes: Array<{ key: string; value: unknown[] }> = [
      { key: AAMS_STORAGE_KEYS.APPLICATIONS, value: nextApplications },
      { key: AAMS_STORAGE_KEYS.APPLICANTS, value: nextApplicants },
      { key: AAMS_STORAGE_KEYS.NOTIFICATIONS, value: nextNotifications },
    ];
    if (autoAttachedDocs.length > 0) {
      writes.push({ key: AAMS_STORAGE_KEYS.DOCUMENTS, value: nextDocuments });
    }

    await commitCollectionsAtomically(writes);

    return updatedApp;
  },
};

export const getApplicationsByApplicant =
  applicationService.getApplicationsByApplicant.bind(applicationService);
export const getApplicationByApplicantAndUnit =
  applicationService.getApplicationByApplicantAndUnit.bind(applicationService);
export const createApplication =
  applicationService.createApplication.bind(applicationService);

