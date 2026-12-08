import crypto from 'node:crypto';
import path from 'node:path';
import {
  getDocumentRule,
  REQUIRED_DOCUMENT_TYPES,
} from '../../src/data/documentRules.ts';
import type { DocumentType } from '../../src/data/types.ts';
import { AppError, badRequest, forbidden } from './AppError.ts';

export type VerifiedMimeType = 'image/jpeg' | 'image/png' | 'application/pdf';

export interface MagicSignatureResult {
  mimeType: VerifiedMimeType;
  extension: '.jpg' | '.png' | '.pdf';
  label: string;
}

export interface ValidatedFileResult {
  docType: DocumentType;
  mimeType: VerifiedMimeType;
  extension: '.jpg' | '.png' | '.pdf';
  sizeBytes: number;
  fileHash: string;
  width?: number;
  height?: number;
}

export function parseDocumentTypeParam(raw: string): DocumentType {
  const upper = raw.trim().toUpperCase();
  if ((REQUIRED_DOCUMENT_TYPES as readonly string[]).includes(upper)) {
    return upper as DocumentType;
  }
  throw badRequest(
    `Invalid document type "${raw}". Allowed types: ${REQUIRED_DOCUMENT_TYPES.join(', ')}.`,
    'VALIDATION_ERROR'
  );
}

function looksLikeText(bytes: Uint8Array): boolean {
  const sampleLen = Math.min(bytes.length, 256);
  if (sampleLen === 0) return false;
  let printable = 0;
  for (let i = 0; i < sampleLen; i += 1) {
    const b = bytes[i];
    if (b === 0) return false;
    if (b === 0x09 || b === 0x0a || b === 0x0d || (b >= 0x20 && b <= 0x7e)) {
      printable += 1;
    }
  }
  return printable / sampleLen >= 0.85;
}

export function describeDetectedFileType(bytes: Uint8Array): string {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'JPEG image (image/jpeg)';
  }
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'PNG image (image/png)';
  }
  if (
    bytes.length >= 4 &&
    bytes[0] === 0x25 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x44 &&
    bytes[3] === 0x46
  ) {
    return 'PDF document (application/pdf)';
  }
  if (bytes.length >= 2 && bytes[0] === 0x4d && bytes[1] === 0x5a) {
    return 'Windows executable (.exe/.dll)';
  }
  if (
    bytes.length >= 4 &&
    bytes[0] === 0x7f &&
    bytes[1] === 0x45 &&
    bytes[2] === 0x4c &&
    bytes[3] === 0x46
  ) {
    return 'ELF executable';
  }
  if (
    bytes.length >= 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    (bytes[2] === 0x03 || bytes[2] === 0x05 || bytes[2] === 0x07)
  ) {
    return 'ZIP/archive file';
  }
  if (
    bytes.length >= 6 &&
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38
  ) {
    return 'GIF image';
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'WebP image';
  }
  if (bytes.length >= 2 && bytes[0] === 0x42 && bytes[1] === 0x4d) {
    return 'BMP image';
  }
  if (looksLikeText(bytes)) {
    return 'plain text';
  }
  return 'unknown binary format';
}

export function detectMagicSignature(bytes: Uint8Array): MagicSignatureResult | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { mimeType: 'image/jpeg', extension: '.jpg', label: 'JPEG image' };
  }
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return { mimeType: 'image/png', extension: '.png', label: 'PNG image' };
  }
  if (
    bytes.length >= 4 &&
    bytes[0] === 0x25 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x44 &&
    bytes[3] === 0x46
  ) {
    return { mimeType: 'application/pdf', extension: '.pdf', label: 'PDF document' };
  }
  return null;
}

export function parseImageDimensionsFromBuffer(
  buffer: Buffer,
  mimeType: 'image/jpeg' | 'image/png'
): { width: number; height: number } | null {
  if (mimeType === 'image/png') {
    // PNG header (8) + IHDR length (4) + 'IHDR' (4) + width (4) + height (4) = 24 bytes minimum
    if (buffer.length < 24) return null;
    const isIHDR =
      buffer[12] === 0x49 && buffer[13] === 0x48 && buffer[14] === 0x44 && buffer[15] === 0x52;
    if (!isIHDR) return null;

    const width = buffer.readUInt32BE(16);
    const height = buffer.readUInt32BE(20);
    if (width > 0 && height > 0 && width <= 50000 && height <= 50000) {
      return { width, height };
    }
    return null;
  }

  // JPEG SOF marker parser
  if (buffer.length < 4 || buffer[0] !== 0xff || buffer[1] !== 0xd8) {
    return null;
  }

  let offset = 2;
  while (offset + 1 < buffer.length) {
    // Advance until marker prefix 0xFF
    if (buffer[offset] !== 0xff) {
      offset += 1;
      continue;
    }
    while (offset < buffer.length && buffer[offset] === 0xff) {
      offset += 1;
    }
    if (offset >= buffer.length) break;

    const marker = buffer[offset];
    offset += 1;

    // Standalone markers with no payload length
    if (
      marker === 0x00 ||
      marker === 0x01 ||
      marker === 0xd8 ||
      (marker >= 0xd0 && marker <= 0xd7)
    ) {
      continue;
    }
    // EOI or SOS (image scan data follows, no header dimensions after SOS)
    if (marker === 0xd9 || marker === 0xda) {
      break;
    }

    if (offset + 1 >= buffer.length) break;
    const segmentLength = buffer.readUInt16BE(offset);
    if (segmentLength < 2 || offset + segmentLength > buffer.length) {
      break;
    }

    const isSof =
      (marker >= 0xc0 && marker <= 0xc3) ||
      (marker >= 0xc5 && marker <= 0xc7) ||
      (marker >= 0xc9 && marker <= 0xcb) ||
      (marker >= 0xcd && marker <= 0xcf);

    if (isSof && segmentLength >= 7 && offset + 6 < buffer.length) {
      const height = buffer.readUInt16BE(offset + 3);
      const width = buffer.readUInt16BE(offset + 5);
      if (width > 0 && height > 0 && width <= 50000 && height <= 50000) {
        return { width, height };
      }
      return null;
    }

    offset += segmentLength;
  }

  return null;
}

