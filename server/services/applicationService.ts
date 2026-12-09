import crypto from 'node:crypto';
import type {
  Applicant,
  Application,
  ApplicationFormData,
  Notification,
} from '../../src/data/types.ts';
import {
  generateApplicationNo,
  isCycleOpenForApplication,
  validateApplicationFormFields,
} from '../../src/services/applicationService.ts';
import type { AppEnv } from '../config/env.ts';
import type { AuthenticatedRequestUser } from '../middleware/auth.ts';
import type { ServerRepositories } from '../repositories/index.ts';
import { badRequest, conflict, forbidden, notFound } from '../utils/AppError.ts';
import { withTransactionLock } from '../utils/mutex.ts';
import { academicVerificationService } from './academicVerificationService.ts';
import { autoAttachSavedDocumentsOnServer } from './documentService.ts';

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

function normalizeFormSnapshot(formData: ApplicationFormData): ApplicationFormData {
  const presentAddress = formData.presentAddress ?? '';
  const sameAsPresentAddress = Boolean(formData.sameAsPresentAddress);
  return {
    dateOfBirth: formData.dateOfBirth ?? '',
    gender: formData.gender ?? '',
    nationality: formData.nationality ?? 'Bangladeshi',
    religion: formData.religion ?? '',
    bloodGroup: formData.bloodGroup ?? '',
    fatherName: formData.fatherName ?? '',
    motherName: formData.motherName ?? '',
    guardianPhone: formData.guardianPhone ?? '',
    guardianOccupation: formData.guardianOccupation ?? '',
    presentAddress,
    permanentAddress: sameAsPresentAddress ? presentAddress : (formData.permanentAddress ?? ''),
    sameAsPresentAddress,
    district: formData.district ?? '',
    quota: formData.quota ?? 'None',
  };
}

function applyFormToApplicant(
  applicant: Applicant,
  normalizedForm: ApplicationFormData
): Applicant {
  return {
    ...applicant,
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
      applicant.guardianName,
    presentAddress: normalizedForm.presentAddress,
    permanentAddress: normalizedForm.permanentAddress,
    sameAsPresentAddress: normalizedForm.sameAsPresentAddress,
    district: normalizedForm.district,
    address: normalizedForm.presentAddress.trim() || applicant.address,
    quota: normalizedForm.quota,
  };
}

