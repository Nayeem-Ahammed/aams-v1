import { Router } from 'express';
import { z } from 'zod';
import type { Applicant, ApplicationFormData, User } from '../../src/data/types.ts';
import {
  QUOTA_OPTIONS,
  validateDateOfBirth,
  validateFullName,
  validateGuardianPhone,
  validateTextLength,
} from '../../src/services/validators.ts';
import type { AppEnv } from '../config/env.ts';
import { createRequireAuth } from '../middleware/auth.ts';
import { requireRole } from '../middleware/role.ts';
import { validateBody } from '../middleware/validateRequest.ts';
import { toPublicUser, type ServerRepositories } from '../repositories/index.ts';
import { academicVerificationService } from '../services/academicVerificationService.ts';
import { serverAdmitCardService } from '../services/admitCardService.ts';
import { serverApplicationService } from '../services/applicationService.ts';
import { serverResultService } from '../services/resultService.ts';
import { serverSeatPlanService } from '../services/seatPlanService.ts';
import { notFound, unauthorized } from '../utils/AppError.ts';

const ALLOWED_QUOTAS = new Set<string>(['General', ...QUOTA_OPTIONS]);

const verifyAcademicSchema = z
  .object({
    sscBoard: z.string().trim().min(1, 'SSC board is required.'),
    sscRoll: z.string().trim().min(1, 'SSC roll number is required.'),
    sscGpa: z.number({ error: 'SSC GPA must be a valid number between 0.00 and 5.00.' }),
    hscBoard: z.string().trim().min(1, 'HSC board is required.'),
    hscRoll: z.string().trim().min(1, 'HSC roll number is required.'),
    hscGpa: z.number({ error: 'HSC GPA must be a valid number between 0.00 and 5.00.' }),
    hscGroup: z.enum(['SCIENCE', 'HUMANITIES', 'BUSINESS']).optional(),
  })
  .strict();

const evaluateEligibilitySchema = z
  .object({
    cycleId: z.string().trim().min(1).optional(),
    hscGroup: z.enum(['SCIENCE', 'HUMANITIES', 'BUSINESS']).optional(),
  })
  .strict()
  .optional()
  .default({});

const createDraftSchema = z
  .object({
    cycleId: z.string().trim().min(1, 'Admission cycle ID is required.'),
    programId: z.string().trim().min(1, 'Admission unit ID is required.'),
    zone: z.string().trim().max(120).optional(),
  })
  .strict();

const changeDraftProgramSchema = z
  .object({
    programId: z.string().trim().min(1, 'Admission unit ID is required.'),
  })
  .strict();

const saveDraftFormSchema = z
  .object({
    dateOfBirth: z.string().max(40).optional().default(''),
    gender: z.string().max(40).optional().default(''),
    nationality: z.string().max(80).optional().default(''),
    religion: z.string().max(60).optional().default(''),
    bloodGroup: z.string().max(20).optional().default(''),
    fatherName: z.string().max(120).optional().default(''),
    motherName: z.string().max(120).optional().default(''),
    guardianPhone: z.string().max(30).optional().default(''),
    guardianOccupation: z.string().max(100).optional().default(''),
    presentAddress: z.string().max(300).optional().default(''),
    permanentAddress: z.string().max(300).optional().default(''),
    sameAsPresentAddress: z.boolean().optional().default(false),
    district: z.string().max(80).optional().default(''),
    quota: z.string().max(60).optional().default('None'),
  })
  .strict();

const emptySubmitSchema = z.object({}).strict().optional().default({});

const PROFILE_PHOTO_DATA_URL_REGEX = /^data:image\/(jpeg|jpg|png);base64,[A-Za-z0-9+/=]+$/;
const MAX_PROFILE_PHOTO_DATA_URL_LENGTH = 350_000;

