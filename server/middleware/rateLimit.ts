import type { Request, Response } from 'express';
import rateLimit from 'express-rate-limit';

function rateLimitResponse(_req: Request, res: Response, message: string): void {
  res.status(429).json({
    error: {
      code: 'RATE_LIMITED',
      message,
    },
  });
}

export function createAuthRateLimiters() {
  // 10 attempts per 15 minutes per IP and email
  const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 10,
    standardHeaders: true,
    legacyHeaders: false,
    validate: { keyGeneratorIpFallback: false },
    keyGenerator: (req) => {
      const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
      return `${req.ip ?? 'unknown'}:${email}`;
    },
    handler: (req, res) => {
      rateLimitResponse(
        req,
        res,
        'Too many login attempts. Please wait 15 minutes and try again.'
      );
    },
  });

  // 10 registration attempts per hour per IP
  const registerLimiter = rateLimit({
    windowMs: 60 * 60 * 1000,
    limit: 10,
    standardHeaders: true,
    legacyHeaders: false,
    validate: { keyGeneratorIpFallback: false },
    keyGenerator: (req) => req.ip ?? 'unknown',
    handler: (req, res) => {
      rateLimitResponse(
        req,
        res,
        'Too many registration attempts from this IP. Please try again later.'
      );
    },
  });

  return { loginLimiter, registerLimiter };
}

export function createPublicReadLimiter() {
  // Generous limit (120 requests/min/IP) for public catalog & notice reads
  return rateLimit({
    windowMs: 60 * 1000,
    limit: 120,
    standardHeaders: true,
    legacyHeaders: false,
    validate: { keyGeneratorIpFallback: false },
    keyGenerator: (req) => req.ip ?? 'unknown',
    handler: (req, res) => {
      rateLimitResponse(
        req,
        res,
        'Too many requests. Please slow down and try again shortly.'
      );
    },
  });
}

export function createDocumentUploadLimiter() {
  // 30 uploads per 15 minutes per authenticated user
  return rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 30,
    standardHeaders: true,
    legacyHeaders: false,
    validate: { keyGeneratorIpFallback: false },
    keyGenerator: (req) => req.user?.id ?? req.ip ?? 'unknown',
    handler: (req, res) => {
      rateLimitResponse(
        req,
        res,
        'Upload limit reached (30 uploads per 15 minutes). Please try again later.'
      );
    },
  });
}

export function createPaymentLimiter() {
  // 20 payment requests per 15 minutes per authenticated user
  return rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 20,
    standardHeaders: true,
    legacyHeaders: false,
    validate: { keyGeneratorIpFallback: false },
    keyGenerator: (req) => req.user?.id ?? req.ip ?? 'unknown',
    handler: (req, res) => {
      rateLimitResponse(
        req,
        res,
        'Payment rate limit reached (20 requests per 15 minutes). Please wait and try again.'
      );
    },
  });
}

export function createAdminWriteLimiter() {
  // 60 admin write requests per minute per authenticated user
  return rateLimit({
    windowMs: 60 * 1000,
    limit: 60,
    standardHeaders: true,
    legacyHeaders: false,
    validate: { keyGeneratorIpFallback: false },
    keyGenerator: (req) => req.user?.id ?? req.ip ?? 'unknown',
    handler: (req, res) => {
      rateLimitResponse(
        req,
        res,
        'Admin write rate limit reached (60 requests per minute). Please slow down and try again.'
      );
    },
  });
}

