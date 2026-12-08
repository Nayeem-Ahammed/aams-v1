import type { CookieOptions, NextFunction, Request, Response } from 'express';
import jwt, { type JwtPayload, type SignOptions } from 'jsonwebtoken';
import type { Applicant, User, UserRole } from '../../src/data/types.ts';
import type { AppEnv } from '../config/env.ts';
import type { ServerRepositories } from '../repositories/index.ts';
import { AppError, unauthorized } from '../utils/AppError.ts';

export interface AuthenticatedRequestUser {
  id: string;
  role: UserRole;
  applicantId: string | null;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthenticatedRequestUser;
      currentUser?: User;
      currentApplicant?: Applicant | null;
    }
  }
}

export function isHttpsRequest(req: Request): boolean {
  const forwardedProto = req.headers['x-forwarded-proto'];
  if (typeof forwardedProto === 'string') {
    const firstProto = forwardedProto.split(',')[0].trim().toLowerCase();
    if (firstProto === 'https') {
      return true;
    }
  }
  if (req.secure) {
    return true;
  }
  const origin = req.headers.origin;
  if (typeof origin === 'string' && origin.trim().toLowerCase().startsWith('https://')) {
    return true;
  }
  return false;
}

export function parseDurationToMs(expiresIn: string): number {
  const trimmed = expiresIn.trim();
  if (/^\d+$/.test(trimmed)) {
    return Number(trimmed) * 1000;
  }
  const match = /^(\d+)(s|m|h|d)$/i.exec(trimmed);
  if (!match) {
    return 60 * 60 * 1000;
  }
  const value = Number(match[1]);
  const unit = match[2].toLowerCase();
  if (unit === 's') return value * 1000;
  if (unit === 'm') return value * 60 * 1000;
  if (unit === 'h') return value * 60 * 60 * 1000;
  return value * 24 * 60 * 60 * 1000;
}

export function signAuthJwt(user: User, appEnv: AppEnv): string {
  const options: SignOptions = {
    algorithm: 'HS256',
    subject: user.id,
    expiresIn: appEnv.JWT_EXPIRES_IN as SignOptions['expiresIn'],
  };
  return jwt.sign({ role: user.role }, appEnv.JWT_SECRET, options);
}

export function getAuthCookieOptions(
  req: Request,
  appEnv: AppEnv
): CookieOptions {
  const isHttps = isHttpsRequest(req);
  return {
    httpOnly: true,
    path: '/',
    sameSite: isHttps ? 'none' : 'lax',
    secure: isHttps,
    ...(isHttps ? { partitioned: true } : {}),
    maxAge: parseDurationToMs(appEnv.JWT_EXPIRES_IN),
  };
}

export function getCsrfCookieOptions(req: Request, appEnv: AppEnv): CookieOptions {
  const isHttps = isHttpsRequest(req);
  return {
    httpOnly: false,
    path: '/',
    sameSite: isHttps ? 'none' : 'lax',
    secure: isHttps,
    ...(isHttps ? { partitioned: true } : {}),
    maxAge: parseDurationToMs(appEnv.JWT_EXPIRES_IN),
  };
}

export function setAuthCookies(
  res: Response,
  req: Request,
  appEnv: AppEnv,
  token: string,
  csrfToken: string
): void {
  res.cookie('aams_token', token, getAuthCookieOptions(req, appEnv));
  res.cookie('aams_csrf', csrfToken, getCsrfCookieOptions(req, appEnv));
}

export function clearAuthCookie(res: Response, req: Request): void {
  const isHttps = isHttpsRequest(req);
  res.clearCookie('aams_token', {
    httpOnly: true,
    path: '/',
    sameSite: isHttps ? 'none' : 'lax',
    secure: isHttps,
    ...(isHttps ? { partitioned: true } : {}),
  });
}

export function createRequireAuth(repos: ServerRepositories, appEnv: AppEnv) {
  return async function requireAuth(
    req: Request,
    _res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const cookieToken =
        typeof req.cookies?.aams_token === 'string' ? req.cookies.aams_token : '';

      let bearerToken = '';
      const authHeader = req.headers.authorization;
      if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
        bearerToken = authHeader.slice(7).trim();
      }

      let token = cookieToken;
      if (!token && bearerToken) {
        if (appEnv.NODE_ENV !== 'production' && appEnv.ALLOW_DEV_BEARER) {
          token = bearerToken;
        } else {
          throw unauthorized('Bearer token authentication is disabled.');
        }
      }

      if (!token) {
        throw unauthorized('Authentication required.');
      }

      let decoded: JwtPayload;
      try {
        decoded = jwt.verify(token, appEnv.JWT_SECRET, {
          algorithms: ['HS256'],
        }) as JwtPayload;
      } catch {
        throw unauthorized('Session expired or invalid. Please sign in again.');
      }

      const userId = typeof decoded.sub === 'string' ? decoded.sub : '';
      if (!userId) {
        throw unauthorized('Invalid authentication token.');
      }

      // Reload user on every request so deactivation or removal takes immediate effect
      const user = await repos.users.getById(userId);
      if (!user) {
        throw unauthorized('Account no longer exists.');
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
        const matches = await repos.applicants.find((a) => a.userId === user.id);
        applicant = matches[0] ?? null;
      }

      req.user = {
        id: user.id,
        role: user.role,
        applicantId: applicant?.id ?? null,
      };
      req.currentUser = user;
      req.currentApplicant = applicant;
      next();
    } catch (error) {
      next(error);
    }
  };
}
