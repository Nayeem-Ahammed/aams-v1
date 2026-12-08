import { Router } from 'express';
import { z } from 'zod';
import { findMatchingBoardRecord } from '../../src/services/boardRecordService.ts';
import { evaluateEligibility } from '../../src/services/eligibilityEngine.ts';
import { createPublicReadLimiter } from '../middleware/rateLimit.ts';
import type { ServerRepositories } from '../repositories/index.ts';
import { serverCycleService } from '../services/cycleService.ts';
import { serverNoticeService } from '../services/noticeService.ts';
import { serverProgramService } from '../services/programService.ts';

// Short Zod schema ignoring extra/unknown query parameters
const cycleFilterQuerySchema = z.object({
  cycleId: z
    .string()
    .trim()
    .transform((v) => (v.length > 0 ? v : undefined))
    .optional(),
});

function parseCycleQuery(rawQuery: unknown): string | undefined {
  const parsed = cycleFilterQuerySchema.safeParse(rawQuery);
  return parsed.success ? parsed.data.cycleId : undefined;
}

export function createPublicRouter(repos: ServerRepositories): Router {
  const router = Router();
  const publicReadLimiter = createPublicReadLimiter();

  router.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  router.get('/cycles', publicReadLimiter, async (_req, res, next) => {
    try {
      const cycles = await serverCycleService.listCycles(repos);
      res.json({ cycles });
    } catch (error) {
      next(error);
    }
  });

  router.get('/cycles/active', publicReadLimiter, async (_req, res, next) => {
    try {
      const cycle = await serverCycleService.getActiveCycle(repos);
      res.json({ cycle });
    } catch (error) {
      next(error);
    }
  });

  router.get('/programs', publicReadLimiter, async (req, res, next) => {
    try {
      const cycleId = parseCycleQuery(req.query);
      const programs = await serverProgramService.getProgramsByCycle(repos, cycleId);
      res.json({ programs });
    } catch (error) {
      next(error);
    }
  });

  router.get('/programs/:id', publicReadLimiter, async (req, res, next) => {
    try {
      const program = await serverProgramService.getProgramById(repos, req.params.id);
      res.json({ program });
    } catch (error) {
      next(error);
    }
  });

  router.get('/notices', publicReadLimiter, async (req, res, next) => {
    try {
      const cycleId = parseCycleQuery(req.query);
      const notices = await serverNoticeService.getPublicNotices(repos, cycleId);
      res.json({ notices });
    } catch (error) {
      next(error);
    }
  });

  router.get('/eligibility/status', publicReadLimiter, async (_req, res, next) => {
    try {
      const records = await repos.boardRecords.list();
      res.json({ count: records.length });
    } catch (error) {
      next(error);
    }
  });

  router.get('/eligibility/check', publicReadLimiter, async (req, res, next) => {
    try {
      const querySchema = z.object({
        sscBoard: z.string().trim().min(1, 'SSC board is required.'),
        sscRoll: z.string().trim().min(1, 'SSC roll is required.'),
        sscYear: z.string().trim().optional(),
        hscBoard: z.string().trim().min(1, 'HSC board is required.'),
        hscRoll: z.string().trim().min(1, 'HSC roll is required.'),
        hscYear: z.string().trim().optional(),
      });
      const parsed = querySchema.safeParse(req.query);
      if (!parsed.success) {
        res.status(400).json({
          error: {
            code: 'VALIDATION_ERROR',
            message: parsed.error.issues[0]?.message ?? 'Invalid eligibility lookup parameters.',
          },
        });
        return;
      }

      const [records, cycle] = await Promise.all([
        repos.boardRecords.list(),
        serverCycleService.getActiveCycle(repos),
      ]);

      const matched = findMatchingBoardRecord(records, parsed.data);
      if (!matched || !cycle) {
        res.json({
          found: Boolean(matched),
          totalUploadedRecords: records.length,
          record: matched,
          cycle,
          results: [],
        });
        return;
      }

      const programs = await serverProgramService.getProgramsByCycle(repos, cycle.id);
      const results = programs.map((program) => {
        const evaluation = evaluateEligibility(matched, program);
        return {
          program,
          eligible: evaluation.eligible,
          reasons: evaluation.reasons,
        };
      });

      res.json({
        found: true,
        totalUploadedRecords: records.length,
        record: matched,
        cycle,
        results,
      });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
