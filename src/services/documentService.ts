import { isApiMode } from '../config/dataSource';
import {
  DOCUMENT_RULES,
  getDocumentRule,
  isDocumentPostVerificationStage,
  isDocumentRemovalAllowed,
  isDocumentUploadAllowed,
  MAX_PREVIEW_BYTES,
  REQUIRED_DOCUMENT_TYPES,
} from '../data/documentRules';
import {
  AAMS_STORAGE_KEYS,
  commitCollectionsAtomically,
  getCollection,
  initializeSeedData,
  simulatedDelay,
} from '../data/store';
import type {
  AdmitCard,
  Applicant,
  Application,
  Document,
  DocumentType,
  DocumentVerificationStatus,
  Notification,
} from '../data/types';
import { apiRequest, uploadMultipart } from '../lib/apiClient';
import { assertApplicationOwnership } from './ownership';
import { checkHumanPresence, type PhotoVerificationOptions } from './photoVerification';

export interface UploadDocumentOptions extends PhotoVerificationOptions {
  onProgress?: (percent: number) => void;
}

export type ChecklistItemStatus = 'MISSING' | 'PENDING' | 'VERIFIED' | 'FAILED';

export interface DocumentChecklistItem {
  docType: DocumentType;
  label: string;
  requirementSummary: string;
  status: ChecklistItemStatus;
  document: Document | null;
  reusedFromProfile?: boolean;
  fileName?: string;
  sizeBytes?: number;
  mimeType?: string;
  previewDataUrl?: string;
  humanPresencePassed?: boolean;
  verificationNote?: string;
  rejectionReason?: string;
}

export interface VerificationRunResult {
  application: Application;
  documents: Document[];
  verified: boolean;
  missingTypes: DocumentType[];
  exceptionReasons: string[];
}

const EXTENSION_TO_MIME: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.pdf': 'application/pdf',
};

function resolveMimeType(file: File): string {
  const direct = (file.type || '').trim().toLowerCase();
  if (direct) return direct;
  const lowerName = file.name.toLowerCase();
  const matchedExt = Object.keys(EXTENSION_TO_MIME).find((ext) => lowerName.endsWith(ext));
  return matchedExt ? EXTENSION_TO_MIME[matchedExt] : '';
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function readFileArrayBuffer(file: Blob): Promise<ArrayBuffer> {
  if (typeof file.arrayBuffer === 'function') {
    return file.arrayBuffer();
  }
  return new Response(file).arrayBuffer();
}

async function computeSha256(buffer: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', buffer);
  return bytesToHex(new Uint8Array(digest));
}

function parseImageDimensionsFromBytes(
  bytes: Uint8Array,
  mimeType: string
): { width: number; height: number } | null {
  if (bytes.length < 24) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  // PNG signature: 89 50 4E 47 0D 0A 1A 0A
  if (
    mimeType === 'image/png' ||
    (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47)
  ) {
    const width = view.getUint32(16, false);
    const height = view.getUint32(20, false);
    if (width > 0 && height > 0) {
      return { width, height };
    }
    return null;
  }

  // JPEG signature: FF D8
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    let offset = 2;
    while (offset + 3 < bytes.length) {
      if (bytes[offset] !== 0xff) {
        offset += 1;
        continue;
      }
      while (offset < bytes.length && bytes[offset] === 0xff) {
        offset += 1;
      }
      if (offset >= bytes.length) break;
      const marker = bytes[offset];
      offset += 1;

      if (marker === 0xd8 || marker === 0xd9 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        continue;
      }
      if (offset + 1 >= bytes.length) break;
      const segmentLength = view.getUint16(offset, false);
      if (segmentLength < 2 || offset + segmentLength > bytes.length) break;

      const isSof =
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf);

      if (isSof && offset + 6 < bytes.length) {
        const height = view.getUint16(offset + 3, false);
        const width = view.getUint16(offset + 5, false);
        if (width > 0 && height > 0) {
          return { width, height };
        }
        return null;
      }

      offset += segmentLength;
    }
  }

  return null;
}