export const serverApplicationService = {
  async getApplicationsByApplicant(
    repos: ServerRepositories,
    applicantId: string,
    cycleId?: string
  ): Promise<Application[]> {
    const applications = await repos.applications.find((app) => app.applicantId === applicantId);
    if (cycleId) {
      return applications.filter((app) => app.cycleId === cycleId);
    }
    return applications;
  },

  async getApplicationByApplicantAndUnit(
    repos: ServerRepositories,
    applicantId: string,
    unitId: string,
    cycleId?: string
  ): Promise<Application | null> {
    const applications = await repos.applications.find((app) => app.applicantId === applicantId);
    const programs = await repos.programs.list();
    const normalized = unitId.trim().toUpperCase();
    const scopedPrograms = cycleId ? programs.filter((p) => p.cycleId === cycleId) : programs;
    const resolvedProgram =
      scopedPrograms.find((p) => p.id === unitId) ??
      scopedPrograms.find((p) => p.unitCode.toUpperCase() === normalized);

    return (
      applications.find(
        (app) =>
          (!cycleId || app.cycleId === cycleId) &&
          ((app.unitId ?? app.programId) === unitId ||
            app.programId === unitId ||
            (resolvedProgram &&
              (app.programId === resolvedProgram.id ||
                app.unitId === resolvedProgram.id ||
                (app.unitId ?? '').toUpperCase() === resolvedProgram.unitCode.toUpperCase())))
      ) ?? null
    );
  },

  async getApplicationById(
    repos: ServerRepositories,
    applicationId: string,
    actor: AuthenticatedRequestUser
  ): Promise<Application | null> {
    const app = await repos.applications.getById(applicationId);
    if (!app) {
      return null;
    }
    if (actor.role !== 'ADMIN' && app.applicantId !== actor.applicantId) {
      throw forbidden('Access denied: you can only access your own application.');
    }
    return app;
  },

  async createApplication(
    repos: ServerRepositories,
    appEnv: AppEnv,
    applicantId: string,
    unitId: string,
    data: { cycleId?: string; zone?: string } = {}
  ): Promise<Application> {
    return this.createDraft(
      repos,
      appEnv,
      applicantId,
      data.cycleId ?? 'cyc_2026_2027',
      unitId,
      data.zone ?? ''
    );
  },

  async createDraft(
    repos: ServerRepositories,
    appEnv: AppEnv,
    applicantId: string,
    cycleId: string,
    programId: string,
    zone = ''
  ): Promise<Application> {
    return withTransactionLock([`application:applicant:${applicantId}`, 'applications:seq'], async () => {
      return repos.store.withSnapshotRollback(['applications'], async () => {
        const cycle = await repos.cycles.getById(cycleId);
        const windowCheck = isCycleOpenForApplication(cycle);
        if (!windowCheck.open || !cycle) {
          throw badRequest(
            windowCheck.reason ?? 'Admission cycle is not open.',
            'CYCLE_CLOSED'
          );
        }

        const programs = await repos.programs.list();
        const normalized = programId.trim().toUpperCase();
        const program =
          programs.find((p) => p.id === programId && p.cycleId === cycleId) ??
          programs.find(
            (p) => p.cycleId === cycleId && p.unitCode.toUpperCase() === normalized
          );
        if (!program || program.cycleId !== cycleId) {
          throw notFound('Selected admission unit was not found in this cycle.');
        }

        const allApps = await repos.applications.list();
        const duplicate = allApps.find(
          (app) =>
            app.applicantId === applicantId &&
            app.cycleId === cycleId &&
            (app.programId === program.id ||
              app.unitId === program.id ||
              (app.unitId ?? '').toUpperCase() === program.unitCode.toUpperCase())
        );
        if (duplicate) {
          throw conflict(
            `You have already applied to Unit ${program.unitCode} (${program.name}). Only one application per unit is allowed.`,
            'DUPLICATE_APPLICATION'
          );
        }

        const evaluation = await academicVerificationService.evaluateEligibilityForApplicant(
          repos,
          appEnv,
          applicantId,
          { cycleId }
        );
        const unitEval = evaluation.results.find((r) => r.program.id === program.id);
        if (!unitEval || !unitEval.eligible) {
          throw badRequest(
            `You are not eligible for Unit ${program.unitCode}: ${(
              unitEval?.reasons ?? ['Eligibility requirements not met.']
            ).join(' ')}`,
            'INELIGIBLE'
          );
        }

        const applicant = await repos.applicants.getById(applicantId);
        if (!applicant) {
          throw notFound('Applicant record not found.');
        }

        const now = new Date().toISOString();
        const priorApplicantApps = allApps.filter((a) => a.applicantId === applicantId);
        const newApplication: Application = {
          id: `app_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`,
          applicantId,
          cycleId,
          programId: program.id,
          unitId: program.id,
          zone,
          applicationNo: generateApplicationNo(allApps, cycle),
          status: 'DRAFT',
          eligibilityStatus: 'ELIGIBLE',
          formSnapshot: buildInitialFormSnapshot(applicant, priorApplicantApps),
          createdAt: now,
          updatedAt: now,
        };

        return repos.applications.insert(newApplication);
      });
    });
  },

  async changeDraftProgram(
    repos: ServerRepositories,
    appEnv: AppEnv,
    applicationId: string,
    applicantId: string,
    programId: string
  ): Promise<Application> {
    return withTransactionLock(`application:${applicationId}`, async () => {
      const existing = await repos.applications.getById(applicationId);
      if (!existing) {
        throw notFound('Application not found.');
      }
      if (existing.applicantId !== applicantId) {
        throw forbidden('Access denied: you can only modify your own application.');
      }
      if (existing.status !== 'DRAFT') {
        throw conflict('Unit cannot be changed after application submission.');
      }

      const cycle = await repos.cycles.getById(existing.cycleId);
      const windowCheck = isCycleOpenForApplication(cycle);
      if (!windowCheck.open) {
        throw badRequest(
          windowCheck.reason ?? 'Admission cycle is not open.',
          'CYCLE_CLOSED'
        );
      }

      const program = await repos.programs.getById(programId);
      if (!program || program.cycleId !== existing.cycleId) {
        throw notFound('Selected admission unit was not found in this cycle.');
      }

      const applicantApps = await repos.applications.find(
        (a) => a.applicantId === applicantId && a.cycleId === existing.cycleId
      );
      const conflictingApp = applicantApps.find(
        (a) =>
          a.id !== applicationId &&
          (a.programId === programId ||
            a.unitId === programId ||
            (a.unitId ?? '').toUpperCase() === program.unitCode.toUpperCase())
      );
      if (conflictingApp) {
        throw conflict(
          `You have already applied to Unit ${program.unitCode} (${program.name}).`,
          'DUPLICATE_APPLICATION'
        );
      }

      const evaluation = await academicVerificationService.evaluateEligibilityForApplicant(
        repos,
        appEnv,
        applicantId,
        { cycleId: existing.cycleId }
      );
      const unitEval = evaluation.results.find((r) => r.program.id === programId);
      if (!unitEval || !unitEval.eligible) {
        throw badRequest(
          `You are not eligible for Unit ${program.unitCode}: ${(
            unitEval?.reasons ?? ['Eligibility requirements not met.']
          ).join(' ')}`,
          'INELIGIBLE'
        );
      }

      return repos.applications.update(applicationId, {
        programId,
        unitId: program.id,
        eligibilityStatus: 'ELIGIBLE',
        updatedAt: new Date().toISOString(),
      });
    });
  },

  async saveDraft(
    repos: ServerRepositories,
    applicationId: string,
    applicantId: string,
    formData: ApplicationFormData
  ): Promise<Application> {
    return withTransactionLock(`application:${applicationId}`, async () => {
      return repos.store.withSnapshotRollback(['applications', 'applicants'], async () => {
        const existing = await repos.applications.getById(applicationId);
        if (!existing) {
          throw notFound('Application not found.');
        }
        if (existing.applicantId !== applicantId) {
          throw forbidden('Access denied: you can only edit your own application.');
        }
        if (existing.status !== 'DRAFT') {
          throw conflict('Application cannot be edited after submission.');
        }

        const normalizedForm = normalizeFormSnapshot(formData);
        const now = new Date().toISOString();

        const updatedApp = await repos.applications.update(applicationId, {
          formSnapshot: normalizedForm,
          updatedAt: now,
        });

        const applicant = await repos.applicants.getById(existing.applicantId);
        if (applicant) {
          await repos.applicants.update(
            applicant.id,
            applyFormToApplicant(applicant, normalizedForm)
          );
        }

        return updatedApp;
      });
    });
  },

  async submitApplication(
    repos: ServerRepositories,
    appEnv: AppEnv,
    applicationId: string,
    applicantId: string
  ): Promise<Application> {
    return withTransactionLock(`application:${applicationId}`, async () => {
      return repos.store.withSnapshotRollback(
        ['applications', 'applicants', 'documents', 'notifications'],
        async () => {
          const existing = await repos.applications.getById(applicationId);
          if (!existing) {
            throw notFound('Application not found.');
          }
          if (existing.applicantId !== applicantId) {
            throw forbidden('Access denied: you can only submit your own application.');
          }
          if (existing.status !== 'DRAFT') {
            throw conflict('This application has already been submitted.');
          }

          const cycle = await repos.cycles.getById(existing.cycleId);
          const windowCheck = isCycleOpenForApplication(cycle);
          if (!windowCheck.open) {
            throw badRequest(
              windowCheck.reason ?? 'Admission cycle is not open.',
              'CYCLE_CLOSED'
            );
          }

          const program = await repos.programs.getById(existing.cycleId ? existing.programId : '');
          if (!program || program.cycleId !== existing.cycleId) {
            throw notFound('Selected admission unit was not found.');
          }

          const evaluation = await academicVerificationService.evaluateEligibilityForApplicant(
            repos,
            appEnv,
            applicantId,
            { cycleId: existing.cycleId }
          );
          const unitEval = evaluation.results.find((r) => r.program.id === existing.programId);
          if (!unitEval || !unitEval.eligible) {
            throw badRequest(
              `You are no longer eligible for Unit ${program.unitCode}: ${(
                unitEval?.reasons ?? ['Eligibility requirements not met.']
              ).join(' ')}`,
              'INELIGIBLE'
            );
          }

          const applicant = await repos.applicants.getById(existing.applicantId);
          if (!applicant) {
            throw notFound('Applicant profile not found.');
          }

          const user = await repos.users.getById(applicant.userId);
          if (!user) {
            throw notFound('Applicant account not found.');
          }

          const form = existing.formSnapshot ?? buildInitialFormSnapshot(applicant);
          const validationErrors = validateApplicationFormFields(user.fullName, form);
          const firstError = Object.values(validationErrors)[0];
          if (firstError) {
            throw badRequest(
              `Application form is incomplete: ${firstError}`,
              'VALIDATION_ERROR',
              validationErrors
            );
          }

          const now = new Date().toISOString();
          const normalizedForm = normalizeFormSnapshot(form);

          let updatedApp = await repos.applications.update(applicationId, {
            status: 'SUBMITTED',
            eligibilityStatus: 'ELIGIBLE',
            formSnapshot: normalizedForm,
            submittedAt: now,
            updatedAt: now,
          });

          await repos.applicants.update(
            applicant.id,
            applyFormToApplicant(applicant, normalizedForm)
          );

          await autoAttachSavedDocumentsOnServer(repos, appEnv, updatedApp);
          updatedApp = (await repos.applications.getById(applicationId)) ?? updatedApp;

          const submittedNotification: Notification = {
            id: `notif_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`,
            userId: user.id,
            applicationId: updatedApp.id,
            title: 'Application submitted',
            message: `Your application ${updatedApp.applicationNo} for Unit ${program.unitCode} (${program.name}) has been submitted.`,
            isRead: false,
            createdAt: now,
          };
          await repos.notifications.insert(submittedNotification);

          return updatedApp;
        }
      );
    });
  },
};
