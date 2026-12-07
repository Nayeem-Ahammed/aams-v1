import { Router } from 'express';
import { z } from 'zod';
import type { ApplicationStatus, DocumentType, PaymentStatus } from '../../src/data/types.ts';
import type { AdminExceptionFilterStatus } from '../../src/services/adminDocumentService.ts';
import type { AppEnv } from '../config/env.ts';
import { createRequireAuth } from '../middleware/auth.ts';
import { createAdminWriteLimiter } from '../middleware/rateLimit.ts';
import { requireRole } from '../middleware/role.ts';
import { validateBody } from '../middleware/validateRequest.ts';
import type { ServerRepositories } from '../repositories/index.ts';
import { serverAdminDocumentService } from '../services/adminDocumentService.ts';
import {
  serverAdminPaymentService,
  type ServerAdminPaymentFilters,
} from '../services/adminPaymentService.ts';
import { serverAdmitCardService } from '../services/admitCardService.ts';
import { serverExamCenterService } from '../services/examCenterService.ts';
import { serverSeatPlanService } from '../services/seatPlanService.ts';

function normalizeStatusFilter(raw?: string): AdminExceptionFilterStatus {
  const value = (raw ?? '').trim();
  if (!value || value === 'DOC_EXCEPTION' || value === 'Needs Review') {
    return 'DOC_EXCEPTION';
  }
  if (value === 'DOCUMENTS_REJECTED' || value === 'Rejected') {
    return 'DOCUMENTS_REJECTED';
  }
  if (value === 'ALL' || value === 'All') {
    return 'ALL';
  }
  return 'DOC_EXCEPTION';
}

function normalizePaymentStatusFilter(raw?: string): PaymentStatus | 'ALL' {
  const value = (raw ?? '').trim().toUpperCase();
  if (value === 'PAID' || value === 'PENDING' || value === 'FAILED') {
    return value;
  }
  return 'ALL';
}

function parsePaymentQueryFilters(query: Record<string, unknown>): ServerAdminPaymentFilters {
  const rawPage = Number.parseInt(String(query.page ?? '1'), 10);
  const rawLimit = Number.parseInt(String(query.limit ?? '50'), 10);
  const page = Number.isFinite(rawPage) && rawPage > 0 ? rawPage : 1;
  const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(100, rawLimit) : 50;

  return {
    status: normalizePaymentStatusFilter(
      typeof query.status === 'string' ? query.status : undefined
    ),
    unitId: typeof query.unitId === 'string' ? query.unitId : undefined,
    unitCode: typeof query.unitCode === 'string' ? query.unitCode : undefined,
    method: typeof query.method === 'string' ? query.method : undefined,
    dateFrom: typeof query.from === 'string' ? query.from : undefined,
    dateTo: typeof query.to === 'string' ? query.to : undefined,
    search: typeof query.search === 'string' ? query.search : undefined,
    cycleId: typeof query.cycleId === 'string' ? query.cycleId : undefined,
    sort: typeof query.sort === 'string' ? query.sort : undefined,
    page,
    limit,
  };
}

const approveSchema = z
  .object({
    note: z.string().max(1000).optional(),
  })
  .strict();

const rejectSchema = z
  .object({
    reason: z.string(),
    docTypes: z.array(z.string()),
  })
  .strict();

const paymentReasonSchema = z
  .object({
    reason: z.string(),
  })
  .strict();

const createCenterSchema = z
  .object({
    code: z.string(),
    name: z.string(),
    address: z.string(),
  })
  .strict();

const updateCenterSchema = z
  .object({
    code: z.string(),
    name: z.string(),
    address: z.string(),
    isActive: z.boolean().optional(),
  })
  .strict();

const statusToggleSchema = z
  .object({
    isActive: z.boolean(),
  })
  .strict();

const createRoomSchema = z
  .object({
    centerId: z.string().min(1, 'Exam center is required.'),
    buildingName: z.string(),
    roomNumber: z.string(),
    floor: z.string(),
    capacity: z.number(),
  })
  .strict();

const updateRoomSchema = z
  .object({
    buildingName: z.string(),
    roomNumber: z.string(),
    floor: z.string(),
    capacity: z.number(),
    isActive: z.boolean().optional(),
  })
  .strict();

const generateAdmitCardsSchema = z
  .object({
    programId: z.string().min(1, 'Program ID is required.'),
  })
  .strict();

const roomIdsSchema = z
  .object({
    roomIds: z.array(z.string()),
  })
  .strict();

const emptyBodySchema = z.object({}).strict().optional().default({});

const unpublishReasonSchema = z
  .object({
    reason: z.string(),
  })
  .strict();

