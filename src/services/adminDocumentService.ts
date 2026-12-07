import { isApiMode } from '../config/dataSource';
import { ADMIN_REJECTION_MIN_REASON_LENGTH, DOCUMENT_RULES } from '../data/documentRules';
import {
  AAMS_STORAGE_KEYS,
  getCollection,
  getStorageItem,
  initializeSeedData,
  removeStorageItem,
  setCollection,
  setStorageItem,
  simulatedDelay,
} from '../data/store';
import type {
  Applicant,
  Application,
  ApplicationStatus,
  AuditLog,
  Document,
  DocumentType,
  Notification,
  Program,
  PublicUser,
  User,
} from '../data/types';
import { apiRequest } from '../lib/apiClient';
import { getDocumentThumbnailUrl } from './documentService';
import { assertAdminAccess } from './ownership';

export type AdminExceptionFilterStatus = 'DOC_EXCEPTION' | 'DOCUMENTS_REJECTED' | 'ALL';

export interface AdminExceptionListFilters {
  status?: AdminExceptionFilterStatus;
  search?: string;
}

export interface AdminExceptionListItem {
  applicationId: string;
  applicationNo: string;
  applicantId: string;
  applicantName: string;
  applicantEmail: string;
  unitCode: string;
  programName: string;
  status: ApplicationStatus;
  reasonSummary: string;
  updatedAt: string;
}

export interface AdminAuditTrailEntry extends AuditLog {
  actorName: string;
}

export interface AdminExceptionDetail {
  application: Application;
  applicant: Applicant;
  user: User | PublicUser;
  program: Program | null;
  documents: Document[];
  exceptionReasons: string[];
  auditLogs: AdminAuditTrailEntry[];
}

function commitAdminCollectionsAtomically(writes: Array<{ key: string; value: unknown[] }>): void {
  const snapshots = writes.map(({ key }) => ({
    key,
    prevRaw: getStorageItem(key),
  }));

  try {
    writes.forEach(({ key, value }) => {
      setCollection(key, value);
    });
  } catch (err) {
    snapshots.forEach(({ key, prevRaw }) => {
      if (prevRaw !== null) setStorageItem(key, prevRaw);
      else removeStorageItem(key);
    });
    throw err;
  }
}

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

