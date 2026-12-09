import cookieParser from 'cookie-parser';
import express, { type Express } from 'express';
import helmet from 'helmet';
import { env as defaultEnv, type AppEnv } from './config/env.ts';
import { createCsrfProtection } from './middleware/csrf.ts';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.ts';
import { createRepositories, type ServerRepositories } from './repositories/index.ts';
import { JsonStore } from './repositories/jsonStore.ts';
import { createAdminRouter } from './routes/adminRoutes.ts';
import { createApplicantRouter } from './routes/applicantRoutes.ts';
import { createAuthRouter } from './routes/authRoutes.ts';
import { createDocumentRouter } from './routes/documentRoutes.ts';
import { createHealthRouter } from './routes/healthRoutes.ts';
import { createNotificationRouter } from './routes/notificationRoutes.ts';
import { createPaymentRouter } from './routes/paymentRoutes.ts';
import {
  createPublicEligibilityRouter,
  createPublicRouter,
} from './routes/publicRoutes.ts';

export interface CreateAppOptions {
  env?: AppEnv;
  mountApiFallbacks?: boolean;
  repos?: ServerRepositories;
}

export function createApp(options: CreateAppOptions = {}): Express {
  const appEnv = options.env ?? defaultEnv;
  const isDev = appEnv.NODE_ENV !== 'production';
  const repos = options.repos ?? createRepositories(new JsonStore(appEnv.DATA_DIR));

  const app = express();

  // Required behind Cloud Run / AI Studio TLS proxy for accurate req.secure & IPs
  app.set('trust proxy', 1);

  // Relax CSP in dev for Vite inline scripts, and allow /admit-card.html assets in production
  app.use(
    helmet({
      contentSecurityPolicy: isDev
        ? false
        : {
            directives: {
              defaultSrc: ["'self'"],
              scriptSrc: ["'self'", "'unsafe-inline'", 'https://cdnjs.cloudflare.com'],
              styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
              fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
              imgSrc: ["'self'", 'data:', 'blob:'],
              connectSrc: ["'self'"],
              objectSrc: ["'none'"],
              frameAncestors: ["'self'", 'https:'],
            },
          },
      xFrameOptions: false,
    })
  );

  app.use(cookieParser());
  app.use(express.json({ limit: '1mb' }));

  // B1 health and DEV-ONLY smoke endpoints
  app.use('/api/health', createHealthRouter(appEnv.DATA_DIR));

  // Public unauthenticated reference data reads (cycles, programs, notices)
  app.use('/api', createPublicRouter(repos, appEnv));

  // Enforce CSRF double-submit + Origin validation on all state-changing API requests
  app.use('/api', createCsrfProtection(appEnv));

  app.use('/api', createPublicEligibilityRouter(repos, appEnv));
  app.use('/api/auth', createAuthRouter(repos, appEnv));
  app.use('/api/applicant', createApplicantRouter(repos, appEnv));
  app.use('/api', createDocumentRouter(repos, appEnv));
  app.use('/api', createPaymentRouter(repos, appEnv));
  app.use('/api/notifications', createNotificationRouter(repos, appEnv));
  app.use('/api/admin', createAdminRouter(repos, appEnv));

  if (options.mountApiFallbacks !== false) {
    app.use('/api', notFoundHandler);
    app.use(errorHandler);
  }

  return app;
}
