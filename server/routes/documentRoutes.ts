import fs from 'node:fs/promises';
import { Router } from 'express';
import type { AppEnv } from '../config/env.ts';
import { createRequireAuth } from '../middleware/auth.ts';
import { createDocumentUploadLimiter } from '../middleware/rateLimit.ts';
import { requireRole } from '../middleware/role.ts';
import { uploadSingleDocument } from '../middleware/upload.ts';
import type { ServerRepositories } from '../repositories/index.ts';
import { serverDocumentService } from '../services/documentService.ts';
import { checkServerHumanPresence } from '../services/photoVerification.ts';
import { badRequest } from '../utils/AppError.ts';
import { validateDocumentBuffer } from '../utils/fileValidation.ts';

function buildContentDisposition(fileName: string, download: boolean): string {
  const mode = download ? 'attachment' : 'inline';
  const asciiFallback = (fileName || 'document')
    .replace(/[\r\n"\\;]/g, '_')
    .replace(/[^\x20-\x7e]/g, '_');
  const encoded = encodeURIComponent(fileName || 'document');
  return `${mode}; filename="${asciiFallback}"; filename*=UTF-8''${encoded}`;
}

export function createDocumentRouter(repos: ServerRepositories, appEnv: AppEnv): Router {
  const router = Router();
  const requireAuth = createRequireAuth(repos, appEnv);
  const uploadLimiter = createDocumentUploadLimiter();

  router.post(
    '/documents/verify-human-photo',
    uploadLimiter,
    uploadSingleDocument,
    async (req, res, next) => {
      try {
        if (!req.file) {
          throw badRequest('Please select a photo to verify.', 'VALIDATION_ERROR', {
            file: 'Please select a photo to verify.',
          });
        }
        const validated = validateDocumentBuffer('PHOTO', req.file.buffer);
        const simulate =
          typeof req.body?.simulate === 'string' ? req.body.simulate : undefined;
        const humanDetected =
          typeof req.body?.humanDetected === 'string' ? req.body.humanDetected : undefined;

        const result = await checkServerHumanPresence(
          {
            originalName: req.file.originalname,
            buffer: req.file.buffer,
            mimeType: validated.mimeType,
            simulate,
            humanDetected,
          },
          appEnv
        );
        res.json(result);
      } catch (error) {
        next(error);
      }
    }
  );

  router.get('/applications/:id/documents', requireAuth, async (req, res, next) => {
    try {
      res.set('Cache-Control', 'no-store');
      const data = await serverDocumentService.getApplicationDocuments(
        repos,
        String(req.params.id),
        req.user!,
        appEnv
      );
      res.json(data);
    } catch (error) {
      next(error);
    }
  });

  // Register /verify before /:docType so "verify" is never parsed as a docType
  router.post(
    '/applications/:id/documents/verify',
    requireAuth,
    requireRole('APPLICANT'),
    async (req, res, next) => {
      try {
        const result = await serverDocumentService.verifyApplicationDocuments(
          repos,
          String(req.params.id),
          req.user!,
          appEnv
        );
        res.json(result);
      } catch (error) {
        next(error);
      }
    }
  );

  router.post(
    '/applications/:id/documents/:docType',
    requireAuth,
    requireRole('APPLICANT'),
    uploadLimiter,
    uploadSingleDocument,
    async (req, res, next) => {
      try {
        if (!req.file) {
          throw badRequest('Please select a file to upload.', 'VALIDATION_ERROR', {
            file: 'Please select a file to upload.',
          });
        }
        const simulate =
          typeof req.body?.simulate === 'string' ? req.body.simulate : undefined;
        const humanDetected =
          typeof req.body?.humanDetected === 'string' ? req.body.humanDetected : undefined;

        const result = await serverDocumentService.uploadDocument(
          repos,
          appEnv,
          String(req.params.id),
          String(req.params.docType),
          {
            buffer: req.file.buffer,
            originalname: req.file.originalname,
          },
          req.user!,
          simulate,
          humanDetected
        );

        res.status(201).json(result);
      } catch (error) {
        next(error);
      }
    }
  );

  router.delete(
    '/documents/:documentId',
    requireAuth,
    requireRole('APPLICANT'),
    async (req, res, next) => {
      try {
        await serverDocumentService.removeDocument(
          repos,
          appEnv,
          String(req.params.documentId),
          req.user!
        );
        res.json({ deleted: true });
      } catch (error) {
        next(error);
      }
    }
  );

  router.get('/documents/:documentId/file', requireAuth, async (req, res, next) => {
    try {
      const { document, filePath } = await serverDocumentService.getDocumentFileForActor(
        repos,
        appEnv,
        String(req.params.documentId),
        req.user!,
        'file'
      );

      const bytes = await fs.readFile(filePath);
      const isDownload = req.query.download === '1' || req.query.download === 'true';

      res.set('Content-Type', document.mimeType);
      res.set('X-Content-Type-Options', 'nosniff');
      res.set('Cache-Control', 'private, no-store');
      res.set('Content-Disposition', buildContentDisposition(document.fileName, isDownload));
      res.send(bytes);
    } catch (error) {
      next(error);
    }
  });

  router.get('/documents/:documentId/thumbnail', requireAuth, async (req, res, next) => {
    try {
      const { document, filePath } = await serverDocumentService.getDocumentFileForActor(
        repos,
        appEnv,
        String(req.params.documentId),
        req.user!,
        'thumbnail'
      );

      const bytes = await fs.readFile(filePath);

      res.set('Content-Type', document.mimeType);
      res.set('X-Content-Type-Options', 'nosniff');
      res.set('Cache-Control', 'private, no-store');
      res.send(bytes);
    } catch (error) {
      next(error);
    }
  });

  return router;
}
