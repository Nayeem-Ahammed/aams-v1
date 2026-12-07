import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import type { AppEnv } from '../config/env.ts';
import { forbidden } from '../utils/AppError.ts';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

function getRequestOrigin(req: Request): string | null {
  const originHeader = req.headers.origin;
  if (typeof originHeader === 'string' && originHeader.trim()) {
    return originHeader.trim();
  }
  const refererHeader = req.headers.referer;
  if (typeof refererHeader === 'string' && refererHeader.trim()) {
    try {
      return new URL(refererHeader).origin;
    } catch {
      return 'invalid-referer';
    }
  }
  return null;
}

function isOriginAllowed(origin: string, req: Request, appEnv: AppEnv): boolean {
  if (appEnv.ALLOWED_ORIGINS.includes(origin)) {
    return true;
  }
  const host = req.get('host');
  if (!host) {
    return false;
  }
  return origin === `http://${host}` || origin === `https://${host}`;
}

function tokensMatch(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length === 0 || bufA.length !== bufB.length) {
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

export function createCsrfProtection(appEnv: AppEnv) {
  return function csrfProtection(req: Request, _res: Response, next: NextFunction): void {
    if (SAFE_METHODS.has(req.method.toUpperCase())) {
      next();
      return;
    }

    // Pure Bearer API testing in non-production without cookies does not rely on browser cookies
    const hasCookieAuth = Boolean(req.cookies?.aams_token);
    const hasBearer = Boolean(
      typeof req.headers.authorization === 'string' &&
        req.headers.authorization.startsWith('Bearer ')
    );
    if (appEnv.NODE_ENV !== 'production' && appEnv.ALLOW_DEV_BEARER && hasBearer && !hasCookieAuth) {
      next();
      return;
    }

    const requestOrigin = getRequestOrigin(req);
    if (requestOrigin && !isOriginAllowed(requestOrigin, req, appEnv)) {
      next(forbidden('Request origin is not allowed.'));
      return;
    }

    const cookieToken =
      typeof req.cookies?.aams_csrf === 'string' ? req.cookies.aams_csrf : '';
    const headerToken = req.get('x-csrf-token') ?? '';

    if (!tokensMatch(cookieToken, headerToken)) {
      next(forbidden('Missing or invalid CSRF token.'));
      return;
    }

    next();
  };
}