async function readImageDimensions(
  file: File,
  bytes: Uint8Array,
  mimeType: string
): Promise<{ width: number; height: number } | null> {
  const headerDims = parseImageDimensionsFromBytes(bytes, mimeType);
  if (headerDims) return headerDims;

  if (
    typeof Image === 'undefined' ||
    typeof URL === 'undefined' ||
    typeof URL.createObjectURL !== 'function'
  ) {
    return null;
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const dims = await new Promise<{ width: number; height: number } | null>((resolve) => {
      const img = new Image();
      img.onload = () => {
        if (img.naturalWidth > 0 && img.naturalHeight > 0) {
          resolve({ width: img.naturalWidth, height: img.naturalHeight });
        } else {
          resolve(null);
        }
      };
      img.onerror = () => resolve(null);
      img.src = objectUrl;
    });
    return dims;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

function estimateDataUrlBytes(dataUrl: string): number {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx === -1) return dataUrl.length;
  const base64Length = dataUrl.length - commaIdx - 1;
  return Math.floor((base64Length * 3) / 4);
}

async function createCompressedImagePreview(
  file: File,
  mimeType: string,
  maxBytes: number = MAX_PREVIEW_BYTES
): Promise<string | undefined> {
  if (mimeType === 'application/pdf') return undefined;
  if (
    typeof document === 'undefined' ||
    typeof Image === 'undefined' ||
    typeof URL === 'undefined' ||
    typeof URL.createObjectURL !== 'function'
  ) {
    return undefined;
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement | null>((resolve) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => resolve(null);
      el.src = objectUrl;
    });
    if (!img || img.naturalWidth <= 0 || img.naturalHeight <= 0) {
      return undefined;
    }

    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) return undefined;

    let maxSide = 640;
    const outputMime = mimeType === 'image/png' ? 'image/jpeg' : mimeType;

    for (let attempt = 0; attempt < 4; attempt += 1) {
      const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
      const targetWidth = Math.max(1, Math.round(img.naturalWidth * scale));
      const targetHeight = Math.max(1, Math.round(img.naturalHeight * scale));
      canvas.width = targetWidth;
      canvas.height = targetHeight;

      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, targetWidth, targetHeight);
      ctx.drawImage(img, 0, 0, targetWidth, targetHeight);

      for (const quality of [0.8, 0.65, 0.5, 0.35]) {
        const dataUrl = canvas.toDataURL(outputMime, quality);
        if (estimateDataUrlBytes(dataUrl) <= maxBytes) {
          return dataUrl;
        }
      }
      maxSide = Math.round(maxSide * 0.7);
    }

    return undefined;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

function isQuotaError(err: unknown): boolean {
  if (err instanceof DOMException) {
    return (
      err.name === 'QuotaExceededError' ||
      err.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
      err.code === 22
    );
  }
  return err instanceof Error && /quota/i.test(err.message);
}

async function commitDocumentWrites(
  writes: Array<{ key: string; value: unknown[] }>
): Promise<void> {
  try {
    await commitCollectionsAtomically(writes);
  } catch (err) {
    if (isQuotaError(err)) {
      throw new Error(
        'Storage limit reached. Please upload smaller files before saving.'
      );
    }
    throw err;
  }
}

function toChecklistStatus(status?: DocumentVerificationStatus): ChecklistItemStatus {
  if (!status) return 'MISSING';
  if (status === 'VERIFIED') return 'VERIFIED';
  if (status === 'PENDING') return 'PENDING';
  return 'FAILED';
}

function isDocumentFailedStatus(status: DocumentVerificationStatus): boolean {
  return status === 'FAILED' || status === 'EXCEPTION' || status === 'REJECTED';
}

function isReusableProfileDocument(doc: Document): boolean {
  if (isDocumentFailedStatus(doc.verificationStatus)) return false;
  if (doc.docType === 'PHOTO' && doc.humanPresencePassed === false) return false;
  return true;
}

