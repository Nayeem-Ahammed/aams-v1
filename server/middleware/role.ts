import type { NextFunction, Request, Response } from 'express';
import type { UserRole } from '../../src/data/types.ts';
import { forbidden, unauthorized } from '../utils/AppError.ts';

export function requireRole(expectedRole: UserRole) {
  return function checkRole(req: Request, _res: Response, next: NextFunction): void {
    if (!req.user) {
      next(unauthorized('Authentication required.'));
      return;
    }
    if (req.user.role !== expectedRole) {
      next(forbidden('Access denied: insufficient permissions.'));
      return;
    }
    next();
  };
}
