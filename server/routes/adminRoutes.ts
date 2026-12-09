import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import { Router } from 'express';
import { z } from 'zod';
import type {
  ApplicationStatus,
  BoardStudentRecord,
  DocumentType,
  PaymentStatus,
  ResultConfig,
} from '../../src/data/types.ts';
import type { AdminExceptionFilterStatus } from '../../src/services/adminDocumentService.ts';
import type { MarksEntryStatus } from '../../src/services/marksService.ts';
import type { AppEnv } from '../config/env.ts';
import { createRequireAuth } from '../middleware/auth.ts';
import { createAdminWriteLimiter } from '../middleware/rateLimit.ts';
import { requireRole } from '../middleware/role.ts';
import { createAcademicJsonUploadMiddleware } from '../middleware/upload.ts';
import { validateBody } from '../middleware/validateRequest.ts';
import type { ServerRepositories } from '../repositories/index.ts';
import { academicDataService } from '../services/academicDataService.ts';
import { serverAdminDocumentService } from '../services/adminDocumentService.ts';
import {
  serverAdminPaymentService,
  type ServerAdminPaymentFilters,
} from '../services/adminPaymentService.ts';
import { badRequest } from '../utils/AppError.ts';
import { serverAdmitCardService } from '../services/admitCardService.ts';
import { serverExamCenterService } from '../services/examCenterService.ts';
import { serverMarksService } from '../services/marksService.ts';
import { serverResultConfigService } from '../services/resultConfigService.ts';
import { serverResultService } from '../services/resultService.ts';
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
    autoAllocateAndPublish: z.boolean().optional(),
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

const resultConfigPayloadSchema = z.object({
  marksDistribution: z.object({
    sections: z.array(
      z.object({
        id: z.string().optional(),
        name: z.string(),
        maxMarks: z.number(),
      })
    ),
    totalMaxMarks: z.number().optional(),
  }),
  passMark: z.number(),
  enableGpaScale: z.boolean(),
  gradingScale: z.array(
    z.object({
      minMarks: z.number(),
      maxMarks: z.number(),
      grade: z.string(),
      gpa: z.number(),
    })
  ),
  tieBreakers: z.array(z.string()),
  unresolvedTiePolicy: z.string().optional(),
});

const saveResultConfigSchema = z.union([
  z
    .object({
      config: resultConfigPayloadSchema,
      reason: z.string().optional(),
    })
    .strict(),
  resultConfigPayloadSchema.extend({
    reason: z.string().optional(),
  }),
]);

const resetResultConfigSchema = z
  .object({
    reason: z.string().optional(),
  })
  .strict()
  .optional()
  .default({});

const saveMarksSchema = z
  .object({
    sectionMarks: z.record(z.string(), z.unknown()).optional(),
    sectionScores: z.record(z.string(), z.unknown()).optional(),
  })
  .strict()
  .refine(
    (data) => data.sectionMarks !== undefined || data.sectionScores !== undefined,
    { message: 'sectionMarks is required.' }
  );

const importMarksSchema = z
  .object({
    rows: z.array(
      z.object({
        rowNumber: z.number().optional(),
        rollNumber: z.string(),
        isAbsent: z.boolean().optional(),
        sectionMarks: z.record(z.string(), z.unknown()).optional().default({}),
      })
    ),
  })
  .strict();

const resolveTieSchema = z
  .object({
    groupId: z.string().min(1, 'Tie group ID is required.'),
    orderedApplicationIds: z.array(z.string()),
    reason: z.string(),
  })
  .strict();

const correctMarksSchema = z
  .object({
    rollNumber: z.string().min(1, 'Roll number is required.'),
    sectionScores: z.record(z.string(), z.unknown()),
    reason: z.string(),
  })
  .strict();

