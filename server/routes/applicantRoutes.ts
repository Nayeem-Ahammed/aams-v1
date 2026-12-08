import { Router } from 'express';
import { z } from 'zod';
import type { Applicant } from '../../src/data/types.ts';
import {
  QUOTA_OPTIONS,
  validateDateOfBirth,
  validateGuardianPhone,
  validateTextLength,
} from '../../src/services/validators.ts';
import type { AppEnv } from '../config/env.ts';
import { createRequireAuth } from '../middleware/auth.ts';
import { requireRole } from '../middleware/role.ts';
import { validateBody } from '../middleware/validateRequest.ts';
import { toPublicUser, type ServerRepositories } from '../repositories/index.ts';
import { serverAdmitCardService } from '../services/admitCardService.ts';
import { serverResultService } from '../services/resultService.ts';
import { serverSeatPlanService } from '../services/seatPlanService.ts';
import { notFound, unauthorized } from '../utils/AppError.ts';

const ALLOWED_QUOTAS = new Set<string>(['General', ...QUOTA_OPTIONS]);

const updateProfileSchema = z
  .object({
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
      if (!applicantId) {
        throw notFound('Applicant profile not found.');
      }

      const data = req.body as z.infer<typeof updateProfileSchema>;
      const updated = await repos.applicants.update(applicantId, (existing: Applicant) => {
        const presentAddress = data.presentAddress ?? existing.presentAddress;
        const sameAsPresentAddress =
          data.sameAsPresentAddress ?? existing.sameAsPresentAddress;

        return {
          ...existing,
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

      res.json({ applicant: updated });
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
      const view = await serverAdmitCardService.getMyAdmitCard(repos, applicantId);
      res.json(view);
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
      const view = await serverSeatPlanService.getMySeatPlan(repos, applicantId);
      res.json(view);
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
      const view = await serverResultService.getMyResult(repos, applicantId);
      res.json(view);
    } catch (error) {
      next(error);
    }
  });

  return router;
}
