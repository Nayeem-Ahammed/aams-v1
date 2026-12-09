import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { Router } from 'express';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import firebaseConfig from '../../firebase-applet-config.json' with { type: 'json' };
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

const firebaseSessionSchema = z
  .object({
    idToken: z.string().min(20, 'Firebase ID token is required.'),
    expectedRole: z.enum(['APPLICANT', 'ADMIN']),
  })
  .strict();

let cachedGoogleCerts: { certs: Record<string, string>; expiresAt: number } | null = null;

async function fetchGooglePublicCerts(): Promise<Record<string, string>> {
  const now = Date.now();
  if (cachedGoogleCerts && cachedGoogleCerts.expiresAt > now) {
    return cachedGoogleCerts.certs;
  }
  const response = await fetch(
    'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com'
  );
  if (!response.ok) {
    throw unauthorized('Unable to verify Google identity token.');
  }
  const certs = (await response.json()) as Record<string, string>;
  cachedGoogleCerts = { certs, expiresAt: now + 5 * 60 * 1000 };
  return certs;
}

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

  router.post(
    '/firebase-session',
    loginLimiter,
    validateBody(firebaseSessionSchema),
    async (req, res, next) => {
      try {
        const { idToken, expectedRole } = req.body as z.infer<typeof firebaseSessionSchema>;
        const decodedHeader = jwt.decode(idToken, { complete: true });
        const kid = decodedHeader?.header?.kid;
        if (!kid) {
          throw unauthorized('Invalid Firebase ID token.', 'INVALID_FIREBASE_TOKEN');
        }

        const certs = await fetchGooglePublicCerts();
        const certPem = certs[kid];
        if (!certPem) {
          throw unauthorized('Unrecognized Firebase signing key.', 'INVALID_FIREBASE_TOKEN');
        }

        const targetProjectId = process.env.FIREBASE_PROJECT_ID?.trim() || firebaseConfig.projectId;
        if (!targetProjectId) {
          throw unauthorized('Firebase project ID is not configured.', 'FIREBASE_NOT_CONFIGURED');
        }

        const verified = jwt.verify(idToken, certPem, {
          algorithms: ['RS256'],
          audience: targetProjectId,
          issuer: `https://securetoken.google.com/${targetProjectId}`,
        }) as jwt.JwtPayload & {
          email?: string;
          email_verified?: boolean;
          name?: string;
          sub?: string;
        };

        const normalizedEmail = verified.email?.trim().toLowerCase();
        if (!normalizedEmail || verified.email_verified !== true || !verified.sub) {
          throw unauthorized('Verified Google account email is required.', 'EMAIL_NOT_VERIFIED');
        }

        const matches = await repos.users.find(
          (u) => u.email.trim().toLowerCase() === normalizedEmail
        );
        let user = matches[0];
        let applicant: Applicant | null = null;

        if (!user) {
          if (expectedRole === 'ADMIN') {
            if (normalizedEmail !== 'nayeem.ahammed01@gmail.com') {
              throw unauthorized('This Google account is not authorized for admin login.');
            }
          }

          const now = new Date().toISOString();
          const newUser: User = {
            id: `usr_fb_${verified.sub.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64)}`,
            email: normalizedEmail,
            passwordHash: '',
            role: expectedRole,
            fullName: verified.name?.trim() || normalizedEmail.split('@')[0],
            phone: '01700000000',
            isActive: true,
            createdAt: now,
          };
          await repos.users.insert(newUser);
          user = newUser;

          if (expectedRole === 'APPLICANT') {
            applicant = {
              id: `app_prof_${verified.sub.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64)}`,
              userId: newUser.id,
              dateOfBirth: '',
              gender: '',
              guardianName: '',
              address: '',
              quota: 'General',
            };
            await repos.applicants.insert(applicant);
          }
        } else {
          if (!user.isActive) {
            throw new AppError(
              403,
              'ACCOUNT_DEACTIVATED',
              'This account is deactivated. Contact the admission office.'
            );
          }
          if (user.role !== expectedRole) {
            throw unauthorized('Account role does not match login portal.', 'INVALID_CREDENTIALS');
          }
          if (user.role === 'APPLICANT') {
            const applicantMatches = await repos.applicants.find((a) => a.userId === user!.id);
            applicant = applicantMatches[0] ?? null;
          }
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
