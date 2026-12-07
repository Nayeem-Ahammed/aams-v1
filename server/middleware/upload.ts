import type { NextFunction, Request, Response } from 'express';
import multer from 'multer';
import { DOCUMENT_RULES } from '../../src/data/documentRules.ts';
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
        next(
          new AppError(
            413,
            'PAYLOAD_TOO_LARGE',
            `Uploaded file exceeds the maximum allowed size (${Math.round(MAX_UPLOAD_BYTES / (1024 * 1024))} MB).`,
            { file: 'Uploaded file exceeds the maximum allowed size.' }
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