export function createAdminRouter(repos: ServerRepositories, appEnv: AppEnv): Router {
  const router = Router();
  const requireAuth = createRequireAuth(repos, appEnv);
  const adminWriteLimiter = createAdminWriteLimiter();

  // Protect the entire /api/admin namespace with authentication + ADMIN role
  router.use(requireAuth, requireRole('ADMIN'));

  // Rate limit admin write operations (60 requests/min/user) without throttling read queries
  router.use((req, res, next) => {
    if (req.method === 'POST' || req.method === 'PUT' || req.method === 'PATCH' || req.method === 'DELETE') {
      adminWriteLimiter(req, res, next);
      return;
    }
    next();
  });

  router.get('/documents/exceptions', async (req, res, next) => {
    try {
      res.set('Cache-Control', 'no-store');
      const status = normalizeStatusFilter(
        typeof req.query.status === 'string' ? req.query.status : undefined
      );
      const search = typeof req.query.search === 'string' ? req.query.search : '';
      const rawPage = Number.parseInt(String(req.query.page ?? '1'), 10);
      const rawLimit = Number.parseInt(String(req.query.limit ?? '50'), 10);
      const page = Number.isFinite(rawPage) && rawPage > 0 ? rawPage : 1;
      const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(100, rawLimit) : 50;

      const result = await serverAdminDocumentService.listExceptions(repos, {
        status,
        search,
        page,
        limit,
      });
      res.json(result);
    } catch (error) {
      next(error);
    }
  });

  router.get('/documents/exceptions/:applicationId', async (req, res, next) => {
    try {
      res.set('Cache-Control', 'no-store');
      const detail = await serverAdminDocumentService.getExceptionDetail(
        repos,
        String(req.params.applicationId)
      );
      res.json(detail);
    } catch (error) {
      next(error);
    }
  });

  router.post(
    '/documents/exceptions/:applicationId/approve',
    validateBody(approveSchema),
    async (req, res, next) => {
      try {
        const body = req.body as z.infer<typeof approveSchema>;
        const application = await serverAdminDocumentService.approveException(
          repos,
          String(req.params.applicationId),
          req.user!.id,
          body.note
        );
        res.json({ application });
      } catch (error) {
        next(error);
      }
    }
  );

  router.post(
    '/documents/exceptions/:applicationId/reject',
    validateBody(rejectSchema),
    async (req, res, next) => {
      try {
        const body = req.body as z.infer<typeof rejectSchema>;
        const application = await serverAdminDocumentService.rejectException(
          repos,
          String(req.params.applicationId),
          req.user!.id,
          body.reason,
          body.docTypes as DocumentType[]
        );
        res.json({ application });
      } catch (error) {
        next(error);
      }
    }
  );

  router.get('/applications', async (req, res, next) => {
    try {
      res.set('Cache-Control', 'no-store');
      const applications = await serverAdminPaymentService.listApplications(repos, {
        search: typeof req.query.search === 'string' ? req.query.search : undefined,
        status:
          typeof req.query.status === 'string' && req.query.status !== 'ALL'
            ? (req.query.status as ApplicationStatus)
            : 'ALL',
        unitId: typeof req.query.unitId === 'string' ? req.query.unitId : undefined,
        unitCode: typeof req.query.unitCode === 'string' ? req.query.unitCode : undefined,
      });
      res.json({ applications });
    } catch (error) {
      next(error);
    }
  });

  router.get('/applications/:id', async (req, res, next) => {
    try {
      res.set('Cache-Control', 'no-store');
      const detail = await serverAdminPaymentService.getApplicationDetail(
        repos,
        String(req.params.id)
      );
      res.json(detail);
    } catch (error) {
      next(error);
    }
  });

  // Register /payments/export.csv BEFORE /payments/:paymentId
  router.get('/payments/export.csv', async (req, res, next) => {
    try {
      const filters = parsePaymentQueryFilters(req.query as Record<string, unknown>);
      const csv = await serverAdminPaymentService.exportPaymentsCsv(repos, filters);
      const fileDate = new Date().toISOString().slice(0, 10);

      res.set('Content-Type', 'text/csv; charset=utf-8');
      res.set('Content-Disposition', `attachment; filename="aams-payments-${fileDate}.csv"`);
      res.set('X-Content-Type-Options', 'nosniff');
      res.set('Cache-Control', 'private, no-store');
      res.send(csv);
    } catch (error) {
      next(error);
    }
  });

  router.get('/payments', async (req, res, next) => {
    try {
      res.set('Cache-Control', 'no-store');
      const filters = parsePaymentQueryFilters(req.query as Record<string, unknown>);
      const result = await serverAdminPaymentService.listPayments(repos, filters);
      res.json(result);
    } catch (error) {
      next(error);
    }
  });

  router.get('/payments/:paymentId', async (req, res, next) => {
    try {
      res.set('Cache-Control', 'no-store');
      const detail = await serverAdminPaymentService.getPaymentDetail(
        repos,
        String(req.params.paymentId)
      );
      res.json(detail);
    } catch (error) {
      next(error);
    }
  });

  router.post(
    '/payments/:paymentId/mark-paid',
    validateBody(paymentReasonSchema),
    async (req, res, next) => {
      try {
        const body = req.body as z.infer<typeof paymentReasonSchema>;
        const result = await serverAdminPaymentService.markPaidManually(
          repos,
          String(req.params.paymentId),
          req.user!.id,
          body.reason
        );
        res.json(result);
      } catch (error) {
        next(error);
      }
    }
  );

  router.post(
    '/payments/:paymentId/mark-failed',
    validateBody(paymentReasonSchema),
    async (req, res, next) => {
      try {
        const body = req.body as z.infer<typeof paymentReasonSchema>;
        const result = await serverAdminPaymentService.markFailed(
          repos,
          String(req.params.paymentId),
          req.user!.id,
          body.reason
        );
        res.json(result);
      } catch (error) {
        next(error);
      }
    }
  );

  // Step B7: Exam Centers, Rooms, Admit Cards, and Seat Plans
  router.get('/exam-centers', async (_req, res, next) => {
    try {
      res.set('Cache-Control', 'no-store');
      const centers = await serverExamCenterService.listCenters(repos);
      res.json({ centers });
    } catch (error) {
      next(error);
    }
  });

  router.post('/exam-centers', validateBody(createCenterSchema), async (req, res, next) => {
    try {
      const body = req.body as z.infer<typeof createCenterSchema>;
      const center = await serverExamCenterService.createCenter(repos, body);
      res.status(201).json({ center });
    } catch (error) {
      next(error);
    }
  });

  router.put('/exam-centers/:id', validateBody(updateCenterSchema), async (req, res, next) => {
    try {
      const body = req.body as z.infer<typeof updateCenterSchema>;
      const center = await serverExamCenterService.updateCenter(
        repos,
        String(req.params.id),
        body
      );
      res.json({ center });
    } catch (error) {
      next(error);
    }
  });

  router.patch(
    '/exam-centers/:id/status',
    validateBody(statusToggleSchema),
    async (req, res, next) => {
      try {
        const body = req.body as z.infer<typeof statusToggleSchema>;
        const center = await serverExamCenterService.setCenterActive(
          repos,
          String(req.params.id),
          body.isActive
        );
        res.json({ center });
      } catch (error) {
        next(error);
      }
    }
  );

  router.get('/exam-rooms', async (req, res, next) => {
    try {
      res.set('Cache-Control', 'no-store');
      const centerId =
        typeof req.query.centerId === 'string' && req.query.centerId.trim()
          ? req.query.centerId.trim()
          : undefined;
      const rooms = await serverExamCenterService.listRooms(repos, centerId);
      res.json({ rooms });
    } catch (error) {
      next(error);
    }
  });

  router.post('/exam-rooms', validateBody(createRoomSchema), async (req, res, next) => {
    try {
      const body = req.body as z.infer<typeof createRoomSchema>;
      const room = await serverExamCenterService.createRoom(repos, body);
      res.status(201).json({ room });
    } catch (error) {
      next(error);
    }
  });

  router.put('/exam-rooms/:id', validateBody(updateRoomSchema), async (req, res, next) => {
    try {
      const body = req.body as z.infer<typeof updateRoomSchema>;
      const room = await serverExamCenterService.updateRoom(
        repos,
        String(req.params.id),
        body
      );
      res.json({ room });
    } catch (error) {
      next(error);
    }
  });

  router.patch(
    '/exam-rooms/:id/status',
    validateBody(statusToggleSchema),
    async (req, res, next) => {
      try {
        const body = req.body as z.infer<typeof statusToggleSchema>;
        const room = await serverExamCenterService.setRoomActive(
          repos,
          String(req.params.id),
          body.isActive
        );
        res.json({ room });
      } catch (error) {
        next(error);
      }
    }
  );

  router.delete('/exam-rooms/:id', async (req, res, next) => {
    try {
      await serverExamCenterService.deleteRoom(repos, String(req.params.id));
      res.status(204).send();
    } catch (error) {
      next(error);
    }
  });

  router.get('/exam-rooms/:id/usage', async (req, res, next) => {
    try {
      res.set('Cache-Control', 'no-store');
      const usage = await serverExamCenterService.getRoomUsage(
        repos,
        String(req.params.id)
      );
      res.json({ usage });
    } catch (error) {
      next(error);
    }
  });

  router.post(
    '/admit-cards/generate',
    validateBody(generateAdmitCardsSchema),
    async (req, res, next) => {
      try {
        const body = req.body as z.infer<typeof generateAdmitCardsSchema>;
        const result = await serverAdmitCardService.generateAdmitCards(
          repos,
          body.programId,
          req.user!.id
        );
        res.json(result);
      } catch (error) {
        next(error);
      }
    }
  );

  router.get('/admit-cards', async (req, res, next) => {
    try {
      res.set('Cache-Control', 'no-store');
      const rawPage = Number.parseInt(String(req.query.page ?? '1'), 10);
      const rawLimit = Number.parseInt(String(req.query.limit ?? '50'), 10);
      const page = Number.isFinite(rawPage) && rawPage > 0 ? rawPage : 1;
      const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(100, rawLimit) : 50;

      const result = await serverAdmitCardService.listAdmitCards(repos, {
        programId: typeof req.query.programId === 'string' ? req.query.programId : undefined,
        search: typeof req.query.search === 'string' ? req.query.search : undefined,
        page,
        limit,
      });
      res.json(result);
    } catch (error) {
      next(error);
    }
  });

  router.get('/seat-plans/:programId/status', async (req, res, next) => {
    try {
      res.set('Cache-Control', 'no-store');
      const status = await serverSeatPlanService.getAllocationStatus(
        repos,
        String(req.params.programId)
      );
      res.json(status);
    } catch (error) {
      next(error);
    }
  });

  router.post(
    '/seat-plans/:programId/preview',
    validateBody(roomIdsSchema),
    async (req, res, next) => {
      try {
        const body = req.body as z.infer<typeof roomIdsSchema>;
        const preview = await serverSeatPlanService.previewAllocation(
          repos,
          String(req.params.programId),
          body.roomIds
        );
        res.json(preview);
      } catch (error) {
        next(error);
      }
    }
  );

  router.post(
    '/seat-plans/:programId/allocate',
    validateBody(roomIdsSchema),
    async (req, res, next) => {
      try {
        const body = req.body as z.infer<typeof roomIdsSchema>;
        const result = await serverSeatPlanService.allocateSeats(
          repos,
          String(req.params.programId),
          body.roomIds,
          req.user!.id
        );
        res.json(result);
      } catch (error) {
        next(error);
      }
    }
  );

  router.post(
    '/seat-plans/:programId/publish',
    validateBody(emptyBodySchema),
    async (req, res, next) => {
      try {
        const result = await serverSeatPlanService.publishSeatPlan(
          repos,
          String(req.params.programId),
          req.user!.id
        );
        res.json(result);
      } catch (error) {
        next(error);
      }
    }
  );

  router.post(
    '/seat-plans/:programId/unpublish',
    validateBody(unpublishReasonSchema),
    async (req, res, next) => {
      try {
        const body = req.body as z.infer<typeof unpublishReasonSchema>;
        const result = await serverSeatPlanService.unpublishSeatPlan(
          repos,
          String(req.params.programId),
          req.user!.id,
          body.reason
        );
        res.json(result);
      } catch (error) {
        next(error);
      }
    }
  );

  router.get('/seat-plans/:programId/roster.csv', async (req, res, next) => {
    try {
      const programId = String(req.params.programId);
      const csv = await serverSeatPlanService.exportSeatRosterCsv(repos, programId, {
        roomId: typeof req.query.roomId === 'string' ? req.query.roomId : undefined,
        search: typeof req.query.search === 'string' ? req.query.search : undefined,
      });
      const fileDate = new Date().toISOString().slice(0, 10);

      res.set('Content-Type', 'text/csv; charset=utf-8');
      res.set(
        'Content-Disposition',
        `attachment; filename="aams-seat-roster-${programId}-${fileDate}.csv"`
      );
      res.set('X-Content-Type-Options', 'nosniff');
      res.set('Cache-Control', 'private, no-store');
      res.send(csv);
    } catch (error) {
      next(error);
    }
  });

  router.get('/seat-plans/:programId/roster', async (req, res, next) => {
    try {
      res.set('Cache-Control', 'no-store');
      const rawPage = Number.parseInt(String(req.query.page ?? '1'), 10);
      const rawLimit = Number.parseInt(String(req.query.limit ?? '100'), 10);
      const page = Number.isFinite(rawPage) && rawPage > 0 ? rawPage : 1;
      const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(100, rawLimit) : 100;

      const result = await serverSeatPlanService.getSeatRoster(
        repos,
        String(req.params.programId),
        {
          roomId: typeof req.query.roomId === 'string' ? req.query.roomId : undefined,
          search: typeof req.query.search === 'string' ? req.query.search : undefined,
          page,
          limit,
        }
      );
      res.json(result);
    } catch (error) {
      next(error);
    }
  });

  return router;
}


