import crypto from 'node:crypto';
import {
  ADMIN_REJECTION_MIN_REASON_LENGTH,
  DOCUMENT_RULES,
  REQUIRED_DOCUMENT_TYPES,
} from '../../src/data/documentRules.ts';
import type {
  Application,
  AuditLog,
  Document,
  DocumentType,
  Notification,
  PublicProgram,
  PublicUser,
  Applicant,
} from '../../src/data/types.ts';
import type {
  AdminAuditTrailEntry,
  AdminExceptionFilterStatus,
  AdminExceptionListItem,
} from '../../src/services/adminDocumentService.ts';
import {
  toPublicDocument,
  toPublicUser,
  type ServerRepositories,
} from '../repositories/index.ts';
import { badRequest, conflict, notFound } from '../utils/AppError.ts';
import { withTransactionLock } from '../utils/mutex.ts';
import { toPublicProgram } from './programService.ts';

function summarizeReasons(app: Application, docs: Document[]): string {
  if (app.status === 'DOCUMENTS_REJECTED' && app.rejectionReason) {
    return app.rejectionReason;
  }
  if (app.exceptionReasons && app.exceptionReasons.length > 0) {
    return app.exceptionReasons.join(' ');
  }
  const flaggedNotes = docs
    .filter((d) => d.verificationStatus === 'FAILED' || d.verificationStatus === 'EXCEPTION')
    .map((d) => d.rejectionReason || d.verificationNote)
    .filter(Boolean);
  if (flaggedNotes.length > 0) {
    return flaggedNotes.join(' ');
  }
  if (app.status === 'DOCUMENTS_VERIFIED') {
    return 'Approved after admin review.';
  }
  return 'Automated verification flagged document issue.';
}

export interface ServerAdminExceptionDetail {
  application: Application;
  applicant: Applicant;
  user: PublicUser;
  program: PublicProgram | null;
  documents: Document[];
  logs: AdminAuditTrailEntry[];
  exceptionReasons: string[];
}