export function createAdminRouter(repos: ServerRepositories, appEnv: AppEnv): Router {
  const router = Router();
  const requireAuth = createRequireAuth(repos, appEnv);
  const adminWriteLimiter = createAdminWriteLimiter();
  const uploadAcademicJson = createAcademicJsonUploadMiddleware(appEnv);

  const confirmAcademicImportSchema = z
    .object({
      previewToken: z.string().uuid('Invalid preview token format.'),
    })
    .strict();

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

  // Bulk Academic JSON Upload, Validation Preview, Confirmation, Records & Import History
  router.get('/academic-data/stats', async (_req, res, next) => {
    try {
      res.set('Cache-Control', 'no-store');
      const stats = await academicDataService.getStats(appEnv);
      res.json(stats);
    } catch (error) {
      next(error);
    }
  });

  router.get('/academic-data/records', async (req, res, next) => {
    try {
      res.set('Cache-Control', 'no-store');
      const rawPage = Number.parseInt(String(req.query.page ?? '1'), 10);
      const rawLimit = Number.parseInt(String(req.query.limit ?? '20'), 10);
      const page = Number.isFinite(rawPage) && rawPage > 0 ? rawPage : 1;
      const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(100, rawLimit) : 20;

      const result = await academicDataService.listRecords(appEnv, {
        page,
        limit,
        search: typeof req.query.search === 'string' ? req.query.search : undefined,
        board: typeof req.query.board === 'string' ? req.query.board : undefined,
      });
      res.json(result);
    } catch (error) {
      next(error);
    }
  });

  router.get('/academic-data/history', async (req, res, next) => {
    try {
      res.set('Cache-Control', 'no-store');
      const rawPage = Number.parseInt(String(req.query.page ?? '1'), 10);
      const rawLimit = Number.parseInt(String(req.query.limit ?? '10'), 10);
      const page = Number.isFinite(rawPage) && rawPage > 0 ? rawPage : 1;
      const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(50, rawLimit) : 10;

      const result = await academicDataService.listImportHistory(appEnv, {
        page,
        limit,
      });
      res.json(result);
    } catch (error) {
      next(error);
    }
  });

  router.post('/academic-data/validate', uploadAcademicJson, async (req, res, next) => {
    try {
      if (!req.file) {
        throw badRequest('Please select a .json file to upload.', 'MISSING_FILE', {
          file: 'Please select a .json file to upload.',
        });
      }

      const preview = await academicDataService.validateAndStageUpload(appEnv, {
        tempFilePath: req.file.path,
        filename: req.file.originalname,
        fileSizeBytes: req.file.size,
        adminId: req.user!.id,
        adminEmail: req.currentUser?.email,
      });
      res.json(preview);
    } catch (error) {
      if (req.file?.path) {
        await fs.unlink(req.file.path).catch(() => undefined);
      }
      next(error);
    }
  });

  router.post(
    '/academic-data/confirm',
    validateBody(confirmAcademicImportSchema),
    async (req, res, next) => {
      try {
        const body = req.body as z.infer<typeof confirmAcademicImportSchema>;
        const result = await academicDataService.confirmImport(appEnv, {
          previewToken: body.previewToken,
          adminId: req.user!.id,
          adminEmail: req.currentUser?.email,
        });

        await repos.auditLogs
          .insert({
            id: `audit_${crypto.randomUUID()}`,
            actorUserId: req.user!.id,
            entityType: 'ACADEMIC_IMPORT',
            entityId: result.importEntry.importId,
            action: 'IMPORT_ACADEMIC_DATASET',
            reason: `Imported ${result.importEntry.importedCount} student academic record(s) from ${result.importEntry.filename}.`,
            beforeSnapshot: JSON.stringify({
              totalStoredRecords: Math.max(
                0,
                result.totalStoredRecords - result.importEntry.importedCount
              ),
            }),
            afterSnapshot: JSON.stringify({
              totalStoredRecords: result.totalStoredRecords,
              importEntry: {
                importId: result.importEntry.importId,
                filename: result.importEntry.filename,
                totalRecords: result.importEntry.totalRecords,
                importedCount: result.importEntry.importedCount,
                duplicateCount: result.importEntry.duplicateCount,
                invalidCount: result.importEntry.invalidCount,
              },
            }),
            createdAt: result.importEntry.importedAt,
          })
          .catch(() => undefined);

        res.status(201).json(result);
      } catch (error) {
        next(error);
      }
    }
  );

  router.delete('/academic-data/preview/:previewToken', async (req, res, next) => {
    try {
      await academicDataService.cancelPreview(appEnv, String(req.params.previewToken));
      res.status(204).send();
    } catch (error) {
      next(error);
    }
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
          req.user!.id,
          { autoAllocateAndPublish: body.autoAllocateAndPublish }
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

  // Step B8: Result Settings, Marks Entry & Bulk Import, Calculation, Ties, Publish & Corrections
  router.get('/programs/:programId/result-config', async (req, res, next) => {
    try {
      res.set('Cache-Control', 'no-store');
      const state = await serverResultConfigService.getConfig(
        repos,
        String(req.params.programId)
      );
      res.json(state);
    } catch (error) {
      next(error);
    }
  });

  router.put(
    '/programs/:programId/result-config',
    validateBody(saveResultConfigSchema),
    async (req, res, next) => {
      try {
        const body = req.body as z.infer<typeof saveResultConfigSchema>;
        const rawConfig = ('config' in body ? body.config : body) as ResultConfig;
        const result = await serverResultConfigService.saveConfig(
          repos,
          String(req.params.programId),
          rawConfig,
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
    '/programs/:programId/result-config/reset',
    validateBody(resetResultConfigSchema),
    async (req, res, next) => {
      try {
        const body = req.body as z.infer<typeof resetResultConfigSchema>;
        const result = await serverResultConfigService.resetToDefaults(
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

  router.get('/programs/:programId/marks/summary', async (req, res, next) => {
    try {
      res.set('Cache-Control', 'no-store');
      const summary = await serverMarksService.getEntrySummary(
        repos,
        String(req.params.programId)
      );
      res.json(summary);
    } catch (error) {
      next(error);
    }
  });

  router.get('/programs/:programId/marks', async (req, res, next) => {
    try {
      res.set('Cache-Control', 'no-store');
      const rawPage = Number.parseInt(String(req.query.page ?? '1'), 10);
      const rawLimit = Number.parseInt(String(req.query.limit ?? '50'), 10);
      const page = Number.isFinite(rawPage) && rawPage > 0 ? rawPage : 1;
      const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(100, rawLimit) : 50;

      const rawStatus =
        typeof req.query.status === 'string'
          ? req.query.status.trim().toUpperCase()
          : 'ALL';
      const status: 'ALL' | MarksEntryStatus =
        rawStatus === 'ENTERED' || rawStatus === 'ABSENT' || rawStatus === 'MISSING'
          ? rawStatus
          : 'ALL';

      const result = await serverMarksService.listEntryRows(
        repos,
        String(req.params.programId),
        {
          search: typeof req.query.search === 'string' ? req.query.search : undefined,
          status,
          page,
          limit,
        }
      );
      res.json(result);
    } catch (error) {
      next(error);
    }
  });

  // Register /marks/import BEFORE /marks/:rollNumber
  router.post(
    '/programs/:programId/marks/import',
    validateBody(importMarksSchema),
    async (req, res, next) => {
      try {
        const body = req.body as z.infer<typeof importMarksSchema>;
        const result = await serverMarksService.importMarks(
          repos,
          String(req.params.programId),
          body.rows.map((r) => ({
            rowNumber: r.rowNumber,
            rollNumber: r.rollNumber,
            isAbsent: r.isAbsent,
            sectionMarks: r.sectionMarks ?? {},
          })),
          req.user!.id
        );
        res.json(result);
      } catch (error) {
        next(error);
      }
    }
  );

  router.put(
    '/programs/:programId/marks/:rollNumber',
    validateBody(saveMarksSchema),
    async (req, res, next) => {
      try {
        const body = req.body as z.infer<typeof saveMarksSchema>;
        const marks = await serverMarksService.saveMarks(
          repos,
          String(req.params.programId),
          String(req.params.rollNumber),
          body.sectionMarks ?? body.sectionScores ?? {},
          req.user!.id
        );
        res.json({ marks });
      } catch (error) {
        next(error);
      }
    }
  );

  router.post(
    '/programs/:programId/marks/:rollNumber/absent',
    validateBody(emptyBodySchema),
    async (req, res, next) => {
      try {
        const marks = await serverMarksService.markAbsent(
          repos,
          String(req.params.programId),
          String(req.params.rollNumber),
          req.user!.id
        );
        res.json({ marks });
      } catch (error) {
        next(error);
      }
    }
  );

  router.get('/programs/:programId/results/status', async (req, res, next) => {
    try {
      res.set('Cache-Control', 'no-store');
      const status = await serverResultService.getResultStatus(
        repos,
        String(req.params.programId)
      );
      res.json(status);
    } catch (error) {
      next(error);
    }
  });

  router.get('/programs/:programId/results/merit-list', async (req, res, next) => {
    try {
      res.set('Cache-Control', 'no-store');
      const merit = await serverResultService.getMeritList(
        repos,
        String(req.params.programId)
      );
      res.json(merit);
    } catch (error) {
      next(error);
    }
  });

  router.get('/programs/:programId/results/audit-logs', async (req, res, next) => {
    try {
      res.set('Cache-Control', 'no-store');
      const logs = await serverResultService.listCorrectionAuditLogs(
        repos,
        String(req.params.programId)
      );
      res.json({ logs });
    } catch (error) {
      next(error);
    }
  });

  router.get('/programs/:programId/results/export.csv', async (req, res, next) => {
    try {
      const programId = String(req.params.programId);
      const rawPass =
        typeof req.query.passStatus === 'string'
          ? req.query.passStatus.trim().toUpperCase()
          : 'ALL';
      const passStatus =
        rawPass === 'PASS' || rawPass === 'FAIL' || rawPass === 'ABSENT'
          ? rawPass
          : 'ALL';
      const tieOnly =
        req.query.tieOnly === 'true' ||
        req.query.tieOnly === '1' ||
        req.query.tie === 'true' ||
        req.query.tie === '1';
      const meritOnly = req.query.meritOnly === 'true' || req.query.meritOnly === '1';

      const csv = await serverResultService.exportResultsCsv(repos, programId, {
        search: typeof req.query.search === 'string' ? req.query.search : undefined,
        passStatus,
        tieOnly,
        meritOnly,
      });
      const fileDate = new Date().toISOString().slice(0, 10);

      res.set('Content-Type', 'text/csv; charset=utf-8');
      res.set(
        'Content-Disposition',
        `attachment; filename="aams-results-${programId}-${fileDate}.csv"`
      );
      res.set('X-Content-Type-Options', 'nosniff');
      res.set('Cache-Control', 'private, no-store');
      res.send(csv);
    } catch (error) {
      next(error);
    }
  });

  router.get('/programs/:programId/results', async (req, res, next) => {
    try {
      res.set('Cache-Control', 'no-store');
      const rawPage = Number.parseInt(String(req.query.page ?? '1'), 10);
      const rawLimit = Number.parseInt(String(req.query.limit ?? '50'), 10);
      const page = Number.isFinite(rawPage) && rawPage > 0 ? rawPage : 1;
      const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(100, rawLimit) : 50;

      const rawPass =
        typeof req.query.passStatus === 'string'
          ? req.query.passStatus.trim().toUpperCase()
          : 'ALL';
      const passStatus =
        rawPass === 'PASS' || rawPass === 'FAIL' || rawPass === 'ABSENT'
          ? rawPass
          : 'ALL';
      const tieOnly =
        req.query.tieOnly === 'true' ||
        req.query.tieOnly === '1' ||
        req.query.tie === 'true' ||
        req.query.tie === '1';

      const result = await serverResultService.listResults(
        repos,
        String(req.params.programId),
        {
          search: typeof req.query.search === 'string' ? req.query.search : undefined,
          passStatus,
          tieOnly,
          page,
          limit,
        }
      );
      res.json(result);
    } catch (error) {
      next(error);
    }
  });

  router.post(
    '/programs/:programId/results/calculate',
    validateBody(emptyBodySchema),
    async (req, res, next) => {
      try {
        const result = await serverResultService.calculateResults(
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
    '/programs/:programId/results/resolve-tie',
    validateBody(resolveTieSchema),
    async (req, res, next) => {
      try {
        const body = req.body as z.infer<typeof resolveTieSchema>;
        await serverResultService.resolveTie(
          repos,
          String(req.params.programId),
          body.groupId,
          body.orderedApplicationIds,
          body.reason,
          req.user!.id
        );
        res.json({ resolved: true });
      } catch (error) {
        next(error);
      }
    }
  );

  router.post(
    '/programs/:programId/results/publish',
    validateBody(emptyBodySchema),
    async (req, res, next) => {
      try {
        const result = await serverResultService.publishResults(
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
    '/programs/:programId/results/unpublish',
    validateBody(unpublishReasonSchema),
    async (req, res, next) => {
      try {
        const body = req.body as z.infer<typeof unpublishReasonSchema>;
        const result = await serverResultService.unpublishResults(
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

  router.post(
    '/programs/:programId/results/correct',
    validateBody(correctMarksSchema),
    async (req, res, next) => {
      try {
        const body = req.body as z.infer<typeof correctMarksSchema>;
        const result = await serverResultService.correctMarks(
          repos,
          String(req.params.programId),
          body.rollNumber,
          body.sectionScores,
          body.reason,
          req.user!.id
        );
        res.json(result);
      } catch (error) {
        next(error);
      }
    }
  );

  router.get('/board-records', async (_req, res, next) => {
    try {
      const records = await repos.boardRecords.list();
      res.json({ records });
    } catch (error) {
      next(error);
    }
  });

  router.post('/board-records', async (req, res, next) => {
    try {
      const bodySchema = z.object({
        mode: z.enum(['merge', 'replace']),
        records: z
          .array(
            z.object({
              studentName: z.string().optional(),
              sscBoard: z.string().trim().min(1),
              sscRoll: z.string().trim().min(1),
              sscYear: z.number().int(),
              sscGroup: z.enum(['SCIENCE', 'HUMANITIES', 'BUSINESS']),
              sscGpa: z.number().min(0).max(5),
              hscBoard: z.string().trim().min(1),
              hscRoll: z.string().trim().min(1),
              hscYear: z.number().int(),
              hscGroup: z.enum(['SCIENCE', 'HUMANITIES', 'BUSINESS']),
              hscGpa: z.number().min(0).max(5),
            })
          )
          .min(1),
      });

      const parsed = bodySchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: {
            code: 'VALIDATION_ERROR',
            message: parsed.error.issues[0]?.message ?? 'Invalid board records payload.',
          },
        });
        return;
      }

      const now = new Date().toISOString();
      const { mode, records } = parsed.data;

      const keyOf = (r: Pick<BoardStudentRecord, 'sscBoard' | 'sscRoll' | 'hscBoard' | 'hscRoll'>) =>
        [
          r.sscBoard.trim().toLowerCase(),
          r.sscRoll.trim().toLowerCase(),
          r.hscBoard.trim().toLowerCase(),
          r.hscRoll.trim().toLowerCase(),
        ].join('|');

      const summary = await repos.store.withSnapshotRollback(['boardRecords'], async () => {
        const existing = await repos.boardRecords.list();

        if (mode === 'replace') {
          for (const item of existing) {
            await repos.boardRecords.remove(item.id);
          }
          for (const input of records) {
            await repos.boardRecords.insert({
              id: `brd_${crypto.randomUUID()}`,
              ...input,
              uploadedAt: now,
            });
          }
          return {
            totalCount: records.length,
            addedCount: records.length,
            updatedCount: 0,
          };
        }

        const byKey = new Map<string, BoardStudentRecord>();
        existing.forEach((item) => byKey.set(keyOf(item), item));

        let addedCount = 0;
        let updatedCount = 0;

        for (const input of records) {
          const key = keyOf(input);
          const prev = byKey.get(key);
          if (prev) {
            updatedCount += 1;
            const updated = await repos.boardRecords.update(prev.id, {
              ...input,
              uploadedAt: now,
            });
            byKey.set(key, updated);
          } else {
            addedCount += 1;
            const inserted = await repos.boardRecords.insert({
              id: `brd_${crypto.randomUUID()}`,
              ...input,
              uploadedAt: now,
            });
            byKey.set(key, inserted);
          }
        }

        return {
          totalCount: byKey.size,
          addedCount,
          updatedCount,
        };
      });

      res.json(summary);
    } catch (error) {
      next(error);
    }
  });

  router.delete('/board-records', async (_req, res, next) => {
    try {
      await repos.store.withSnapshotRollback(['boardRecords'], async () => {
        const existing = await repos.boardRecords.list();
        for (const item of existing) {
          await repos.boardRecords.remove(item.id);
        }
      });
      res.json({ ok: true });
    } catch (error) {
      next(error);
    }
  });

  return router;
}


