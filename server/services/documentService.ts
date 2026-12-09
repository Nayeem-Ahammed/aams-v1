import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  DOCUMENT_RULES,
  getDocumentRule,
  isDocumentPostVerificationStage,
  isDocumentRemovalAllowed,
  isDocumentUploadAllowed,
  REQUIRED_DOCUMENT_TYPES,
} from '../../src/data/documentRules.ts';
import type {
  Application,
  Document,
  DocumentType,
  DocumentVerificationStatus,
  Notification,
} from '../../src/data/types.ts';
import type {
  ChecklistItemStatus,
  DocumentChecklistItem,
} from '../../src/services/documentService.ts';
import type { AppEnv } from '../config/env.ts';
import type { AuthenticatedRequestUser } from '../middleware/auth.ts';
import {
  toPublicDocument,
  type ServerRepositories,
  type StoredDocument,
} from '../repositories/index.ts';
import { badRequest, conflict, forbidden, notFound } from '../utils/AppError.ts';
import { atomicWriteFile, ensureDir, fileExists } from '../utils/atomicFile.ts';
import {
  parseDocumentTypeParam,
  resolveSafeUploadPath,
  validateDocumentBuffer,
} from '../utils/fileValidation.ts';
import { withTransactionLock } from '../utils/mutex.ts';
import { checkServerHumanPresence } from './photoVerification.ts';

function toChecklistStatus(status?: DocumentVerificationStatus): ChecklistItemStatus {
  if (!status) return 'MISSING';
  if (status === 'VERIFIED') return 'VERIFIED';
  if (status === 'PENDING') return 'PENDING';
  return 'FAILED';
}

function isDocumentFailedStatus(status: DocumentVerificationStatus): boolean {
  return status === 'FAILED' || status === 'EXCEPTION' || status === 'REJECTED';
}

function sanitizeClientFileName(rawName: string, ext: string): string {
  const base = path.basename(rawName || `document${ext}`).replace(/[\u0000-\u001f\u007f]/g, '').trim();
  const safe = base.slice(0, 180);
  return safe || `document${ext}`;
}

async function deleteUploadFileQuietly(uploadDir: string, storageKey?: string): Promise<void> {
  if (!storageKey) return;
  try {
    const resolved = resolveSafeUploadPath(uploadDir, storageKey);
    if (await fileExists(resolved)) {
      await fs.unlink(resolved);
    }
  } catch {
    // Ignore cleanup errors for missing/unlinked files
  }
}

function isReusableProfileDocument(doc: StoredDocument): boolean {
  if (isDocumentFailedStatus(doc.verificationStatus)) return false;
  if (doc.docType === 'PHOTO' && doc.humanPresencePassed === false) return false;
  return true;
}