export function selectReusableDocumentsForApplication(
  targetApp: Application,
  existingAppDocs: Document[],
  allApplicantDocs: Document[],
  nowIso: string
): Document[] {
  const candidates = allApplicantDocs
    .filter((d) => d.applicationId !== targetApp.id && isReusableProfileDocument(d))
    .sort((a, b) => {
      const aVerified = a.verificationStatus === 'VERIFIED' ? 1 : 0;
      const bVerified = b.verificationStatus === 'VERIFIED' ? 1 : 0;
      if (aVerified !== bVerified) return bVerified - aVerified;
      return b.uploadedAt.localeCompare(a.uploadedAt);
    });

  const usedHashes = new Set(
    existingAppDocs.map((d) => d.fileHash).filter((h): h is string => Boolean(h))
  );
  const additions: Document[] = [];

  for (const docType of REQUIRED_DOCUMENT_TYPES) {
    if (existingAppDocs.some((d) => d.docType === docType)) {
      continue;
    }
    const source = candidates.find(
      (d) => d.docType === docType && (!d.fileHash || !usedHashes.has(d.fileHash))
    );
    if (!source) continue;
    if (source.fileHash) usedHashes.add(source.fileHash);

    additions.push({
      id: `doc_${Date.now()}_${Math.random().toString(36).slice(2, 6)}_${docType.toLowerCase()}`,
      applicationId: targetApp.id,
      applicantId: targetApp.applicantId,
      docType,
      fileName: source.fileName,
      mimeType: source.mimeType,
      sizeBytes: source.sizeBytes,
      fileHash: source.fileHash,
      previewDataUrl: source.previewDataUrl,
      width: source.width,
      height: source.height,
      humanPresencePassed: source.humanPresencePassed,
      reusedFromProfile: true,
      verificationStatus: 'PENDING',
      verificationNote:
        'Auto-attached from saved profile documents. Review or replace before submitting verification.',
      uploadedAt: nowIso,
    });
  }

  return additions;
}

async function ensureLocalAutoAttachedDocuments(applicationId: string): Promise<Document[]> {
  const applications = getCollection<Application>(AAMS_STORAGE_KEYS.APPLICATIONS);
  const allDocs = getCollection<Document>(AAMS_STORAGE_KEYS.DOCUMENTS);
  const appDocs = allDocs.filter((d) => d.applicationId === applicationId);
  const app = applications.find((a) => a.id === applicationId);

  if (!app || app.status !== 'SUBMITTED' || app.documentsAutoAttached) {
    return appDocs;
  }

  const applicantDocs = allDocs.filter((d) => d.applicantId === app.applicantId);
  const now = new Date().toISOString();
  const additions = selectReusableDocumentsForApplication(app, appDocs, applicantDocs, now);
  if (additions.length === 0) {
    return appDocs;
  }

  const nextDocs = [...allDocs, ...additions];
  const nextApps = applications.map((a) =>
    a.id === applicationId ? { ...a, documentsAutoAttached: true } : a
  );
  await commitDocumentWrites([
    { key: AAMS_STORAGE_KEYS.DOCUMENTS, value: nextDocs },
    { key: AAMS_STORAGE_KEYS.APPLICATIONS, value: nextApps },
  ]);

  return [...appDocs, ...additions];
}

function attachApiThumbnails(doc: Document): Document {
  if (doc.mimeType === 'application/pdf') {
    return { ...doc, previewDataUrl: undefined };
  }
  return {
    ...doc,
    previewDataUrl: `/api/documents/${encodeURIComponent(doc.id)}/thumbnail`,
  };
}

export function getDocumentFileUrl(documentId: string, download = false): string {
  const base = `/api/documents/${encodeURIComponent(documentId)}/file`;
  return download ? `${base}?download=1` : base;
}

export function getDocumentThumbnailUrl(documentId: string): string {
  return `/api/documents/${encodeURIComponent(documentId)}/thumbnail`;
}