const updateProfileSchema = z
  .object({
    fullName: z.string().optional(),
    profilePhotoDataUrl: z.string().optional(),
    dateOfBirth: z.string().optional(),
    gender: z.string().optional(),
    nationality: z.string().optional(),
    religion: z.string().optional(),
    bloodGroup: z.string().optional(),
    fatherName: z.string().optional(),
    motherName: z.string().optional(),
    guardianPhone: z.string().optional(),
    guardianOccupation: z.string().optional(),
    presentAddress: z.string().optional(),
    permanentAddress: z.string().optional(),
    sameAsPresentAddress: z.boolean().optional(),
    district: z.string().optional(),
    quota: z.string().optional(),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (data.fullName !== undefined) {
      const err = validateFullName(data.fullName);
      if (err) ctx.addIssue({ code: 'custom', path: ['fullName'], message: err });
    }
    if (data.profilePhotoDataUrl !== undefined && data.profilePhotoDataUrl !== '') {
      if (
        data.profilePhotoDataUrl.length > MAX_PROFILE_PHOTO_DATA_URL_LENGTH ||
        !PROFILE_PHOTO_DATA_URL_REGEX.test(data.profilePhotoDataUrl)
      ) {
        ctx.addIssue({
          code: 'custom',
          path: ['profilePhotoDataUrl'],
          message: 'Profile photo must be a valid JPEG or PNG image under 250 KB.',
        });
      }
    }
    if (data.dateOfBirth !== undefined) {
      const err = validateDateOfBirth(data.dateOfBirth);
      if (err) ctx.addIssue({ code: 'custom', path: ['dateOfBirth'], message: err });
    }
    if (data.gender !== undefined) {
      const err = validateTextLength(data.gender, {
        label: 'Gender',
        required: true,
        min: 2,
        max: 30,
      });
      if (err) ctx.addIssue({ code: 'custom', path: ['gender'], message: err });
    }
    if (data.nationality !== undefined) {
      const err = validateTextLength(data.nationality, {
        label: 'Nationality',
        required: true,
        min: 2,
        max: 60,
      });
      if (err) ctx.addIssue({ code: 'custom', path: ['nationality'], message: err });
    }
    if (data.fatherName !== undefined) {
      const err = validateTextLength(data.fatherName, {
        label: "Father's name",
        required: true,
        min: 2,
        max: 100,
      });
      if (err) ctx.addIssue({ code: 'custom', path: ['fatherName'], message: err });
    }
    if (data.motherName !== undefined) {
      const err = validateTextLength(data.motherName, {
        label: "Mother's name",
        required: true,
        min: 2,
        max: 100,
      });
      if (err) ctx.addIssue({ code: 'custom', path: ['motherName'], message: err });
    }
    if (data.guardianPhone !== undefined) {
      const err = validateGuardianPhone(data.guardianPhone);
      if (err) ctx.addIssue({ code: 'custom', path: ['guardianPhone'], message: err });
    }
    if (data.presentAddress !== undefined) {
      const err = validateTextLength(data.presentAddress, {
        label: 'Present address',
        required: true,
        min: 5,
        max: 250,
      });
      if (err) ctx.addIssue({ code: 'custom', path: ['presentAddress'], message: err });
    }
    if (data.permanentAddress !== undefined && !data.sameAsPresentAddress) {
      const err = validateTextLength(data.permanentAddress, {
        label: 'Permanent address',
        required: true,
        min: 5,
        max: 250,
      });
      if (err) ctx.addIssue({ code: 'custom', path: ['permanentAddress'], message: err });
    }
    if (data.district !== undefined) {
      const err = validateTextLength(data.district, {
        label: 'District',
        required: true,
        min: 2,
        max: 60,
      });
      if (err) ctx.addIssue({ code: 'custom', path: ['district'], message: err });
    }
    if (data.quota !== undefined && !ALLOWED_QUOTAS.has(data.quota)) {
      ctx.addIssue({
        code: 'custom',
        path: ['quota'],
        message: 'Select a valid quota option.',
      });
    }
  });