export async function autoAttachSavedDocumentsOnServer(
  repos: ServerRepositories,
  appEnv: AppEnv,
  app: Application
): Promise<StoredDocument[]> {
  const existingDocs = await repos.documents.find((d) => d.applicationId === app.id);
  if (app.status !== 'SUBMITTED' || app.documentsAutoAttached) {
    return existingDocs;
  }

  const allApplicantDocs = await repos.documents.find((d) => d.applicantId === app.applicantId);
  const candidates = allApplicantDocs
    .filter((d) => d.applicationId !== app.id && isReusableProfileDocument(d))
    .sort((a, b) => {
      const aVerified = a.verificationStatus === 'VERIFIED' ? 1 : 0;
      const bVerified = b.verificationStatus === 'VERIFIED' ? 1 : 0;
      if (aVerified !== bVerified) return bVerified - aVerified;
      return b.uploadedAt.localeCompare(a.uploadedAt);
    });

  if (candidates.length === 0) {
    return existingDocs;
  }

  await ensureDir(appEnv.UPLOAD_DIR);
  const now = new Date().toISOString();
  const usedHashes = new Set(
    existingDocs.map((d) => d.fileHash).filter((h): h is string => Boolean(h))
  );
  const insertedDocs: StoredDocument[] = [];

  for (const docType of REQUIRED_DOCUMENT_TYPES) {
    if (existingDocs.some((d) => d.docType === docType)) {
      continue;
    }

    const matchingCandidates = candidates.filter(
      (d) => d.docType === docType && (!d.fileHash || !usedHashes.has(d.fileHash))
    );
    for (const source of matchingCandidates) {
      try {
        const sourcePath = resolveSafeUploadPath(appEnv.UPLOAD_DIR, source.storageKey);
        if (!(await fileExists(sourcePath))) {
          continue;
        }
        const ext = path.extname(source.storageKey || source.fileName) || '.png';
        const clonedStorageKey = `${crypto.randomUUID()}${ext}`;
        const destPath = resolveSafeUploadPath(appEnv.UPLOAD_DIR, clonedStorageKey);
        const bytes = await fs.readFile(sourcePath);
        await atomicWriteFile(destPath, bytes);

        if (source.fileHash) {
          usedHashes.add(source.fileHash);
        }

        const clonedDoc: StoredDocument = {
          id: `doc_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`,
          applicationId: app.id,
          applicantId: app.applicantId,
          docType,
          fileName: source.fileName,
          mimeType: source.mimeType,
          sizeBytes: source.sizeBytes,
          fileHash: source.fileHash,
          width: source.width,
          height: source.height,
          humanPresencePassed: source.humanPresencePassed,
          reusedFromProfile: true,
          verificationStatus: 'PENDING',
          verificationNote:
            'Auto-attached from saved profile documents. Review or replace before submitting verification.',
          uploadedAt: now,
          storageKey: clonedStorageKey,
        };
        await repos.documents.insert(clonedDoc);
        insertedDocs.push(clonedDoc);
        break;
      } catch {
        // Skip corrupted/missing source file candidate and try next candidate if any
      }
    }
  }

  if (insertedDocs.length > 0) {
    await repos.applications.update(app.id, {
      documentsAutoAttached: true,
    });
  }

  return [...existingDocs, ...insertedDocs];
}

export interface ServerVerificationResult {
  application: Application;
  documents: Document[];
  outcome: 'VERIFIED' | 'MISSING' | 'DOC_EXCEPTION';
  summary: string;
  verified: boolean;
  missingTypes: DocumentType[];
  exceptionReasons: string[];
}

