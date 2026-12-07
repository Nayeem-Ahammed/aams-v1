import type { ApplicationStatus, DocumentType } from './types';

export interface DocumentRuleConfig {
  docType: DocumentType;
  label: string;
  allowedMimeTypes: readonly string[];
  allowedExtensions: readonly string[];
  allowedTypesLabel: string;
  maxSizeBytes: number;
  maxSizeLabel: string;
  maxPreviewBytes: number;
  minWidth?: number;
  minHeight?: number;
  minAspectRatio?: number;
  maxAspectRatio?: number;
  requirementSummary: string;
}

export const REQUIRED_DOCUMENT_TYPES: readonly DocumentType[] = [
  'PHOTO',
  'SSC_TRANSCRIPT',
  'HSC_TRANSCRIPT',
] as const;

export const MAX_PREVIEW_BYTES = 250 * 1024;

export const ADMIN_REJECTION_MIN_REASON_LENGTH = 10;

export const DOCUMENT_RULES: Record<DocumentType, DocumentRuleConfig> = {
  PHOTO: {
    docType: 'PHOTO',
    label: 'Passport Photograph',
    allowedMimeTypes: ['image/jpeg', 'image/png'],
    allowedExtensions: ['.jpg', '.jpeg', '.png'],
    allowedTypesLabel: 'JPEG or PNG',
    maxSizeBytes: 500 * 1024,
    maxSizeLabel: '500 KB',
    maxPreviewBytes: MAX_PREVIEW_BYTES,
    minWidth: 300,
    minHeight: 300,
    minAspectRatio: 0.7,
    maxAspectRatio: 1.1,
    requirementSummary:
      'JPEG or PNG, max 500 KB, minimum 300×300 px, passport aspect ratio (0.7–1.1)',
  },
  SSC_TRANSCRIPT: {
    docType: 'SSC_TRANSCRIPT',
    label: 'SSC / Equivalent Transcript',
    allowedMimeTypes: ['application/pdf', 'image/jpeg', 'image/png'],
    allowedExtensions: ['.pdf', '.jpg', '.jpeg', '.png'],
    allowedTypesLabel: 'PDF, JPEG, or PNG',
    maxSizeBytes: 2 * 1024 * 1024,
    maxSizeLabel: '2 MB',
    maxPreviewBytes: MAX_PREVIEW_BYTES,
    requirementSummary: 'PDF, JPEG, or PNG, max 2 MB',
  },
  HSC_TRANSCRIPT: {
    docType: 'HSC_TRANSCRIPT',
    label: 'HSC / Equivalent Transcript',
    allowedMimeTypes: ['application/pdf', 'image/jpeg', 'image/png'],
    allowedExtensions: ['.pdf', '.jpg', '.jpeg', '.png'],
    allowedTypesLabel: 'PDF, JPEG, or PNG',
    maxSizeBytes: 2 * 1024 * 1024,
    maxSizeLabel: '2 MB',
    maxPreviewBytes: MAX_PREVIEW_BYTES,
    requirementSummary: 'PDF, JPEG, or PNG, max 2 MB',
  },
};

export const EDITABLE_DOCUMENT_STATUSES: ReadonlySet<ApplicationStatus> = new Set([
  'SUBMITTED',
  'DOC_EXCEPTION',
  'DOCUMENTS_REJECTED',
]);

export const LOCKED_DOCUMENT_STATUSES: ReadonlySet<ApplicationStatus> = new Set([
  'DOCUMENTS_VERIFIED',
  'PAYMENT_PENDING',
  'PAYMENT_FAILED',
  'CONFIRMED',
  'ADMIT_CARD_ISSUED',
  'SEAT_ASSIGNED',
  'RESULT_PUBLISHED',
]);

export function getDocumentRule(docType: DocumentType): DocumentRuleConfig {
  return DOCUMENT_RULES[docType];
}

export function isDocumentUploadAllowed(status: ApplicationStatus): boolean {
  return EDITABLE_DOCUMENT_STATUSES.has(status);
}

export function isDocumentLocked(status: ApplicationStatus): boolean {
  return LOCKED_DOCUMENT_STATUSES.has(status);
}

export function formatDocumentSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