export function createApplicantRouter(repos: ServerRepositories, appEnv: AppEnv): Router {
  const router = Router();
  const requireAuth = createRequireAuth(repos, appEnv);

  router.use(requireAuth, requireRole('APPLICANT'));

  router.get('/profile', (req, res, next) => {
    if (!req.currentApplicant || !req.currentUser) {
      next(notFound('Applicant profile not found.'));
      return;
    }
    res.json({
      user: toPublicUser(req.currentUser),
      applicant: req.currentApplicant,
    });
  });

  router.put('/profile', validateBody(updateProfileSchema), async (req, res, next) => {
    try {
      const applicantId = req.user?.applicantId;
      const userId = req.user?.id;
      if (!applicantId || !userId || !req.currentUser) {
        throw notFound('Applicant profile not found.');
      }

      const data = req.body as z.infer<typeof updateProfileSchema>;

      let updatedUser = req.currentUser;
      if (data.fullName !== undefined) {
        const trimmedName = data.fullName.trim();
        updatedUser = await repos.users.update(userId, (existing: User) => ({
          ...existing,
          fullName: trimmedName,
        }));
      }

      const updated = await repos.applicants.update(applicantId, (existing: Applicant) => {
        const presentAddress = data.presentAddress ?? existing.presentAddress;
        const sameAsPresentAddress =
          data.sameAsPresentAddress ?? existing.sameAsPresentAddress;
        const nextProfilePhoto =
          data.profilePhotoDataUrl === undefined
            ? existing.profilePhotoDataUrl
            : data.profilePhotoDataUrl === ''
              ? undefined
              : data.profilePhotoDataUrl;

        return {
          ...existing,
          profilePhotoDataUrl: nextProfilePhoto,
          dateOfBirth: data.dateOfBirth ?? existing.dateOfBirth,
          gender: data.gender ?? existing.gender,
          nationality: data.nationality ?? existing.nationality,
          religion: data.religion ?? existing.religion,
          bloodGroup: data.bloodGroup ?? existing.bloodGroup,
          fatherName: data.fatherName ?? existing.fatherName,
          motherName: data.motherName ?? existing.motherName,
          guardianPhone: data.guardianPhone ?? existing.guardianPhone,
          guardianOccupation: data.guardianOccupation ?? existing.guardianOccupation,
          guardianName:
            data.fatherName?.trim() || data.motherName?.trim() || existing.guardianName,
          presentAddress,
          permanentAddress: sameAsPresentAddress
            ? (presentAddress ?? existing.permanentAddress)
            : (data.permanentAddress ?? existing.permanentAddress),
          sameAsPresentAddress,
          district: data.district ?? existing.district,
          address: data.presentAddress?.trim() || existing.address,
          quota: data.quota ?? existing.quota,
        };
      });

      res.json({ user: toPublicUser(updatedUser), applicant: updated });
    } catch (error) {
      next(error);
    }
  });

  router.get('/admit-card', async (req, res, next) => {
    try {
      res.set('Cache-Control', 'no-store');
      const applicantId = req.user?.applicantId;
      if (!applicantId) {
        throw unauthorized('Applicant profile not found.');
      }
      const applicationId =
        typeof req.query.applicationId === 'string' && req.query.applicationId.trim()
          ? req.query.applicationId.trim()
          : undefined;
      const view = await serverAdmitCardService.getMyAdmitCard(
        repos,
        applicantId,
        applicationId
      );
      res.json(view);
    } catch (error) {
      next(error);
    }
  });

  router.get('/admit-cards', async (req, res, next) => {
    try {
      res.set('Cache-Control', 'no-store');
      const applicantId = req.user?.applicantId;
      if (!applicantId) {
        throw unauthorized('Applicant profile not found.');
      }
      const admitCards = await serverAdmitCardService.getMyAdmitCards(repos, applicantId);
      res.json({ admitCards });
    } catch (error) {
      next(error);
    }
  });

  router.get('/seat-plan', async (req, res, next) => {
    try {
      res.set('Cache-Control', 'no-store');
      const applicantId = req.user?.applicantId;
      if (!applicantId) {
        throw unauthorized('Applicant profile not found.');
      }
      const applicationId =
        typeof req.query.applicationId === 'string' && req.query.applicationId.trim()
          ? req.query.applicationId.trim()
          : undefined;
      const view = await serverSeatPlanService.getMySeatPlan(
        repos,
        applicantId,
        applicationId
      );
      res.json(view);
    } catch (error) {
      next(error);
    }
  });

  router.get('/seat-plans', async (req, res, next) => {
    try {
      res.set('Cache-Control', 'no-store');
      const applicantId = req.user?.applicantId;
      if (!applicantId) {
        throw unauthorized('Applicant profile not found.');
      }
      const seatPlans = await serverSeatPlanService.getMySeatPlans(repos, applicantId);
      res.json({ seatPlans });
    } catch (error) {
      next(error);
    }
  });

  router.get('/result', async (req, res, next) => {
    try {
      res.set('Cache-Control', 'no-store');
      const applicantId = req.user?.applicantId;
      if (!applicantId) {
        throw unauthorized('Applicant profile not found.');
      }
      const applicationId =
        typeof req.query.applicationId === 'string' && req.query.applicationId.trim()
          ? req.query.applicationId.trim()
          : undefined;
      const view = await serverResultService.getMyResult(
        repos,
        applicantId,
        applicationId
      );
      res.json(view);
    } catch (error) {
      next(error);
    }
  });

  router.get('/results', async (req, res, next) => {
    try {
      res.set('Cache-Control', 'no-store');
      const applicantId = req.user?.applicantId;
      if (!applicantId) {
        throw unauthorized('Applicant profile not found.');
      }
      const results = await serverResultService.getMyResults(repos, applicantId);
      res.json({ results });
    } catch (error) {
      next(error);
    }
  });

  router.get('/academic-verification', async (req, res, next) => {
    try {
      res.set('Cache-Control', 'no-store');
      const applicantId = req.user?.applicantId;
      if (!applicantId) {
        throw unauthorized('Applicant profile not found.');
      }
      const verification = await academicVerificationService.getMyVerification(
        repos,
        applicantId
      );
      res.json({ verification });
    } catch (error) {
      next(error);
    }
  });

  router.post(
    '/academic-verification/verify',
    validateBody(verifyAcademicSchema),
    async (req, res, next) => {
      try {
        const applicantId = req.user?.applicantId;
        if (!applicantId) {
          throw unauthorized('Applicant profile not found.');
        }
        const body = req.body as z.infer<typeof verifyAcademicSchema>;
        const result = await academicVerificationService.verifyAcademicDetails(
          repos,
          appEnv,
          applicantId,
          body
        );
        res.json(result);
      } catch (error) {
        next(error);
      }
    }
  );

  router.post(
    '/eligibility/evaluate',
    validateBody(evaluateEligibilitySchema),
    async (req, res, next) => {
      try {
        res.set('Cache-Control', 'no-store');
        const applicantId = req.user?.applicantId;
        if (!applicantId) {
          throw unauthorized('Applicant profile not found.');
        }
        const body = (req.body ?? {}) as z.infer<typeof evaluateEligibilitySchema>;
        const evaluation = await academicVerificationService.evaluateEligibilityForApplicant(
          repos,
          appEnv,
          applicantId,
          {
            cycleId: body.cycleId,
            hscGroup: body.hscGroup,
          }
        );
        res.json(evaluation);
      } catch (error) {
        next(error);
      }
    }
  );

  router.get('/applications', async (req, res, next) => {
    try {
      res.set('Cache-Control', 'no-store');
      const applicantId = req.user?.applicantId;
      if (!applicantId) {
        throw unauthorized('Applicant profile not found.');
      }
      const cycleId =
        typeof req.query.cycleId === 'string' && req.query.cycleId.trim()
          ? req.query.cycleId.trim()
          : undefined;
      const applications = await serverApplicationService.getApplicationsByApplicant(
        repos,
        applicantId,
        cycleId
      );
      res.json({ applications });
    } catch (error) {
      next(error);
    }
  });

  router.get('/application', async (req, res, next) => {
    try {
      res.set('Cache-Control', 'no-store');
      const applicantId = req.user?.applicantId;
      if (!applicantId) {
        throw unauthorized('Applicant profile not found.');
      }
      const cycleId =
        typeof req.query.cycleId === 'string' && req.query.cycleId.trim()
          ? req.query.cycleId.trim()
          : undefined;
      const applications = await serverApplicationService.getApplicationsByApplicant(
        repos,
        applicantId,
        cycleId
      );
      res.json({ application: applications[0] ?? null });
    } catch (error) {
      next(error);
    }
  });

  router.get('/applications/:id', async (req, res, next) => {
    try {
      res.set('Cache-Control', 'no-store');
      if (!req.user) {
        throw unauthorized('Authentication required.');
      }
      const application = await serverApplicationService.getApplicationById(
        repos,
        String(req.params.id),
        req.user
      );
      if (!application) {
        throw notFound('Application not found.');
      }
      res.json({ application });
    } catch (error) {
      next(error);
    }
  });

  router.post(
    '/application/draft',
    validateBody(createDraftSchema),
    async (req, res, next) => {
      try {
        const applicantId = req.user?.applicantId;
        if (!applicantId) {
          throw unauthorized('Applicant profile not found.');
        }
        const { cycleId, programId, zone } = req.body as z.infer<typeof createDraftSchema>;
        const application = await serverApplicationService.createDraft(
          repos,
          appEnv,
          applicantId,
          cycleId,
          programId,
          zone ?? ''
        );
        res.status(201).json({ application });
      } catch (error) {
        next(error);
      }
    }
  );

  router.patch(
    '/application/:id/program',
    validateBody(changeDraftProgramSchema),
    async (req, res, next) => {
      try {
        const applicantId = req.user?.applicantId;
        if (!applicantId) {
          throw unauthorized('Applicant profile not found.');
        }
        const { programId } = req.body as z.infer<typeof changeDraftProgramSchema>;
        const application = await serverApplicationService.changeDraftProgram(
          repos,
          appEnv,
          String(req.params.id),
          applicantId,
          programId
        );
        res.json({ application });
      } catch (error) {
        next(error);
      }
    }
  );

  router.put(
    '/application/:id/draft',
    validateBody(saveDraftFormSchema),
    async (req, res, next) => {
      try {
        const applicantId = req.user?.applicantId;
        if (!applicantId) {
          throw unauthorized('Applicant profile not found.');
        }
        const formData = req.body as ApplicationFormData;
        const application = await serverApplicationService.saveDraft(
          repos,
          String(req.params.id),
          applicantId,
          formData
        );
        res.json({ application });
      } catch (error) {
        next(error);
      }
    }
  );

  router.post(
    '/application/:id/submit',
    validateBody(emptySubmitSchema),
    async (req, res, next) => {
      try {
        const applicantId = req.user?.applicantId;
        if (!applicantId) {
          throw unauthorized('Applicant profile not found.');
        }
        const application = await serverApplicationService.submitApplication(
          repos,
          appEnv,
          String(req.params.id),
          applicantId
        );
        res.json({ application });
      } catch (error) {
        next(error);
      }
    }
  );

  return router;
}