export const documentService = {
  getDocumentFileUrl,
  getDocumentThumbnailUrl,

  async getMyDocuments(applicationId: string): Promise<Document[]> {
    if (isApiMode()) {
      const res = await apiRequest<{ documents: Document[]; checklist: DocumentChecklistItem[] }>(
        `/api/applications/${encodeURIComponent(applicationId)}/documents`
      );
      return res.documents.map(attachApiThumbnails);
    }

    initializeSeedData();
    await simulatedDelay(70);
    assertApplicationOwnership(applicationId);
    return ensureLocalAutoAttachedDocuments(applicationId);
  },

  async getDocumentChecklist(applicationId: string): Promise<DocumentChecklistItem[]> {
    if (isApiMode()) {
      const res = await apiRequest<{ documents: Document[]; checklist: DocumentChecklistItem[] }>(
        `/api/applications/${encodeURIComponent(applicationId)}/documents`
      );
      return res.checklist.map((item) => {
        if (!item.document) return item;
        const docWithThumb = attachApiThumbnails(item.document);
        return {
          ...item,
          document: docWithThumb,
          reusedFromProfile: item.reusedFromProfile ?? docWithThumb.reusedFromProfile,
          previewDataUrl: docWithThumb.previewDataUrl,
        };
      });
    }

    initializeSeedData();
    await simulatedDelay(70);
    assertApplicationOwnership(applicationId);
    const docs = await ensureLocalAutoAttachedDocuments(applicationId);

    return REQUIRED_DOCUMENT_TYPES.map((docType) => {
      const rule = getDocumentRule(docType);
      const doc = docs.find((d) => d.docType === docType) ?? null;
      return {
        docType,
        label: rule.label,
        requirementSummary: rule.requirementSummary,
        status: toChecklistStatus(doc?.verificationStatus),
        document: doc,
        reusedFromProfile: doc?.reusedFromProfile,
        fileName: doc?.fileName,
        sizeBytes: doc?.sizeBytes,
        mimeType: doc?.mimeType,
        previewDataUrl: doc?.previewDataUrl,
        humanPresencePassed: doc?.humanPresencePassed,
        verificationNote: doc?.verificationNote,
        rejectionReason: doc?.rejectionReason,
      };
    });
  },

  async uploadDocument(
    applicationId: string,
    docType: DocumentType,
    file: File,
    options?: UploadDocumentOptions
  ): Promise<{ document: Document; application: Application }> {
    if (isApiMode()) {
      const formData = new FormData();
      formData.append('file', file);
      if (options?.simulate) {
        formData.append('simulate', options.simulate);
      }
      if (docType === 'PHOTO') {
        const clientPresence = await checkHumanPresence(file, {
          ...options,
          skipBackend: true,
        });
        formData.append('humanDetected', clientPresence.passed ? 'true' : 'false');
      }
      const res = await uploadMultipart<{ document: Document; application: Application }>(
        `/api/applications/${encodeURIComponent(applicationId)}/documents/${encodeURIComponent(docType)}`,
        formData,
        { onProgress: options?.onProgress }
      );
      return {
        document: attachApiThumbnails(res.document),
        application: res.application,
      };
    }

    initializeSeedData();
    await simulatedDelay(140);
    assertApplicationOwnership(applicationId);

    const applications = getCollection<Application>(AAMS_STORAGE_KEYS.APPLICATIONS);
    const app = applications.find((a) => a.id === applicationId);
    if (!app) {
      throw new Error('Application not found.');
    }

    if (app.status === 'DRAFT') {
      throw new Error('Please submit your application before uploading documents.');
    }
    if (!isDocumentUploadAllowed(app.status)) {
      throw new Error(
        'Documents are locked after admit card publication and cannot be replaced.'
      );
    }
    const admitCards = getCollection<AdmitCard>(AAMS_STORAGE_KEYS.ADMIT_CARDS);
    if (admitCards.some((c) => c.applicationId === applicationId)) {
      throw new Error(
        'Documents are locked after admit card publication and cannot be replaced.'
      );
    }

    const rule = getDocumentRule(docType);
    const mimeType = resolveMimeType(file);
    if (!rule.allowedMimeTypes.includes(mimeType)) {
      throw new Error(
        `${rule.label} must be ${rule.allowedTypesLabel}. Selected file type is not allowed.`
      );
    }

    if (file.size <= 0) {
      throw new Error('Selected file appears to be empty.');
    }
    if (file.size > rule.maxSizeBytes) {
      throw new Error(
        `${rule.label} exceeds the maximum allowed size of ${rule.maxSizeLabel}.`
      );
    }

    const buffer = await readFileArrayBuffer(file);
    const bytes = new Uint8Array(buffer);

    let width: number | undefined;
    let height: number | undefined;
    let humanPresencePassed: boolean | undefined;
    let verificationNote = 'Uploaded and awaiting submission.';

    if (
      rule.exactWidth !== undefined ||
      rule.exactHeight !== undefined ||
      rule.minWidth !== undefined ||
      rule.minHeight !== undefined
    ) {
      const dims = await readImageDimensions(file, bytes, mimeType);
      if (!dims) {
        throw new Error(
          `Unable to verify ${rule.label.toLowerCase()} dimensions. Please upload a valid JPEG or PNG image.`
        );
      }
      width = dims.width;
      height = dims.height;

      if (
        rule.exactWidth !== undefined &&
        rule.exactHeight !== undefined &&
        (width !== rule.exactWidth || height !== rule.exactHeight)
      ) {
        throw new Error(
          `${rule.label} dimensions (${width}×${height} px) must be exactly ${rule.exactWidth}×${rule.exactHeight} px.`
        );
      }

      if (
        rule.minWidth !== undefined &&
        rule.minHeight !== undefined &&
        (width < rule.minWidth || height < rule.minHeight)
      ) {
        throw new Error(
          `${rule.label} dimensions (${width}×${height} px) are smaller than the minimum ${rule.minWidth}×${rule.minHeight} px.`
        );
      }

      const aspectRatio = width / height;
      if (
        rule.minAspectRatio !== undefined &&
        rule.maxAspectRatio !== undefined &&
        (aspectRatio < rule.minAspectRatio || aspectRatio > rule.maxAspectRatio)
      ) {
        throw new Error(
          `${rule.label} aspect ratio (${aspectRatio.toFixed(2)}) must be between ${rule.minAspectRatio} and ${rule.maxAspectRatio}.`
        );
      }
    }

    const isPostVerified = isDocumentPostVerificationStage(app.status);

    if (docType === 'PHOTO') {
      const presence = await checkHumanPresence(file, options);
      humanPresencePassed = presence.passed;
      verificationNote = presence.note;

      if (isPostVerified && humanPresencePassed === false) {
        throw new Error('Not a human photo. Please upload your own 300×300 px photo.');
      }
    }

    const fileHash = await computeSha256(buffer);
    const allDocuments = getCollection<Document>(AAMS_STORAGE_KEYS.DOCUMENTS);
    const previousForType = allDocuments.find(
      (d) => d.applicationId === applicationId && d.docType === docType
    );

    const otherRawDocs = allDocuments.filter(
      (d) => d.applicationId === applicationId && d.docType !== docType
    );
    if (isPostVerified && otherRawDocs.some((d) => d.fileHash && d.fileHash === fileHash)) {
      throw new Error('Duplicate file detected. Photo and Signature must be different files.');
    }

    const previewDataUrl = await createCompressedImagePreview(file, mimeType, rule.maxPreviewBytes);
    const now = new Date().toISOString();

    const newDocument: Document = {
      id: `doc_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      applicationId,
      applicantId: app.applicantId,
      docType,
      fileName: file.name,
      mimeType,
      sizeBytes: file.size,
      fileHash,
      previewDataUrl,
      width,
      height,
      humanPresencePassed,
      reusedFromProfile: false,
      verificationStatus: isPostVerified ? 'VERIFIED' : 'PENDING',
      verificationNote: isPostVerified
        ? docType === 'PHOTO'
          ? 'Human verification passed (OK). Verified.'
          : 'Verified automatically.'
        : verificationNote,
      uploadedAt: now,
    };

    // Keep only one active document per (applicationId, docType)
    const otherAppDocs = otherRawDocs
      .map((d) => {
        // If another document failed solely because it matched the previous hash of this slot, reset it to PENDING
        if (
          previousForType?.fileHash &&
          d.fileHash === previousForType.fileHash &&
          d.fileHash !== fileHash &&
          isDocumentFailedStatus(d.verificationStatus) &&
          d.verificationNote.toLowerCase().includes('duplicate')
        ) {
          return {
            ...d,
            verificationStatus: 'PENDING' as const,
            verificationNote: 'Awaiting re-verification after document replacement.',
          };
        }
        return d;
      });

    const unrelatedDocs = allDocuments.filter((d) => d.applicationId !== applicationId);
    const nextDocuments = [...unrelatedDocs, ...otherAppDocs, newDocument];

    let nextApp: Application = {
      ...app,
      documentsAutoAttached: app.documentsAutoAttached ?? true,
      updatedAt: now,
    };
    const nextNotifications = [...getCollection<Notification>(AAMS_STORAGE_KEYS.NOTIFICATIONS)];

    const anyOtherFailed = otherAppDocs.some((d) => isDocumentFailedStatus(d.verificationStatus));
    const replacedFailedDoc = Boolean(
      previousForType && isDocumentFailedStatus(previousForType.verificationStatus)
    );

    if (docType === 'PHOTO' && humanPresencePassed === false) {
      const applicants = getCollection<Applicant>(AAMS_STORAGE_KEYS.APPLICANTS);
      const applicant = applicants.find((a) => a.id === app.applicantId);
      if (applicant) {
        nextNotifications.unshift({
          id: `notif_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          userId: applicant.userId,
          title: 'Photo Verification Alert',
          message: `Uploaded photo for ${app.applicationNo} does not appear to be a human. Please upload your own 300×300 px photo.`,
          isRead: false,
          createdAt: now,
        });
      }
    }

    if (app.status === 'DOCUMENTS_REJECTED' && !anyOtherFailed) {
      nextApp = {
        ...nextApp,
        status: 'SUBMITTED',
        rejectionReason: undefined,
      };
      const applicants = getCollection<Applicant>(AAMS_STORAGE_KEYS.APPLICANTS);
      const applicant = applicants.find((a) => a.id === app.applicantId);
      if (applicant) {
        nextNotifications.unshift({
          id: `notif_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          userId: applicant.userId,
          title: 'Documents Re-uploaded',
          message: `Your ${rule.label} has been re-uploaded for ${app.applicationNo}. Submit for verification when ready.`,
          isRead: false,
          createdAt: now,
        });
      }
    } else if (
      app.status === 'DOC_EXCEPTION' &&
      (replacedFailedDoc || !anyOtherFailed) &&
      !anyOtherFailed
    ) {
      nextApp = {
        ...nextApp,
        status: 'SUBMITTED',
        exceptionReasons: undefined,
      };
      const applicants = getCollection<Applicant>(AAMS_STORAGE_KEYS.APPLICANTS);
      const applicant = applicants.find((a) => a.id === app.applicantId);
      if (applicant) {
        nextNotifications.unshift({
          id: `notif_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          userId: applicant.userId,
          title: 'Failed Document Replaced',
          message: `Your replacement ${rule.label} for ${app.applicationNo} is saved. Run verification again to check eligibility for payment.`,
          isRead: false,
          createdAt: now,
        });
      }
    }

    const nextApplications = applications.map((a) => (a.id === applicationId ? nextApp : a));

    await commitDocumentWrites([
      { key: AAMS_STORAGE_KEYS.DOCUMENTS, value: nextDocuments },
      { key: AAMS_STORAGE_KEYS.APPLICATIONS, value: nextApplications },
      { key: AAMS_STORAGE_KEYS.NOTIFICATIONS, value: nextNotifications },
    ]);

    return { document: newDocument, application: nextApp };
  },

  async removeDocument(documentId: string): Promise<void> {
    if (isApiMode()) {
      await apiRequest(`/api/documents/${encodeURIComponent(documentId)}`, {
        method: 'DELETE',
      });
      return;
    }

    initializeSeedData();
    await simulatedDelay(80);

    const allDocs = getCollection<Document>(AAMS_STORAGE_KEYS.DOCUMENTS);
    const target = allDocs.find((d) => d.id === documentId);
    if (!target) {
      throw new Error('Document not found.');
    }

    assertApplicationOwnership(target.applicationId);

    const applications = getCollection<Application>(AAMS_STORAGE_KEYS.APPLICATIONS);
    const app = applications.find((a) => a.id === target.applicationId);
    if (!app) {
      throw new Error('Application not found.');
    }
    if (!isDocumentRemovalAllowed(app.status)) {
      throw new Error('Documents are locked and cannot be removed.');
    }
    const admitCards = getCollection<AdmitCard>(AAMS_STORAGE_KEYS.ADMIT_CARDS);
    if (admitCards.some((c) => c.applicationId === app.id)) {
      throw new Error('Documents are locked after admit card publication and cannot be removed.');
    }

    const nextDocs = allDocs.filter((d) => d.id !== documentId);
    const nextApps = applications.map((a) =>
      a.id === app.id ? { ...a, documentsAutoAttached: true } : a
    );
    await commitDocumentWrites([
      { key: AAMS_STORAGE_KEYS.DOCUMENTS, value: nextDocs },
      { key: AAMS_STORAGE_KEYS.APPLICATIONS, value: nextApps },
    ]);
  },

  async runAutomatedVerification(applicationId: string): Promise<VerificationRunResult> {
    if (isApiMode()) {
      const res = await apiRequest<VerificationRunResult>(
        `/api/applications/${encodeURIComponent(applicationId)}/documents/verify`,
        { method: 'POST' }
      );
      return {
        ...res,
        documents: res.documents.map(attachApiThumbnails),
      };
    }

    initializeSeedData();
    await simulatedDelay(180);
    assertApplicationOwnership(applicationId);

    const initialApplications = getCollection<Application>(AAMS_STORAGE_KEYS.APPLICATIONS);
    const initialApp = initialApplications.find((a) => a.id === applicationId);
    if (!initialApp) {
      throw new Error('Application not found.');
    }
    if (initialApp.status === 'DRAFT') {
      throw new Error('Please submit your application before running document verification.');
    }

    if (initialApp.status === 'SUBMITTED' && !initialApp.documentsAutoAttached) {
      await ensureLocalAutoAttachedDocuments(applicationId);
    }

    const applications = getCollection<Application>(AAMS_STORAGE_KEYS.APPLICATIONS);
    const app = applications.find((a) => a.id === applicationId) ?? initialApp;
    const allDocuments = getCollection<Document>(AAMS_STORAGE_KEYS.DOCUMENTS);
    const appDocuments = allDocuments.filter((d) => d.applicationId === applicationId);

    // Idempotent return when documents are already verified or in a later stage
    if (isDocumentPostVerificationStage(app.status) || !isDocumentUploadAllowed(app.status)) {
      return {
        application: app,
        documents: appDocuments,
        verified: true,
        missingTypes: [],
        exceptionReasons: [],
      };
    }

    // 1. Completeness check (missing docs stay SUBMITTED, not an exception)
    const missingTypes = REQUIRED_DOCUMENT_TYPES.filter(
      (docType) => !appDocuments.some((d) => d.docType === docType)
    );
    if (missingTypes.length > 0) {
      return {
        application: app,
        documents: appDocuments,
        verified: false,
        missingTypes,
        exceptionReasons: [],
      };
    }

    // Map by docType
    const docByType = new Map<DocumentType, Document>();
    appDocuments.forEach((doc) => docByType.set(doc.docType, doc));

    const failureReasonsByType = new Map<DocumentType, string[]>();
    REQUIRED_DOCUMENT_TYPES.forEach((t) => failureReasonsByType.set(t, []));

    // 2. Per-document rule validity check
    for (const docType of REQUIRED_DOCUMENT_TYPES) {
      const doc = docByType.get(docType)!;
      const rule = getDocumentRule(docType);
      const docFailures = failureReasonsByType.get(docType)!;

      if (!rule.allowedMimeTypes.includes(doc.mimeType)) {
        docFailures.push(`${rule.label} has unsupported type (${doc.mimeType}).`);
      }
      if (doc.sizeBytes <= 0 || doc.sizeBytes > rule.maxSizeBytes) {
        docFailures.push(`${rule.label} exceeds max allowed size (${rule.maxSizeLabel}).`);
      }
      if (
        rule.exactWidth !== undefined &&
        rule.exactHeight !== undefined &&
        (doc.width === undefined ||
          doc.height === undefined ||
          doc.width !== rule.exactWidth ||
          doc.height !== rule.exactHeight)
      ) {
        docFailures.push(
          `${rule.label} dimensions must be exactly ${rule.exactWidth}×${rule.exactHeight} px.`
        );
      } else if (
        rule.minWidth !== undefined &&
        rule.minHeight !== undefined &&
        (doc.width === undefined ||
          doc.height === undefined ||
          doc.width < rule.minWidth ||
          doc.height < rule.minHeight)
      ) {
        docFailures.push(
          `${rule.label} dimensions do not meet minimum ${rule.minWidth}×${rule.minHeight} px.`
        );
      } else if (
        doc.width !== undefined &&
        doc.height !== undefined &&
        rule.minAspectRatio !== undefined &&
        rule.maxAspectRatio !== undefined
      ) {
        const ratio = doc.width / doc.height;
        if (ratio < rule.minAspectRatio || ratio > rule.maxAspectRatio) {
          docFailures.push(
            `${rule.label} aspect ratio (${ratio.toFixed(2)}) is outside ${rule.minAspectRatio}–${rule.maxAspectRatio}.`
          );
        }
      }
    }

    // 3. Photo human-presence check
    const photoDoc = docByType.get('PHOTO')!;
    if (photoDoc.humanPresencePassed !== true) {
      failureReasonsByType
        .get('PHOTO')!
        .push('No human detected in photo — please upload your own human photo.');
    }

    // 4. Duplicate-file hash check across different docTypes
    const typesByHash = new Map<string, DocumentType[]>();
    for (const docType of REQUIRED_DOCUMENT_TYPES) {
      const doc = docByType.get(docType)!;
      if (doc.fileHash) {
        const list = typesByHash.get(doc.fileHash) ?? [];
        list.push(docType);
        typesByHash.set(doc.fileHash, list);
      }
    }
    for (const [, types] of typesByHash.entries()) {
      if (types.length > 1) {
        const labels = types.map((t) => DOCUMENT_RULES[t].label).join(' and ');
        // Flag every slot after the first (plus inform clearly) so re-uploading the duplicate slot resolves it
        types.slice(1).forEach((dupType) => {
          failureReasonsByType
            .get(dupType)!
            .push(`Duplicate file detected: identical file used for ${labels}.`);
        });
      }
    }

    const exceptionReasons: string[] = [];
    const now = new Date().toISOString();

    const updatedAppDocs: Document[] = REQUIRED_DOCUMENT_TYPES.map((docType) => {
      const doc = docByType.get(docType)!;
      const reasons = failureReasonsByType.get(docType) ?? [];
      if (reasons.length > 0) {
        reasons.forEach((r) => exceptionReasons.push(r));
        return {
          ...doc,
          verificationStatus: 'FAILED',
          verificationNote: reasons.join(' '),
          rejectionReason: undefined,
        };
      }
      return {
        ...doc,
        verificationStatus: 'VERIFIED',
        verificationNote:
          docType === 'PHOTO' ? 'Human verification passed (OK). Verified.' : 'Verified automatically.',
        rejectionReason: undefined,
      };
    });

    const hasException = exceptionReasons.length > 0;
    const nextStatus = hasException ? ('DOC_EXCEPTION' as const) : ('DOCUMENTS_VERIFIED' as const);

    const sameStatusAlready =
      app.status === nextStatus &&
      JSON.stringify(app.exceptionReasons ?? []) === JSON.stringify(exceptionReasons);

    const nextApp: Application = {
      ...app,
      status: nextStatus,
      exceptionReasons: hasException ? exceptionReasons : undefined,
      rejectionReason: undefined,
      updatedAt: now,
    };

    const nextDocuments = [
      ...allDocuments.filter((d) => d.applicationId !== applicationId),
      ...updatedAppDocs,
    ];
    const nextApplications = applications.map((a) => (a.id === applicationId ? nextApp : a));
    const nextNotifications = [...getCollection<Notification>(AAMS_STORAGE_KEYS.NOTIFICATIONS)];

    if (!sameStatusAlready) {
      const applicants = getCollection<Applicant>(AAMS_STORAGE_KEYS.APPLICANTS);
      const applicant = applicants.find((a) => a.id === app.applicantId);
      if (applicant) {
        nextNotifications.unshift(
          hasException
            ? {
                id: `notif_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                userId: applicant.userId,
                title: 'Document Exception Flagged',
                message: `Application ${app.applicationNo} requires document review: ${exceptionReasons.join(
                  ' '
                )}`,
                isRead: false,
                createdAt: now,
              }
            : {
                id: `notif_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                userId: applicant.userId,
                title: 'Documents Verified',
                message: `All required documents for ${app.applicationNo} passed automated verification. Proceed to application fee payment.`,
                isRead: false,
                createdAt: now,
              }
        );
      }
    }

    await commitDocumentWrites([
      { key: AAMS_STORAGE_KEYS.DOCUMENTS, value: nextDocuments },
      { key: AAMS_STORAGE_KEYS.APPLICATIONS, value: nextApplications },
      { key: AAMS_STORAGE_KEYS.NOTIFICATIONS, value: nextNotifications },
    ]);

    return {
      application: nextApp,
      documents: updatedAppDocs,
      verified: !hasException,
      missingTypes: [],
      exceptionReasons,
    };
  },
};
