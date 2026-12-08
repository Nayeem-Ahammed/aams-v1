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

function getCandidateHosts(req: Request): string[] {
  const hosts = new Set<string>();
  const directHost = req.get('host');
  if (directHost?.trim()) {
    hosts.add(directHost.trim().toLowerCase());
  }

  const forwardedHost = req.headers['x-forwarded-host'];
  const values = Array.isArray(forwardedHost) ? forwardedHost : [forwardedHost];
  for (const val of values) {
    if (typeof val !== 'string') continue;
    for (const part of val.split(',')) {
      const trimmed = part.trim().toLowerCase();
      if (trimmed) {
        hosts.add(trimmed);
      }
    }
  }

  return Array.from(hosts);
}

function isOriginAllowed(origin: string, req: Request, appEnv: AppEnv): boolean {
  const normalizedOrigin = origin.trim().toLowerCase();
  if (appEnv.ALLOWED_ORIGINS.some((allowed) => allowed.trim().toLowerCase() === normalizedOrigin)) {
    return true;
  }

  let parsedOrigin: URL;
  try {
    parsedOrigin = new URL(origin);
  } catch {
    return false;
  }
  if (parsedOrigin.protocol !== 'http:' && parsedOrigin.protocol !== 'https:') {
    return false;
  }

  const originHost = parsedOrigin.host.toLowerCase();
  const candidateHosts = getCandidateHosts(req);
  if (candidateHosts.length === 0) {
    return false;
  }

  return candidateHosts.some((host) => {
    if (originHost === host) {
      return true;
    }
    if (parsedOrigin.protocol === 'https:' && host === `${originHost}:443`) {
      return true;
    }
    if (parsedOrigin.protocol === 'http:' && host === `${originHost}:80`) {
      return true;
    }
    return false;
  });
}

function tokensMatch(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length === 0 || bufA.length !== bufB.length) {
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

export function createSignedCsrfToken(secret: string): string {
  const nonce = crypto.randomBytes(16).toString('hex');
  const sig = crypto.createHmac('sha256', secret).update(nonce).digest('hex');
  return `${nonce}.${sig}`;
}

export function verifySignedCsrfToken(token: string, secret: string): boolean {
  const dotIdx = token.indexOf('.');
  if (dotIdx <= 0 || dotIdx === token.length - 1) {
    return false;
  }
  const nonce = token.slice(0, dotIdx);
  const sig = token.slice(dotIdx + 1);
  if (!/^[a-f0-9]{32,}$/i.test(nonce) || !/^[a-f0-9]{64}$/i.test(sig)) {
    return false;
  }
  const expectedSig = crypto.createHmac('sha256', secret).update(nonce).digest('hex');
  return tokensMatch(sig.toLowerCase(), expectedSig.toLowerCase());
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

    if (cookieToken) {
      if (!tokensMatch(cookieToken, headerToken)) {
        next(forbidden('Missing or invalid CSRF token.'));
        return;
      }
      next();
      return;
    }

    // Fallback for embedded iframe contexts where browser drops third-party cookies:
    // require a server-signed CSRF token alongside an allowed Origin or same-origin Sec-Fetch-Site.
    const secFetchSite = typeof req.headers['sec-fetch-site'] === 'string'
      ? req.headers['sec-fetch-site'].toLowerCase()
      : '';
    const hasVerifiedOriginContext = Boolean(requestOrigin) || secFetchSite === 'same-origin';
    if (hasVerifiedOriginContext && verifySignedCsrfToken(headerToken, appEnv.JWT_SECRET)) {
      next();
      return;
    }

    next(forbidden('Missing or invalid CSRF token.'));
  };
}
