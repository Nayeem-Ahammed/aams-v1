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
  exactWidth?: number;
  exactHeight?: number;
  minWidth?: number;
  minHeight?: number;
  minAspectRatio?: number;
  maxAspectRatio?: number;
  requirementSummary: string;
}

export const REQUIRED_DOCUMENT_TYPES: readonly DocumentType[] = [
  'PHOTO',
  'SIGNATURE',
] as const;

export const MAX_PREVIEW_BYTES = 100 * 1024;

export const ADMIN_REJECTION_MIN_REASON_LENGTH = 10;

export const DOCUMENT_RULES: Record<DocumentType, DocumentRuleConfig> = {
  PHOTO: {
    docType: 'PHOTO',
    label: 'Photo',
    allowedMimeTypes: ['image/jpeg', 'image/png'],
    allowedExtensions: ['.jpg', '.jpeg', '.png'],
    allowedTypesLabel: 'JPEG or PNG',
    maxSizeBytes: 100 * 1024,
    maxSizeLabel: '100 KB',
    maxPreviewBytes: MAX_PREVIEW_BYTES,
    exactWidth: 300,
    exactHeight: 300,
    requirementSummary: '300×300 px, max 100 KB (JPEG/PNG)',
  },
  SIGNATURE: {
    docType: 'SIGNATURE',
    label: 'Signature',
    allowedMimeTypes: ['image/jpeg', 'image/png'],
    allowedExtensions: ['.jpg', '.jpeg', '.png'],
    allowedTypesLabel: 'JPEG or PNG',
    maxSizeBytes: 100 * 1024,
    maxSizeLabel: '100 KB',
    maxPreviewBytes: MAX_PREVIEW_BYTES,
    exactWidth: 20,
    exactHeight: 100,
    requirementSummary: '20×100 px, max 100 KB (JPEG/PNG)',
  },
};

export const PRE_VERIFICATION_DOCUMENT_STATUSES: ReadonlySet<ApplicationStatus> = new Set([
  'SUBMITTED',
  'DOC_EXCEPTION',
  'DOCUMENTS_REJECTED',
]);

export const POST_VERIFICATION_REPLACEABLE_STATUSES: ReadonlySet<ApplicationStatus> = new Set([
  'DOCUMENTS_VERIFIED',
  'PAYMENT_PENDING',
  'PAYMENT_FAILED',
  'CONFIRMED',
]);

export const EDITABLE_DOCUMENT_STATUSES: ReadonlySet<ApplicationStatus> = new Set([
  'SUBMITTED',
  'DOC_EXCEPTION',
  'DOCUMENTS_REJECTED',
  'DOCUMENTS_VERIFIED',
  'PAYMENT_PENDING',
  'PAYMENT_FAILED',
  'CONFIRMED',
]);

export const LOCKED_DOCUMENT_STATUSES: ReadonlySet<ApplicationStatus> = new Set([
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

export function isDocumentRemovalAllowed(status: ApplicationStatus): boolean {
  return PRE_VERIFICATION_DOCUMENT_STATUSES.has(status);
}

export function isDocumentPostVerificationStage(status: ApplicationStatus): boolean {
  return POST_VERIFICATION_REPLACEABLE_STATUSES.has(status);
}

export function isDocumentLocked(status: ApplicationStatus): boolean {
  return LOCKED_DOCUMENT_STATUSES.has(status);
}

export function formatDocumentSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
