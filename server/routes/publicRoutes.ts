import { Router } from 'express';
import { z } from 'zod';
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

  return router;
}
