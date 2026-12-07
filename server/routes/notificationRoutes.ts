import { Router } from 'express';
import type { AppEnv } from '../config/env.ts';
import { createRequireAuth } from '../middleware/auth.ts';
import type { ServerRepositories } from '../repositories/index.ts';
import { forbidden, notFound } from '../utils/AppError.ts';

export function createNotificationRouter(repos: ServerRepositories, appEnv: AppEnv): Router {
  const router = Router();
  const requireAuth = createRequireAuth(repos, appEnv);

  router.use(requireAuth);

  router.get('/', async (req, res, next) => {
    try {
      const userId = req.user!.id;
      const unreadOnly = req.query.unreadOnly === 'true';

      const items = await repos.notifications.find((n) => {
        if (n.userId !== userId) return false;
        if (unreadOnly && n.isRead) return false;
        return true;
      });

      items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      res.json({ notifications: items });
    } catch (error) {
      next(error);
    }
  });

  router.patch('/:id/read', async (req, res, next) => {
    try {
      const existing = await repos.notifications.getById(req.params.id);
      if (!existing) {
        throw notFound('Notification not found.');
      }
      if (existing.userId !== req.user!.id) {
        throw forbidden('Access denied: you cannot modify another user notification.');
      }

      const updated = await repos.notifications.update(existing.id, { isRead: true });
      res.json({ notification: updated });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
