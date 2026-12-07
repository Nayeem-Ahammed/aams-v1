import type { NextFunction, Request, Response } from 'express';
import { type ZodTypeAny } from 'zod';
import { badRequest } from '../utils/AppError.ts';

export function validateBody<T extends ZodTypeAny>(schema: T) {
  return function validateMiddleware(
    req: Request,
    _res: Response,
    next: NextFunction
  ): void {
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      const fieldErrors: Record<string, string> = {};
      for (const issue of parsed.error.issues) {
        if (issue.code === 'unrecognized_keys' && Array.isArray(issue.keys)) {
          for (const key of issue.keys) {
            fieldErrors[key] = `Unexpected field "${key}".`;
          }
          continue;
        }
        const field = issue.path.length > 0 ? String(issue.path[0]) : 'body';
        if (!fieldErrors[field]) {
          fieldErrors[field] = issue.message;
        }
      }
      const firstMessage =
        Object.values(fieldErrors)[0] ?? 'Please check the submitted fields.';
      next(badRequest(firstMessage, 'VALIDATION_ERROR', fieldErrors));
      return;
    }

    req.body = parsed.data;
    next();
  };
}
