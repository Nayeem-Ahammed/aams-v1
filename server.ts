import fs from 'node:fs/promises';
import path from 'node:path';
import express from 'express';
import { createServer as createViteServer } from 'vite';
import { createApp } from './server/app.ts';
import { env } from './server/config/env.ts';
import { seedDatabase } from './server/config/seedDatabase.ts';
import { errorHandler, notFoundHandler } from './server/middleware/errorHandler.ts';
import { createRepositories } from './server/repositories/index.ts';
import { JsonStore } from './server/repositories/jsonStore.ts';
import { ensureDir } from './server/utils/atomicFile.ts';

async function startServer(): Promise<void> {
  // Ensure runtime directories and seed data exist idempotently on startup
  await ensureDir(env.DATA_DIR);
  await ensureDir(env.UPLOAD_DIR);

  const repos = createRepositories(new JsonStore(env.DATA_DIR));
  await seedDatabase(repos, env);

  const app = createApp({ env, repos, mountApiFallbacks: false });

  // Return JSON 404 for unknown /api/* paths before SPA fallback
  app.use('/api', notFoundHandler);

  if (env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', async (_req, res, next) => {
      try {
        const indexPath = path.join(distDir, 'index.html');
        const html = await fs.readFile(indexPath, 'utf8');
        res.status(200).type('html').send(html);
      } catch (err) {
        next(err);
      }
    });
  }

  app.use(errorHandler);

  app.listen(env.PORT, '0.0.0.0', () => {
    console.log(`AAMS server listening on http://0.0.0.0:${env.PORT} (${env.NODE_ENV})`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start AAMS server:', err);
  process.exit(1);
});
