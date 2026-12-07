import { Router } from 'express';
import { z } from 'zod';
import type { AppEnv } from '../config/env.ts';
import { createRequireAuth } from '../middleware/auth.ts';
import { createPaymentLimiter } from '../middleware/rateLimit.ts';
import { requireRole } from '../middleware/role.ts';
import { validateBody } from '../middleware/validateRequest.ts';
import type { ServerRepositories } from '../repositories/index.ts';
import { serverPaymentService } from '../services/paymentService.ts';
import { unauthorized } from '../utils/AppError.ts';

const checkoutSchema = z.object({}).strict().optional().default({});

const paySchema = z
  .object({
    method: z.string().min(1, 'Please choose a payment method.'),
    outcome: z.enum(['SUCCESS', 'FAILURE']).optional(),
  })
  .strict();

export function createPaymentRouter(repos: ServerRepositories, appEnv: AppEnv): Router {
  const router = Router();
  const requireAuth = createRequireAuth(repos, appEnv);
  const paymentLimiter = createPaymentLimiter();

  router.get('/applications/:id/payment-summary', requireAuth, async (req, res, next) => {
    try {
      res.set('Cache-Control', 'no-store');
      const summary = await serverPaymentService.getPaymentSummary(
        repos,
        String(req.params.id),
        req.user!
      );
      res.json(summary);
    } catch (error) {
      next(error);
    }
  });

  router.post(
    '/applications/:id/payments/checkout',
    requireAuth,
    requireRole('APPLICANT'),
    paymentLimiter,
    validateBody(checkoutSchema),
    async (req, res, next) => {
      try {
        const result = await serverPaymentService.startCheckout(
          repos,
          String(req.params.id),
          req.user!
        );
        res.status(result.created ? 201 : 200).json({
          payment: result.payment,
          application: result.application,
        });
      } catch (error) {
        next(error);
      }
    }
  );

  router.post(
    '/applications/:id/payments/pay',
    requireAuth,
    requireRole('APPLICANT'),
    paymentLimiter,
    validateBody(paySchema),
    async (req, res, next) => {
      try {
        const body = req.body as z.infer<typeof paySchema>;
        const result = await serverPaymentService.payApplicationFee(
          repos,
          appEnv,
          String(req.params.id),
          req.user!,
          {
            method: body.method,
            outcome: body.outcome,
          }
        );
        res.json(result);
      } catch (error) {
        next(error);
      }
    }
  );

  router.get(
    '/applicant/payments',
    requireAuth,
    requireRole('APPLICANT'),
    async (req, res, next) => {
      try {
        res.set('Cache-Control', 'no-store');
        const applicantId = req.user?.applicantId;
        if (!applicantId) {
          throw unauthorized('Applicant profile not found.');
        }
        const history = await serverPaymentService.getMyPayments(repos, applicantId);
        res.json(history);
      } catch (error) {
        next(error);
      }
    }
  );

  router.get('/payments/:paymentId/receipt', requireAuth, async (req, res, next) => {
    try {
      res.set('Cache-Control', 'no-store');
      const receipt = await serverPaymentService.getReceipt(
        repos,
        String(req.params.paymentId),
        req.user!
      );
      res.json({ receipt });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