export const adminDocumentService = {
  async listExceptions(
    filters: AdminExceptionListFilters = {}
  ): Promise<AdminExceptionListItem[]> {
    if (isApiMode()) {
      const params = new URLSearchParams();
      if (filters.status) params.set('status', filters.status);
      if (filters.search?.trim()) params.set('search', filters.search.trim());
      params.set('limit', '100');
      const res = await apiRequest<{ items: AdminExceptionListItem[]; total: number }>(
        `/api/admin/documents/exceptions?${params.toString()}`
      );
      return res.items;
    }

    initializeSeedData();
    await simulatedDelay(110);
    assertAdminAccess();

    const statusFilter = filters.status ?? 'DOC_EXCEPTION';
    const searchQuery = (filters.search ?? '').trim().toLowerCase();

    const applications = getCollection<Application>(AAMS_STORAGE_KEYS.APPLICATIONS);
    const applicants = getCollection<Applicant>(AAMS_STORAGE_KEYS.APPLICANTS);
    const users = getCollection<User>(AAMS_STORAGE_KEYS.USERS);
    const programs = getCollection<Program>(AAMS_STORAGE_KEYS.PROGRAMS);
    const documents = getCollection<Document>(AAMS_STORAGE_KEYS.DOCUMENTS);
    const auditLogs = getCollection<AuditLog>(AAMS_STORAGE_KEYS.AUDIT_LOGS);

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
      const appDocs = documents.filter((d) => d.applicationId === app.id);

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

    return searched.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  },

  async getExceptionDetail(applicationId: string): Promise<AdminExceptionDetail> {
    if (isApiMode()) {
      const res = await apiRequest<{
        application: Application;
        applicant: Applicant;
        user: PublicUser;
        program: Program | null;
        documents: Document[];
        logs: AdminAuditTrailEntry[];
        exceptionReasons?: string[];
      }>(`/api/admin/documents/exceptions/${encodeURIComponent(applicationId)}`);

      const documents = res.documents.map((doc) => ({
        ...doc,
        previewDataUrl:
          doc.mimeType === 'application/pdf' ? undefined : getDocumentThumbnailUrl(doc.id),
      }));

      const exceptionReasons =
        res.exceptionReasons && res.exceptionReasons.length > 0
          ? res.exceptionReasons
          : res.application.exceptionReasons && res.application.exceptionReasons.length > 0
            ? res.application.exceptionReasons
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
        application: res.application,
        applicant: res.applicant,
        user: res.user,
        program: res.program,
        documents,
        exceptionReasons,
        auditLogs: res.logs ?? [],
      };
    }

    initializeSeedData();
    await simulatedDelay(90);
    assertAdminAccess();

    const applications = getCollection<Application>(AAMS_STORAGE_KEYS.APPLICATIONS);
    const app = applications.find((a) => a.id === applicationId);
    if (!app) {
      throw new Error('Application not found.');
    }

    const applicants = getCollection<Applicant>(AAMS_STORAGE_KEYS.APPLICANTS);
    const applicant = applicants.find((a) => a.id === app.applicantId);
    if (!applicant) {
      throw new Error('Applicant record not found.');
    }

    const users = getCollection<User>(AAMS_STORAGE_KEYS.USERS);
    const user = users.find((u) => u.id === applicant.userId);
    if (!user) {
      throw new Error('Applicant user account not found.');
    }

    const programs = getCollection<Program>(AAMS_STORAGE_KEYS.PROGRAMS);
    const program = programs.find((p) => p.id === app.programId) ?? null;

    const documents = getCollection<Document>(AAMS_STORAGE_KEYS.DOCUMENTS).filter(
      (d) => d.applicationId === applicationId
    );

    const userById = new Map(users.map((u) => [u.id, u]));
    const auditLogs: AdminAuditTrailEntry[] = getCollection<AuditLog>(
      AAMS_STORAGE_KEYS.AUDIT_LOGS
    )
      .filter((log) => log.entityType === 'DOCUMENT' && log.entityId === applicationId)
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
      user,
      program,
      documents,
      exceptionReasons,
      auditLogs,
    };
  },

  async approveException(
    applicationId: string,
    adminUserId: string,
    note?: string
  ): Promise<Application> {
    if (isApiMode()) {
      const res = await apiRequest<{ application: Application }>(
        `/api/admin/documents/exceptions/${encodeURIComponent(applicationId)}/approve`,
        {
          method: 'POST',
          body: JSON.stringify(note?.trim() ? { note: note.trim() } : {}),
        }
      );
      return res.application;
    }

    initializeSeedData();
    await simulatedDelay(140);
    assertAdminAccess();

    const users = getCollection<User>(AAMS_STORAGE_KEYS.USERS);
    const adminUser = users.find((u) => u.id === adminUserId && u.role === 'ADMIN');
    if (!adminUser) {
      throw new Error('Valid Admin user account is required to approve exceptions.');
    }

    const applications = getCollection<Application>(AAMS_STORAGE_KEYS.APPLICATIONS);
    const app = applications.find((a) => a.id === applicationId);
    if (!app) {
      throw new Error('Application not found.');
    }
    if (app.status !== 'DOC_EXCEPTION') {
      throw new Error(
        `Cannot approve: application is currently in ${app.status} status (expected DOC_EXCEPTION).`
      );
    }

    const applicants = getCollection<Applicant>(AAMS_STORAGE_KEYS.APPLICANTS);
    const applicant = applicants.find((a) => a.id === app.applicantId);
    const allDocuments = getCollection<Document>(AAMS_STORAGE_KEYS.DOCUMENTS);
    const appDocuments = allDocuments.filter((d) => d.applicationId === applicationId);
    const auditLogs = getCollection<AuditLog>(AAMS_STORAGE_KEYS.AUDIT_LOGS);
    const notifications = getCollection<Notification>(AAMS_STORAGE_KEYS.NOTIFICATIONS);

    const now = new Date().toISOString();
    const trimmedNote = note?.trim() || 'Approved by Admission Admin after manual review.';

    const beforeSnapshot = JSON.stringify({
      status: app.status,
      documents: appDocuments.map((d) => ({
        docType: d.docType,
        verificationStatus: d.verificationStatus,
      })),
    });

    const updatedDocs = allDocuments.map((d) =>
      d.applicationId === applicationId
        ? {
            ...d,
            verificationStatus: 'VERIFIED' as const,
            verificationNote: trimmedNote,
            rejectionReason: undefined,
          }
        : d
    );

    const updatedApp: Application = {
      ...app,
      status: 'DOCUMENTS_VERIFIED',
      rejectionReason: undefined,
      exceptionReasons: undefined,
      updatedAt: now,
    };

    const nextApplications = applications.map((a) =>
      a.id === applicationId ? updatedApp : a
    );

    const afterSnapshot = JSON.stringify({
      status: updatedApp.status,
      documents: updatedDocs
        .filter((d) => d.applicationId === applicationId)
        .map((d) => ({
          docType: d.docType,
          verificationStatus: d.verificationStatus,
        })),
    });

    const auditEntry: AuditLog = {
      id: `audit_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      actorUserId: adminUser.id,
      entityType: 'DOCUMENT',
      entityId: applicationId,
      action: 'APPROVE_DOCUMENT_EXCEPTION',
      reason: trimmedNote,
      beforeSnapshot,
      afterSnapshot,
      createdAt: now,
    };

    const nextNotifications = [...notifications];
    if (applicant) {
      nextNotifications.unshift({
        id: `notif_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        userId: applicant.userId,
        title: 'Documents Approved',
        message: `Your documents for application ${app.applicationNo} have been approved. You can now proceed to application fee payment.`,
        isRead: false,
        createdAt: now,
      });
    }

    commitAdminCollectionsAtomically([
      { key: AAMS_STORAGE_KEYS.DOCUMENTS, value: updatedDocs },
      { key: AAMS_STORAGE_KEYS.APPLICATIONS, value: nextApplications },
      { key: AAMS_STORAGE_KEYS.AUDIT_LOGS, value: [auditEntry, ...auditLogs] },
      { key: AAMS_STORAGE_KEYS.NOTIFICATIONS, value: nextNotifications },
    ]);

    return updatedApp;
  },

  async rejectException(
    applicationId: string,
    adminUserId: string,
    reason: string,
    docTypes: DocumentType[]
  ): Promise<Application> {
    if (isApiMode()) {
      const res = await apiRequest<{ application: Application }>(
        `/api/admin/documents/exceptions/${encodeURIComponent(applicationId)}/reject`,
        {
          method: 'POST',
          body: JSON.stringify({ reason, docTypes }),
        }
      );
      return res.application;
    }

    initializeSeedData();
    await simulatedDelay(140);
    assertAdminAccess();

    const users = getCollection<User>(AAMS_STORAGE_KEYS.USERS);
    const adminUser = users.find((u) => u.id === adminUserId && u.role === 'ADMIN');
    if (!adminUser) {
      throw new Error('Valid Admin user account is required to reject exceptions.');
    }

    const trimmedReason = reason.trim();
    if (trimmedReason.length < ADMIN_REJECTION_MIN_REASON_LENGTH) {
      throw new Error(
        `Rejection reason must be at least ${ADMIN_REJECTION_MIN_REASON_LENGTH} characters.`
      );
    }

    if (!docTypes || docTypes.length === 0) {
      throw new Error('Select at least one document to reject.');
    }

    const applications = getCollection<Application>(AAMS_STORAGE_KEYS.APPLICATIONS);
    const app = applications.find((a) => a.id === applicationId);
    if (!app) {
      throw new Error('Application not found.');
    }
    if (app.status !== 'DOC_EXCEPTION') {
      throw new Error(
        `Cannot reject: application is currently in ${app.status} status (expected DOC_EXCEPTION).`
      );
    }

    const applicants = getCollection<Applicant>(AAMS_STORAGE_KEYS.APPLICANTS);
    const applicant = applicants.find((a) => a.id === app.applicantId);
    const allDocuments = getCollection<Document>(AAMS_STORAGE_KEYS.DOCUMENTS);
    const appDocuments = allDocuments.filter((d) => d.applicationId === applicationId);
    const auditLogs = getCollection<AuditLog>(AAMS_STORAGE_KEYS.AUDIT_LOGS);
    const notifications = getCollection<Notification>(AAMS_STORAGE_KEYS.NOTIFICATIONS);

    const rejectedSet = new Set<DocumentType>(docTypes);
    const now = new Date().toISOString();

    const beforeSnapshot = JSON.stringify({
      status: app.status,
      documents: appDocuments.map((d) => ({
        docType: d.docType,
        verificationStatus: d.verificationStatus,
      })),
    });

    const updatedDocs = allDocuments.map((d) => {
      if (d.applicationId !== applicationId) return d;
      if (rejectedSet.has(d.docType)) {
        return {
          ...d,
          verificationStatus: 'FAILED' as const,
          verificationNote: `Rejected: ${trimmedReason}`,
          rejectionReason: trimmedReason,
        };
      }
      return d;
    });

    const updatedApp: Application = {
      ...app,
      status: 'DOCUMENTS_REJECTED',
      rejectionReason: trimmedReason,
      updatedAt: now,
    };

    const nextApplications = applications.map((a) =>
      a.id === applicationId ? updatedApp : a
    );

    const afterSnapshot = JSON.stringify({
      status: updatedApp.status,
      rejectedDocTypes: docTypes,
      rejectionReason: trimmedReason,
    });

    const auditEntry: AuditLog = {
      id: `audit_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      actorUserId: adminUser.id,
      entityType: 'DOCUMENT',
      entityId: applicationId,
      action: 'REJECT_DOCUMENT_EXCEPTION',
      reason: trimmedReason,
      beforeSnapshot,
      afterSnapshot,
      createdAt: now,
    };

    const rejectedLabels = docTypes.map((t) => DOCUMENT_RULES[t].label).join(', ');
    const nextNotifications = [...notifications];
    if (applicant) {
      nextNotifications.unshift({
        id: `notif_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        userId: applicant.userId,
        title: 'Documents Rejected',
        message: `Documents (${rejectedLabels}) for ${app.applicationNo} were rejected: ${trimmedReason}. Please upload replacement files.`,
        isRead: false,
        createdAt: now,
      });
    }

    commitAdminCollectionsAtomically([
      { key: AAMS_STORAGE_KEYS.DOCUMENTS, value: updatedDocs },
      { key: AAMS_STORAGE_KEYS.APPLICATIONS, value: nextApplications },
      { key: AAMS_STORAGE_KEYS.AUDIT_LOGS, value: [auditEntry, ...auditLogs] },
      { key: AAMS_STORAGE_KEYS.NOTIFICATIONS, value: nextNotifications },
    ]);

    return updatedApp;
  },
};
