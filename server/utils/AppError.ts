export class AppError extends Error {
  public readonly statusCode: number;
  public readonly code: string;
  public readonly isOperational: boolean;
  public readonly fieldErrors?: Record<string, string>;
  public readonly details?: Record<string, unknown>;

  constructor(
    statusCode: number,
    code: string,
    message: string,
    fieldErrors?: Record<string, string>,
    details?: Record<string, unknown>
  ) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;
    this.isOperational = true;
    this.fieldErrors = fieldErrors;
    this.details = details;
    Object.setPrototypeOf(this, AppError.prototype);
  }
}

export function badRequest(
  message: string,
  code = 'BAD_REQUEST',
  fieldErrors?: Record<string, string>,
  details?: Record<string, unknown>
): AppError {
  return new AppError(400, code, message, fieldErrors, details);
}

export function unauthorized(message = 'Authentication required.', code = 'UNAUTHORIZED'): AppError {
  return new AppError(401, code, message);
}

export function forbidden(message = 'Access denied.', code = 'FORBIDDEN'): AppError {
  return new AppError(403, code, message);
}

export function notFound(message = 'Resource not found.', code = 'NOT_FOUND'): AppError {
  return new AppError(404, code, message);
}

export function conflict(message: string, code = 'CONFLICT'): AppError {
  return new AppError(409, code, message);
}