export function validateDocumentBuffer(
  docType: DocumentType,
  buffer: Buffer
): ValidatedFileResult {
  const rule = getDocumentRule(docType);

  if (!buffer || buffer.length === 0) {
    throw badRequest('Selected file appears to be empty.', 'VALIDATION_ERROR', {
      file: 'Selected file appears to be empty.',
    });
  }

  if (buffer.length > rule.maxSizeBytes) {
    const message = `${rule.label} exceeds the maximum allowed size of ${rule.maxSizeLabel}.`;
    throw new AppError(413, 'PAYLOAD_TOO_LARGE', message, { file: message });
  }

  const magic = detectMagicSignature(buffer);
  if (!magic) {
    const detected = describeDetectedFileType(buffer);
    const message = `Invalid file content: detected ${detected}. ${rule.label} must be ${rule.allowedTypesLabel}.`;
    throw badRequest(message, 'VALIDATION_ERROR', { file: message });
  }

  if (!rule.allowedMimeTypes.includes(magic.mimeType)) {
    const message = `Invalid file content: detected ${magic.label} (${magic.mimeType}). ${rule.label} must be ${rule.allowedTypesLabel}.`;
    throw badRequest(message, 'VALIDATION_ERROR', { file: message });
  }

  let width: number | undefined;
  let height: number | undefined;

  if (magic.mimeType === 'image/jpeg' || magic.mimeType === 'image/png') {
    const dims = parseImageDimensionsFromBuffer(buffer, magic.mimeType);
    if (dims) {
      width = dims.width;
      height = dims.height;
    }
  }

  if (
    rule.exactWidth !== undefined ||
    rule.exactHeight !== undefined ||
    rule.minWidth !== undefined ||
    rule.minHeight !== undefined
  ) {
    if (width === undefined || height === undefined) {
      const message = `Unable to verify ${rule.label.toLowerCase()} dimensions. Please upload a valid JPEG or PNG image.`;
      throw badRequest(message, 'VALIDATION_ERROR', { file: message });
    }

    if (
      rule.exactWidth !== undefined &&
      rule.exactHeight !== undefined &&
      (width !== rule.exactWidth || height !== rule.exactHeight)
    ) {
      const message = `${rule.label} dimensions (${width}×${height} px) must be exactly ${rule.exactWidth}×${rule.exactHeight} px.`;
      throw badRequest(message, 'VALIDATION_ERROR', { file: message });
    }

    if (
      rule.minWidth !== undefined &&
      rule.minHeight !== undefined &&
      (width < rule.minWidth || height < rule.minHeight)
    ) {
      const message = `${rule.label} dimensions (${width}×${height} px) are smaller than the minimum ${rule.minWidth}×${rule.minHeight} px.`;
      throw badRequest(message, 'VALIDATION_ERROR', { file: message });
    }

    const aspectRatio = width / height;
    if (
      rule.minAspectRatio !== undefined &&
      rule.maxAspectRatio !== undefined &&
      (aspectRatio < rule.minAspectRatio || aspectRatio > rule.maxAspectRatio)
    ) {
      const message = `${rule.label} aspect ratio (${aspectRatio.toFixed(2)}) must be between ${rule.minAspectRatio} and ${rule.maxAspectRatio}.`;
      throw badRequest(message, 'VALIDATION_ERROR', { file: message });
    }
  }

  const fileHash = crypto.createHash('sha256').update(buffer).digest('hex');

  return {
    docType,
    mimeType: magic.mimeType,
    extension: magic.extension,
    sizeBytes: buffer.length,
    fileHash,
    width,
    height,
  };
}

export function resolveSafeUploadPath(uploadDir: string, storageKey: string): string {
  const trimmed = (storageKey ?? '').trim();
  if (
    !trimmed ||
    trimmed.includes('\0') ||
    trimmed.includes('/') ||
    trimmed.includes('\\') ||
    trimmed.includes('..') ||
    path.isAbsolute(trimmed)
  ) {
    throw forbidden('Access denied: invalid document storage key.', 'FORBIDDEN');
  }

  const baseDir = path.resolve(uploadDir);
  const resolved = path.resolve(baseDir, trimmed);
  if (!resolved.startsWith(baseDir + path.sep)) {
    throw forbidden('Access denied: invalid document storage path.', 'FORBIDDEN');
  }
  return resolved;
}
