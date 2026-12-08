import type { NextFunction, Request, Response } from 'express';
import { AppError } from '../utils/AppError.ts';

export function notFoundHandler(_req: Request, res: Response): void {
  res.status(404).json({
    error: {
      code: 'NOT_FOUND',
      message: 'API endpoint not found.',
    },
  });
}

export function errorHandler(
  err: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction
): void {
  if (err instanceof AppError) {
    const errorPayload: {
      code: string;
      message: string;
      fieldErrors?: Record<string, string>;
      details?: Record<string, unknown>;
    } = {
      code: err.code,
      message: err.message,
    };

    if (err.fieldErrors && Object.keys(err.fieldErrors).length > 0) {
      errorPayload.fieldErrors = err.fieldErrors;
    }

    if (err.details && Object.keys(err.details).length > 0) {
      errorPayload.details = err.details;
    }

    const body: Record<string, unknown> = { error: errorPayload };
    if (err.details && Array.isArray(err.details.errors)) {
      body.errors = err.details.errors;
    }

    res.status(err.statusCode).json(body);
    return;
  }

  const typedErr = err as { type?: string; status?: number; statusCode?: number };

  if (typedErr?.type === 'entity.too.large' || typedErr?.status === 413) {
    res.status(413).json({
      error: {
        code: 'PAYLOAD_TOO_LARGE',
        message: 'Request body exceeds the maximum allowed size.',
      },
    });
    return;
  }

  if (
    typedErr?.type === 'entity.parse.failed' ||
    (err instanceof SyntaxError && typedErr?.status === 400)
  ) {
    res.status(400).json({
      error: {
        code: 'INVALID_JSON',
        message: 'Malformed JSON in request body.',
      },
    });
    return;
  }

  // Never leak internal stack traces or file paths to the client
  res.status(500).json({
    error: {
      code: 'INTERNAL_ERROR',
      message: 'An unexpected server error occurred.',
    },
  });
}