export const serverDocumentService = {
  async getApplicationDocuments(
    repos: ServerRepositories,
    applicationId: string,
    actor: AuthenticatedRequestUser,
    appEnv?: AppEnv
  ): Promise<{ documents: Document[]; checklist: DocumentChecklistItem[] }> {
    const app = await repos.applications.getById(applicationId);
    if (!app) {
      throw notFound('Application not found.');
    }

    if (actor.role !== 'ADMIN' && actor.applicantId !== app.applicantId) {
      throw forbidden('Access denied: you do not have permission to view these documents.');
    }

    const storedDocs =
      app.status === 'SUBMITTED' && !app.documentsAutoAttached && appEnv
        ? await withTransactionLock(`documents:application:${applicationId}`, async () => {
            const freshApp = await repos.applications.getById(applicationId);
            if (!freshApp) return [];
            return autoAttachSavedDocumentsOnServer(repos, appEnv, freshApp);
          })
        : await repos.documents.find((d) => d.applicationId === applicationId);
    const documents = storedDocs.map(toPublicDocument);

    const checklist: DocumentChecklistItem[] = REQUIRED_DOCUMENT_TYPES.map((docType) => {
      const rule = getDocumentRule(docType);
      const doc = documents.find((d) => d.docType === docType) ?? null;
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
        humanPresencePassed: doc?.humanPresencePassed,
        verificationNote: doc?.verificationNote,
        rejectionReason: doc?.rejectionReason,
      };
    });

    return { documents, checklist };
  },

  async uploadDocument(
    repos: ServerRepositories,
    appEnv: AppEnv,
    applicationId: string,
    rawDocType: string,
    file: { buffer: Buffer; originalname: string },
    actor: AuthenticatedRequestUser,
    simulate?: string,
    humanDetected?: string
  ): Promise<{ document: Document; application: Application }> {
    if (actor.role !== 'APPLICANT' || !actor.applicantId) {
      throw forbidden('Only applicants can upload application documents.');
    }

    const docType = parseDocumentTypeParam(rawDocType);

    // Quick pre-check before touching disk
    const initialApp = await repos.applications.getById(applicationId);
    if (!initialApp) {
      throw notFound('Application not found.');
    }
    if (initialApp.applicantId !== actor.applicantId) {
      throw forbidden('Access denied: you can only upload documents to your own application.');
    }
    if (initialApp.status === 'DRAFT') {
      throw conflict('Please submit your application before uploading documents.');
    }
    if (!isDocumentUploadAllowed(initialApp.status)) {
      throw conflict(
        'Documents are locked after admit card publication and cannot be replaced.'
      );
    }
    const existingAdmitCard = (
      await repos.admitCards.find((c) => c.applicationId === applicationId)
    )[0];
    if (existingAdmitCard) {
      throw conflict(
        'Documents are locked after admit card publication and cannot be replaced.'
      );
    }

    // Validate magic bytes, rule limits, dimensions, aspect ratio, and compute SHA-256
    const validated = validateDocumentBuffer(docType, file.buffer);
    const safeFileName = sanitizeClientFileName(file.originalname, validated.extension);
    const isPostVerified = isDocumentPostVerificationStage(initialApp.status);

    let humanPresencePassed: boolean | undefined;
    let verificationNote = 'Uploaded and awaiting submission.';

    if (docType === 'PHOTO') {
      const presence = await checkServerHumanPresence(
        {
          originalName: safeFileName,
          buffer: file.buffer,
          mimeType: validated.mimeType,
          simulate,
          humanDetected,
        },
        appEnv
      );
      humanPresencePassed = presence.passed;
      verificationNote = presence.note;

      if (isPostVerified && humanPresencePassed === false) {
        throw badRequest(
          'Not a human photo. Please upload your own 300×300 px photo.',
          'VALIDATION_ERROR',
          { file: 'Not a human photo. Please upload your own 300×300 px photo.' }
        );
      }
    }

    return withTransactionLock(`documents:application:${applicationId}`, async () => {
      await ensureDir(appEnv.UPLOAD_DIR);
      const storageKey = `${crypto.randomUUID()}${validated.extension}`;
      const diskPath = resolveSafeUploadPath(appEnv.UPLOAD_DIR, storageKey);

      let oldStorageKey: string | undefined;
      let writtenToDisk = false;

      try {
        await atomicWriteFile(diskPath, file.buffer);
        writtenToDisk = true;

        const result = await repos.store.withSnapshotRollback(
          ['documents', 'applications', 'notifications'],
          async () => {
            const app = await repos.applications.getById(applicationId);
            if (!app) {
              throw notFound('Application not found.');
            }
            if (app.applicantId !== actor.applicantId) {
              throw forbidden(
                'Access denied: you can only upload documents to your own application.'
              );
            }
            if (app.status === 'DRAFT') {
              throw conflict('Please submit your application before uploading documents.');
            }
            if (!isDocumentUploadAllowed(app.status)) {
              throw conflict(
                'Documents are locked after admit card publication and cannot be replaced.'
              );
            }
            const lockedByCard = (
              await repos.admitCards.find((c) => c.applicationId === applicationId)
            )[0];
            if (lockedByCard) {
              throw conflict(
                'Documents are locked after admit card publication and cannot be replaced.'
              );
            }

            const appDocs = await repos.documents.find((d) => d.applicationId === applicationId);
            const previousForType = appDocs.find((d) => d.docType === docType);
            oldStorageKey = previousForType?.storageKey;

            const otherDocs = appDocs.filter((d) => d.docType !== docType);
            const postVerifiedNow = isDocumentPostVerificationStage(app.status);
            if (
              postVerifiedNow &&
              otherDocs.some((d) => d.fileHash && d.fileHash === validated.fileHash)
            ) {
              throw badRequest(
                'Duplicate file detected. Photo and Signature must be different files.',
                'VALIDATION_ERROR',
                {
                  file: 'Duplicate file detected. Photo and Signature must be different files.',
                }
              );
            }

            if (previousForType) {
              await repos.documents.remove(previousForType.id);
            }

            // Reset any duplicate-hash failure on another slot if the duplicate hash changed
            const normalizedOtherDocs: StoredDocument[] = [];
            for (const other of otherDocs) {
              if (
                previousForType?.fileHash &&
                other.fileHash === previousForType.fileHash &&
                other.fileHash !== validated.fileHash &&
                isDocumentFailedStatus(other.verificationStatus) &&
                other.verificationNote.toLowerCase().includes('duplicate')
              ) {
                const resetDoc = await repos.documents.update(other.id, {
                  verificationStatus: 'PENDING',
                  verificationNote: 'Awaiting re-verification after document replacement.',
                });
                normalizedOtherDocs.push(resetDoc);
              } else {
                normalizedOtherDocs.push(other);
              }
            }

            const now = new Date().toISOString();
            const newDoc: StoredDocument = {
              id: `doc_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`,
              applicationId,
              applicantId: app.applicantId,
              docType,
              fileName: safeFileName,
              mimeType: validated.mimeType,
              sizeBytes: validated.sizeBytes,
              fileHash: validated.fileHash,
              width: validated.width,
              height: validated.height,
              humanPresencePassed,
              reusedFromProfile: false,
              verificationStatus: postVerifiedNow ? 'VERIFIED' : 'PENDING',
              verificationNote: postVerifiedNow
                ? docType === 'PHOTO'
                  ? 'Human verification passed (OK). Verified.'
                  : 'Verified automatically.'
                : verificationNote,
              uploadedAt: now,
              storageKey,
            };

            const insertedDoc = await repos.documents.insert(newDoc);

            const rule = getDocumentRule(docType);
            const anyOtherFailed = normalizedOtherDocs.some((d) =>
              isDocumentFailedStatus(d.verificationStatus)
            );
            const replacedFailedDoc = Boolean(
              previousForType && isDocumentFailedStatus(previousForType.verificationStatus)
            );

            let nextApp: Application = {
              ...app,
              documentsAutoAttached: app.documentsAutoAttached ?? true,
              updatedAt: now,
            };

            if (docType === 'PHOTO' && humanPresencePassed === false) {
              const applicant = await repos.applicants.getById(app.applicantId);
              if (applicant) {
                await repos.notifications.insert({
                  id: `notif_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`,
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
              const applicant = await repos.applicants.getById(app.applicantId);
              if (applicant) {
                const notif: Notification = {
                  id: `notif_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`,
                  userId: applicant.userId,
                  title: 'Documents Re-uploaded',
                  message: `Your ${rule.label} has been re-uploaded for ${app.applicationNo}. Submit for verification when ready.`,
                  isRead: false,
                  createdAt: now,
                };
                await repos.notifications.insert(notif);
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
              const applicant = await repos.applicants.getById(app.applicantId);
              if (applicant) {
                const notif: Notification = {
                  id: `notif_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`,
                  userId: applicant.userId,
                  title: 'Failed Document Replaced',
                  message: `Your replacement ${rule.label} for ${app.applicationNo} is saved. Submit again to verify.`,
                  isRead: false,
                  createdAt: now,
                };
                await repos.notifications.insert(notif);
              }
            }

            const savedApp = await repos.applications.update(applicationId, nextApp);

            return {
              document: toPublicDocument(insertedDoc),
              application: savedApp,
            };
          }
        );

        // Delete superseded file only after metadata commit succeeded
        if (oldStorageKey && oldStorageKey !== storageKey) {
          await deleteUploadFileQuietly(appEnv.UPLOAD_DIR, oldStorageKey);
        }

        return result;
      } catch (err) {
        if (writtenToDisk) {
          await deleteUploadFileQuietly(appEnv.UPLOAD_DIR, storageKey);
        }
        throw err;
      }
    });
  },

  async removeDocument(
    repos: ServerRepositories,
    appEnv: AppEnv,
    documentId: string,
    actor: AuthenticatedRequestUser
  ): Promise<void> {
    if (actor.role !== 'APPLICANT' || !actor.applicantId) {
      throw forbidden('Only applicants can remove uploaded documents.');
    }

    const existing = await repos.documents.getById(documentId);
    if (!existing) {
      throw notFound('Document not found.');
    }

    await withTransactionLock(`documents:application:${existing.applicationId}`, async () => {
      const target = await repos.documents.getById(documentId);
      if (!target) {
        throw notFound('Document not found.');
      }

      const app = await repos.applications.getById(target.applicationId);
      if (!app) {
        throw notFound('Application not found.');
      }
      if (app.applicantId !== actor.applicantId) {
        throw forbidden('Access denied: you cannot remove another applicant document.');
      }
      if (!isDocumentRemovalAllowed(app.status)) {
        throw conflict('Documents are locked and cannot be removed.');
      }
      const lockedByCard = (
        await repos.admitCards.find((c) => c.applicationId === app.id)
      )[0];
      if (lockedByCard) {
        throw conflict('Documents are locked after admit card publication and cannot be removed.');
      }

      await repos.documents.remove(target.id);
      if (!app.documentsAutoAttached) {
        await repos.applications.update(app.id, { documentsAutoAttached: true });
      }
      await deleteUploadFileQuietly(appEnv.UPLOAD_DIR, target.storageKey);
    });
  },

  async getDocumentFileForActor(
    repos: ServerRepositories,
    appEnv: AppEnv,
    documentId: string,
    actor: AuthenticatedRequestUser,
    mode: 'file' | 'thumbnail'
  ): Promise<{ document: Document; filePath: string }> {
    const stored = await repos.documents.getById(documentId);
    if (!stored) {
      throw notFound('Document not found.');
    }

    if (actor.role !== 'ADMIN' && actor.applicantId !== stored.applicantId) {
      throw forbidden('Access denied: you do not have permission to access this document.');
    }

    if (mode === 'thumbnail' && stored.mimeType === 'application/pdf') {
      throw notFound('No thumbnail preview available for PDF documents.', 'NO_THUMBNAIL');
    }

    const filePath = resolveSafeUploadPath(appEnv.UPLOAD_DIR, stored.storageKey);
    if (!(await fileExists(filePath))) {
      throw notFound('Stored document file not found.', 'NOT_FOUND');
    }

    return {
      document: toPublicDocument(stored),
      filePath,
    };
  },

  async verifyApplicationDocuments(
    repos: ServerRepositories,
    applicationId: string,
    actor: AuthenticatedRequestUser,
    appEnv?: AppEnv
  ): Promise<ServerVerificationResult> {
    if (actor.role !== 'APPLICANT' || !actor.applicantId) {
      throw forbidden('Only the owning applicant can submit documents for verification.');
    }

    return withTransactionLock(`documents:application:${applicationId}`, async () => {
      const initialApp = await repos.applications.getById(applicationId);
      if (!initialApp) {
        throw notFound('Application not found.');
      }
      if (initialApp.applicantId !== actor.applicantId) {
        throw forbidden('Access denied: you can only verify your own application documents.');
      }
      if (initialApp.status === 'DRAFT') {
        throw conflict('Please submit your application before running document verification.');
      }

      const appDocs =
        initialApp.status === 'SUBMITTED' && !initialApp.documentsAutoAttached && appEnv
          ? await autoAttachSavedDocumentsOnServer(repos, appEnv, initialApp)
          : await repos.documents.find((d) => d.applicationId === applicationId);
      const app = (await repos.applications.getById(applicationId)) ?? initialApp;

      // Idempotent return once verified or in later stage
      if (isDocumentPostVerificationStage(app.status) || !isDocumentUploadAllowed(app.status)) {
        return {
          application: app,
          documents: appDocs.map(toPublicDocument),
          outcome: 'VERIFIED',
          summary: 'Documents are already verified.',
          verified: true,
          missingTypes: [],
          exceptionReasons: [],
        };
      }

      // 1. Completeness check (missing docs keep SUBMITTED)
      const missingTypes = REQUIRED_DOCUMENT_TYPES.filter(
        (docType) => !appDocs.some((d) => d.docType === docType)
      );
      if (missingTypes.length > 0) {
        const missingLabels = missingTypes.map((t) => DOCUMENT_RULES[t].label).join(', ');
        return {
          application: app,
          documents: appDocs.map(toPublicDocument),
          outcome: 'MISSING',
          summary: `Missing required documents: ${missingLabels}.`,
          verified: false,
          missingTypes,
          exceptionReasons: [],
        };
      }

      const docByType = new Map<DocumentType, StoredDocument>();
      appDocs.forEach((doc) => docByType.set(doc.docType, doc));

      const failureReasonsByType = new Map<DocumentType, string[]>();
      REQUIRED_DOCUMENT_TYPES.forEach((t) => failureReasonsByType.set(t, []));

      // 2. Per-document rule check from documentRules.ts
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
          types.slice(1).forEach((dupType) => {
            failureReasonsByType
              .get(dupType)!
              .push(`Duplicate file detected: identical file used for ${labels}.`);
          });
        }
      }

      const exceptionReasons: string[] = [];
      const now = new Date().toISOString();

      const updatedStoredDocs: StoredDocument[] = REQUIRED_DOCUMENT_TYPES.map((docType) => {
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
      const nextStatus = hasException ? 'DOC_EXCEPTION' : 'DOCUMENTS_VERIFIED';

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

      await repos.store.withSnapshotRollback(
        ['documents', 'applications', 'notifications'],
        async () => {
          for (const doc of updatedStoredDocs) {
            await repos.documents.update(doc.id, doc);
          }
          await repos.applications.update(applicationId, nextApp);

          if (!sameStatusAlready) {
            const applicant = await repos.applicants.getById(app.applicantId);
            if (applicant) {
              const notif: Notification = hasException
                ? {
                    id: `notif_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`,
                    userId: applicant.userId,
                    title: 'Document Exception Flagged',
                    message: `Application ${app.applicationNo} requires document review: ${exceptionReasons.join(' ')}`,
                    isRead: false,
                    createdAt: now,
                  }
                : {
                    id: `notif_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`,
                    userId: applicant.userId,
                    title: 'Documents Verified',
                    message: `All required documents for ${app.applicationNo} passed automated verification. Proceed to application fee payment.`,
                    isRead: false,
                    createdAt: now,
                  };
              await repos.notifications.insert(notif);
            }
          }
        }
      );

      const publicDocs = updatedStoredDocs.map(toPublicDocument);
      return {
        application: nextApp,
        documents: publicDocs,
        outcome: hasException ? 'DOC_EXCEPTION' : 'VERIFIED',
        summary: hasException
          ? exceptionReasons.join(' ')
          : 'All required documents passed automated verification.',
        verified: !hasException,
        missingTypes: [],
        exceptionReasons,
      };
    });
  },
};
