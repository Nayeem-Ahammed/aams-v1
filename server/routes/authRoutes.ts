import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { Router } from 'express';
import { z } from 'zod';
import type { Applicant, User } from '../../src/data/types.ts';
import {
  validateEmail,
  validateFullName,
  validatePassword,
  validatePhone,
} from '../../src/services/validators.ts';
import type { AppEnv } from '../config/env.ts';
import {
  clearAuthCookie,
  createRequireAuth,
  getCsrfCookieOptions,
  setAuthCookies,
  signAuthJwt,
} from '../middleware/auth.ts';
import { createSignedCsrfToken, verifySignedCsrfToken } from '../middleware/csrf.ts';
import { createAuthRateLimiters } from '../middleware/rateLimit.ts';
import { validateBody } from '../middleware/validateRequest.ts';
import { toPublicUser, type ServerRepositories } from '../repositories/index.ts';
import { AppError, conflict, unauthorized } from '../utils/AppError.ts';
import { withTransactionLock } from '../utils/mutex.ts';

const registerSchema = z
  .object({
    fullName: z.string(),
    email: z.string(),
    phone: z.string(),
    password: z.string(),
  })
  .strict()
  .superRefine((data, ctx) => {
    const nameErr = validateFullName(data.fullName);
    if (nameErr) ctx.addIssue({ code: 'custom', path: ['fullName'], message: nameErr });

    const emailErr = validateEmail(data.email);
    if (emailErr) ctx.addIssue({ code: 'custom', path: ['email'], message: emailErr });

    const phoneErr = validatePhone(data.phone);
    if (phoneErr) ctx.addIssue({ code: 'custom', path: ['phone'], message: phoneErr });

    const passwordErr = validatePassword(data.password);
    if (passwordErr) {
      ctx.addIssue({ code: 'custom', path: ['password'], message: passwordErr });
    }
  });

const loginSchema = z
  .object({
    email: z.string().trim().min(1, 'Email is required.'),
    password: z.string().min(1, 'Password is required.'),
    expectedRole: z.enum(['APPLICANT', 'ADMIN']),
  })
  .strict();

export function createAuthRouter(repos: ServerRepositories, appEnv: AppEnv): Router {
  const router = Router();
  const requireAuth = createRequireAuth(repos, appEnv);
  const { loginLimiter, registerLimiter } = createAuthRateLimiters();

  router.get('/csrf', (req, res) => {
    const cookieVal = req.cookies?.aams_csrf;
    const existing =
      typeof cookieVal === 'string' && verifySignedCsrfToken(cookieVal, appEnv.JWT_SECRET)
        ? cookieVal
        : createSignedCsrfToken(appEnv.JWT_SECRET);

    res.cookie('aams_csrf', existing, getCsrfCookieOptions(req, appEnv));
    res.json({ csrfToken: existing });
  });

  router.post(
    '/register',
    registerLimiter,
    validateBody(registerSchema),
    async (req, res, next) => {
      try {
        const { fullName, email, phone, password } = req.body as z.infer<typeof registerSchema>;
        const normalizedEmail = email.trim().toLowerCase();

        const created = await withTransactionLock(`auth:register:${normalizedEmail}`, async () => {
          return repos.store.withSnapshotRollback(['users', 'applicants'], async () => {
            const existing = await repos.users.find(
              (u) => u.email.trim().toLowerCase() === normalizedEmail
            );
            if (existing.length > 0) {
              throw conflict(
                'An account with this email address already exists.',
                'EMAIL_EXISTS'
              );
            }

            const passwordHash = await bcrypt.hash(password, 10);
            const now = new Date().toISOString();

            const newUser: User = {
              id: `usr_${crypto.randomUUID()}`,
              email: normalizedEmail,
              passwordHash,
              role: 'APPLICANT',
              fullName: fullName.trim(),
              phone: phone.trim(),
              isActive: true,
              createdAt: now,
            };

            const newApplicant: Applicant = {
              id: `app_prof_${crypto.randomUUID()}`,
              userId: newUser.id,
              dateOfBirth: '',
              gender: '',
              guardianName: '',
              address: '',
              quota: 'General',
            };

            await repos.users.insert(newUser);
            await repos.applicants.insert(newApplicant);
            return { user: newUser, applicant: newApplicant };
          });
        });

        const jwtToken = signAuthJwt(created.user, appEnv);
        const cookieVal = req.cookies?.aams_csrf;
        const csrfToken =
          typeof cookieVal === 'string' && verifySignedCsrfToken(cookieVal, appEnv.JWT_SECRET)
            ? cookieVal
            : createSignedCsrfToken(appEnv.JWT_SECRET);

        setAuthCookies(res, req, appEnv, jwtToken, csrfToken);

        res.status(201).json({
          user: toPublicUser(created.user),
          applicant: created.applicant,
        });
      } catch (error) {
        next(error);
      }
    }
  );

  router.post(
    '/login',
    loginLimiter,
    validateBody(loginSchema),
    async (req, res, next) => {
      try {
        const { email, password, expectedRole } = req.body as z.infer<typeof loginSchema>;
        const normalizedEmail = email.trim().toLowerCase();

        const matches = await repos.users.find(
          (u) => u.email.trim().toLowerCase() === normalizedEmail
        );
        const user = matches[0];

        if (!user) {
          throw unauthorized('Invalid email or password', 'INVALID_CREDENTIALS');
        }

        const passwordMatches = await bcrypt.compare(password, user.passwordHash);
        if (!passwordMatches || user.role !== expectedRole) {
          throw unauthorized('Invalid email or password', 'INVALID_CREDENTIALS');
        }

        if (!user.isActive) {
          throw new AppError(
            403,
            'ACCOUNT_DEACTIVATED',
            'This account is deactivated. Contact the admission office.'
          );
        }

        let applicant: Applicant | null = null;
        if (user.role === 'APPLICANT') {
          const applicantMatches = await repos.applicants.find((a) => a.userId === user.id);
          applicant = applicantMatches[0] ?? null;
        }

        const jwtToken = signAuthJwt(user, appEnv);
        const cookieVal = req.cookies?.aams_csrf;
        const csrfToken =
          typeof cookieVal === 'string' && verifySignedCsrfToken(cookieVal, appEnv.JWT_SECRET)
            ? cookieVal
            : createSignedCsrfToken(appEnv.JWT_SECRET);

        setAuthCookies(res, req, appEnv, jwtToken, csrfToken);

        res.json({
          user: toPublicUser(user),
          ...(applicant ? { applicant } : {}),
        });
      } catch (error) {
        next(error);
      }
    }
  );

  router.post('/logout', (req, res) => {
    clearAuthCookie(res, req);
    res.json({ ok: true });
  });

  router.get('/me', requireAuth, (req, res) => {
    res.json({
      user: toPublicUser(req.currentUser!),
      ...(req.currentApplicant ? { applicant: req.currentApplicant } : {}),
    });
  });

  return router;
}