export const serverAdminDocumentService = {
  async listExceptions(
    repos: ServerRepositories,
    filters: {
      status?: AdminExceptionFilterStatus;
      search?: string;
      page?: number;
      limit?: number;
    } = {}
  ): Promise<{ items: AdminExceptionListItem[]; total: number }> {
    const statusFilter: AdminExceptionFilterStatus = filters.status ?? 'DOC_EXCEPTION';
    const searchQuery = (filters.search ?? '').trim().toLowerCase();
    const page = Math.max(1, filters.page ?? 1);
    const limit = Math.min(100, Math.max(1, filters.limit ?? 50));

    const [applications, applicants, users, programs, storedDocs, auditLogs] = await Promise.all([
      repos.applications.list(),
      repos.applicants.list(),
      repos.users.list(),
      repos.programs.list(),
      repos.documents.list(),
      repos.auditLogs.list(),
    ]);

    const applicantById = new Map(applicants.map((a) => [a.id, a]));
    const userById = new Map(users.map((u) => [u.id, u]));
    const programById = new Map(programs.map((p) => [p.id, p]));
    const docReviewedAppIds = new Set(
      auditLogs.filter((l) => l.entityType === 'DOCUMENT').map((l) => l.entityId)
    );

    const filteredApps = applications.filter((app) => {
      if (statusFilter === 'DOC_EXCEPTION') return app.status === 'DOC_EXCEPTION';
      if (statusFilter === 'DOCUMENTS_REJECTED') return app.status === 'DOCUMENTS_REJECTED';
      return (
        app.status === 'DOC_EXCEPTION' ||
        app.status === 'DOCUMENTS_REJECTED' ||
        docReviewedAppIds.has(app.id)
      );
    });

    const rows: AdminExceptionListItem[] = filteredApps.map((app) => {
      const applicant = applicantById.get(app.applicantId);
      const user = applicant ? userById.get(applicant.userId) : undefined;
      const program = programById.get(app.programId);
      const appDocs = storedDocs
        .filter((d) => d.applicationId === app.id)
        .map(toPublicDocument);

      return {
        applicationId: app.id,
        applicationNo: app.applicationNo,
        applicantId: app.applicantId,
        applicantName: user?.fullName ?? 'Unknown Applicant',
        applicantEmail: user?.email ?? '—',
        unitCode: program?.unitCode ?? '—',
        programName: program?.name ?? 'Program',
        status: app.status,
        reasonSummary: summarizeReasons(app, appDocs),
        updatedAt: app.updatedAt,
      };
    });

    const searched = searchQuery
      ? rows.filter(
          (row) =>
            row.applicantName.toLowerCase().includes(searchQuery) ||
            row.applicationNo.toLowerCase().includes(searchQuery) ||
            row.unitCode.toLowerCase().includes(searchQuery)
        )
      : rows;

    searched.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

    const total = searched.length;
    const start = (page - 1) * limit;
    const items = searched.slice(start, start + limit);

    return { items, total };
  },

  async getExceptionDetail(
    repos: ServerRepositories,
    applicationId: string
  ): Promise<ServerAdminExceptionDetail> {
    const app = await repos.applications.getById(applicationId);
    if (!app) {
      throw notFound('Application not found.');
    }

    const applicant = await repos.applicants.getById(app.applicantId);
    if (!applicant) {
      throw notFound('Applicant record not found.');
    }

    const user = await repos.users.getById(applicant.userId);
    if (!user) {
      throw notFound('Applicant user account not found.');
    }

    const [program, storedDocs, allUsers, allAuditLogs] = await Promise.all([
      repos.programs.getById(app.programId),
      repos.documents.find((d) => d.applicationId === applicationId),
      repos.users.list(),
      repos.auditLogs.find((l) => l.entityType === 'DOCUMENT' && l.entityId === applicationId),
    ]);

    const documents = storedDocs.map(toPublicDocument);
    const userById = new Map(allUsers.map((u) => [u.id, u]));

    const logs: AdminAuditTrailEntry[] = [...allAuditLogs]
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((log) => ({
        ...log,
        actorName: userById.get(log.actorUserId)?.fullName ?? 'Admin',
      }));

    const exceptionReasons =
      app.exceptionReasons && app.exceptionReasons.length > 0
        ? app.exceptionReasons
        : documents
            .filter(
              (d) =>
                d.verificationStatus === 'FAILED' ||
                d.verificationStatus === 'EXCEPTION' ||
                d.humanPresencePassed === false
            )
            .map((d) => d.verificationNote)
            .filter(Boolean);

    return {
      application: app,
      applicant,
      user: toPublicUser(user),
      program: program ? toPublicProgram(program) : null,
      documents,
      logs,
      exceptionReasons,
    };
  },

  async approveException(
    repos: ServerRepositories,
    applicationId: string,
    adminUserId: string,
    note?: string
  ): Promise<Application> {
    return withTransactionLock(`documents:application:${applicationId}`, async () => {
      const app = await repos.applications.getById(applicationId);
      if (!app) {
        throw notFound('Application not found.');
      }
      if (app.status !== 'DOC_EXCEPTION') {
        throw conflict(
          `Cannot approve: application is currently in ${app.status} status (expected DOC_EXCEPTION).`
        );
      }

      const now = new Date().toISOString();
      const trimmedNote = note?.trim() || 'Approved by Admission Admin after manual review.';

      return repos.store.withSnapshotRollback(
        ['documents', 'applications', 'auditLogs', 'notifications'],
        async () => {
          const appDocuments = await repos.documents.find(
            (d) => d.applicationId === applicationId
          );

          const beforeSnapshot = JSON.stringify({
            status: app.status,
            documents: appDocuments.map((d) => ({
              docType: d.docType,
              verificationStatus: d.verificationStatus,
            })),
          });

          const updatedDocs = [];
          for (const d of appDocuments) {
            const updated = await repos.documents.update(d.id, {
              verificationStatus: 'VERIFIED',
              verificationNote: trimmedNote,
              rejectionReason: undefined,
            });
            updatedDocs.push(updated);
          }

          const updatedApp: Application = {
            ...app,
            status: 'DOCUMENTS_VERIFIED',
            rejectionReason: undefined,
            exceptionReasons: undefined,
            updatedAt: now,
          };
          const savedApp = await repos.applications.update(applicationId, updatedApp);

          const afterSnapshot = JSON.stringify({
            status: savedApp.status,
            documents: updatedDocs.map((d) => ({
              docType: d.docType,
              verificationStatus: d.verificationStatus,
            })),
          });

          const auditEntry: AuditLog = {
            id: `audit_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`,
            actorUserId: adminUserId,
            entityType: 'DOCUMENT',
            entityId: applicationId,
            action: 'APPROVE_DOCUMENT_EXCEPTION',
            reason: trimmedNote,
            beforeSnapshot,
            afterSnapshot,
            createdAt: now,
          };
          await repos.auditLogs.insert(auditEntry);

          const applicant = await repos.applicants.getById(app.applicantId);
          if (applicant) {
            const notif: Notification = {
              id: `notif_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`,
              userId: applicant.userId,
              title: 'Documents Approved',
              message: `Your documents for application ${app.applicationNo} have been approved. You can now proceed to application fee payment.`,
              isRead: false,
              createdAt: now,
            };
            await repos.notifications.insert(notif);
          }

          return savedApp;
        }
      );
    });
  },

  async rejectException(
    repos: ServerRepositories,
    applicationId: string,
    adminUserId: string,
    reason: string,
    docTypes: DocumentType[]
  ): Promise<Application> {
    const trimmedReason = (reason ?? '').trim();
    if (trimmedReason.length < ADMIN_REJECTION_MIN_REASON_LENGTH) {
      const msg = `Rejection reason must be at least ${ADMIN_REJECTION_MIN_REASON_LENGTH} characters.`;
      throw badRequest(msg, 'VALIDATION_ERROR', { reason: msg });
    }

    const validSet = new Set<string>(REQUIRED_DOCUMENT_TYPES);
    const uniqueTypes = Array.from(new Set(docTypes ?? []));
    if (uniqueTypes.length === 0 || uniqueTypes.some((t) => !validSet.has(t))) {
      const msg = 'Select at least one valid document type to reject.';
      throw badRequest(msg, 'VALIDATION_ERROR', { docTypes: msg });
    }

    return withTransactionLock(`documents:application:${applicationId}`, async () => {
      const app = await repos.applications.getById(applicationId);
      if (!app) {
        throw notFound('Application not found.');
      }
      if (app.status !== 'DOC_EXCEPTION') {
        throw conflict(
          `Cannot reject: application is currently in ${app.status} status (expected DOC_EXCEPTION).`
        );
      }

      const rejectedSet = new Set<DocumentType>(uniqueTypes);
      const now = new Date().toISOString();

      return repos.store.withSnapshotRollback(
        ['documents', 'applications', 'auditLogs', 'notifications'],
        async () => {
          const appDocuments = await repos.documents.find(
            (d) => d.applicationId === applicationId
          );

          const beforeSnapshot = JSON.stringify({
            status: app.status,
            documents: appDocuments.map((d) => ({
              docType: d.docType,
              verificationStatus: d.verificationStatus,
            })),
          });

          for (const d of appDocuments) {
            if (rejectedSet.has(d.docType)) {
              await repos.documents.update(d.id, {
                verificationStatus: 'FAILED',
                verificationNote: `Rejected: ${trimmedReason}`,
                rejectionReason: trimmedReason,
              });
            }
          }

          const updatedApp: Application = {
            ...app,
            status: 'DOCUMENTS_REJECTED',
            rejectionReason: trimmedReason,
            updatedAt: now,
          };
          const savedApp = await repos.applications.update(applicationId, updatedApp);

          const afterSnapshot = JSON.stringify({
            status: savedApp.status,
            rejectedDocTypes: uniqueTypes,
            rejectionReason: trimmedReason,
          });

          const auditEntry: AuditLog = {
            id: `audit_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`,
            actorUserId: adminUserId,
            entityType: 'DOCUMENT',
            entityId: applicationId,
            action: 'REJECT_DOCUMENT_EXCEPTION',
            reason: trimmedReason,
            beforeSnapshot,
            afterSnapshot,
            createdAt: now,
          };
          await repos.auditLogs.insert(auditEntry);

          const rejectedLabels = uniqueTypes.map((t) => DOCUMENT_RULES[t].label).join(', ');
          const applicant = await repos.applicants.getById(app.applicantId);
          if (applicant) {
            const notif: Notification = {
              id: `notif_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`,
              userId: applicant.userId,
              title: 'Documents Rejected',
              message: `Documents (${rejectedLabels}) for ${app.applicationNo} were rejected: ${trimmedReason}. Please upload replacement files.`,
              isRead: false,
              createdAt: now,
            };
            await repos.notifications.insert(notif);
          }

          return savedApp;
        }
      );
    });
  },
};
