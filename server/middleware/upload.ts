import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { NextFunction, Request, Response } from 'express';
import multer from 'multer';
import { DOCUMENT_RULES } from '../../src/data/documentRules.ts';
import type { AppEnv } from '../config/env.ts';
import { AppError, badRequest } from '../utils/AppError.ts';

// Derive max multipart limit directly from shared documentRules.ts (largest allowed rule)
const MAX_UPLOAD_BYTES = Math.max(
  ...Object.values(DOCUMENT_RULES).map((rule) => rule.maxSizeBytes)
);

const multerSingleFile = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_UPLOAD_BYTES,
    files: 1,
  },
}).single('file');

export function uploadSingleDocument(req: Request, res: Response, next: NextFunction): void {
  multerSingleFile(req, res, (err: unknown) => {
    if (!err) {
      next();
      return;
    }

    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        const limitLabel =
          MAX_UPLOAD_BYTES >= 1024 * 1024
            ? `${Math.round(MAX_UPLOAD_BYTES / (1024 * 1024))} MB`
            : `${Math.round(MAX_UPLOAD_BYTES / 1024)} KB`;
        next(
          new AppError(
            413,
            'PAYLOAD_TOO_LARGE',
            `Uploaded file exceeds the maximum allowed size (${limitLabel}).`,
            { file: `Uploaded file exceeds the ${limitLabel} size limit.` }
          )
        );
        return;
      }
      next(
        badRequest(err.message || 'Invalid multipart file upload.', 'VALIDATION_ERROR', {
          file: err.message || 'Invalid file upload.',
        })
      );
      return;
    }

    next(
      badRequest('Unable to process uploaded file.', 'VALIDATION_ERROR', {
        file: 'Unable to process uploaded file.',
      })
    );
  });
}

const ALLOWED_JSON_MIMES = new Set([
  'application/json',
  'text/json',
  'text/plain',
  'application/octet-stream',
  '',
]);

export function createAcademicJsonUploadMiddleware(appEnv: AppEnv) {
  const rawUploadDir = path.resolve(appEnv.UPLOAD_DIR, 'academic-raw');

  const storage = multer.diskStorage({
    destination: (_req, _file, cb) => {
      try {
        fs.mkdirSync(rawUploadDir, { recursive: true });
        cb(null, rawUploadDir);
      } catch (err) {
        cb(err as Error, rawUploadDir);
      }
    },
    filename: (_req, _file, cb) => {
      cb(null, `acad_${crypto.randomUUID()}.json`);
    },
  });

  const uploader = multer({
    storage,
    limits: {
      fileSize: appEnv.MAX_FILE_SIZE_BYTES,
      files: 1,
    },
    fileFilter: (_req, file, cb) => {
      const ext = path.extname(file.originalname || '').toLowerCase();
      const mime = (file.mimetype || '').toLowerCase().split(';')[0].trim();
      if (ext !== '.json' || !ALLOWED_JSON_MIMES.has(mime)) {
        cb(
          badRequest('Only .json files are allowed for academic dataset upload.', 'INVALID_FILE_TYPE', {
            file: 'Only .json files are allowed.',
          })
        );
        return;
      }
      cb(null, true);
    },
  }).single('file');

  return function uploadAcademicJson(req: Request, res: Response, next: NextFunction): void {
    uploader(req, res, (err: unknown) => {
      if (!err) {
        next();
        return;
      }
      if (err instanceof AppError) {
        next(err);
        return;
      }
      if (err instanceof multer.MulterError) {
        if (err.code === 'LIMIT_FILE_SIZE') {
          const limitMb = (appEnv.MAX_FILE_SIZE_BYTES / (1024 * 1024)).toFixed(2);
          next(
            new AppError(
              413,
              'PAYLOAD_TOO_LARGE',
              `Uploaded JSON file exceeds MAX_FILE_SIZE_BYTES (${limitMb} MB).`,
              { file: `File exceeds the ${limitMb} MB size limit.` }
            )
          );
          return;
        }
        next(
          badRequest(err.message || 'Invalid JSON upload.', 'VALIDATION_ERROR', {
            file: err.message || 'Invalid JSON upload.',
          })
        );
        return;
      }

      next(
        badRequest('Unable to process uploaded JSON file.', 'VALIDATION_ERROR', {
          file: 'Unable to process uploaded JSON file.',
        })
      );
    });
  };
}
