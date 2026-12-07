import { isApiMode } from '../config/dataSource';
import type { AuditLog, Notice, User } from '../data/types';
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
import { apiRequest } from '../lib/apiClient';
import { assertAdminAccess } from './ownership';

export interface SaveNoticeInput {
  cycleId: string;
  title: string;
  summary?: string;
  publishedDate: string;
  category?: string;
  pdfLabel: string;
  attachmentFileName?: string;
  attachmentSizeBytes?: number;
  isActive: boolean;
}

function commitNoticeAtomically(
  writes: Array<{ key: string; value: unknown[] }>
): void {
  const snapshots = writes.map(({ key }) => ({
    key,
    prevRaw: getStorageItem(key),
  }));
  try {
    writes.forEach(({ key, value }) => setCollection(key, value));
  } catch (err) {
    snapshots.forEach(({ key, prevRaw }) => {
      if (prevRaw !== null) setStorageItem(key, prevRaw);
      else removeStorageItem(key);
    });
    throw err;
  }
}

function validateNoticeInput(input: SaveNoticeInput): void {
  if (!input.title.trim() || input.title.trim().length < 5) {
    throw new Error('Notice title must be at least 5 characters.');
  }
  if (!input.publishedDate.trim()) {
    throw new Error('Notice published date is required.');
  }
  if (!input.pdfLabel.trim()) {
    throw new Error('Notice badge label (e.g. PDF) is required.');
  }
  if (!input.cycleId.trim()) {
    throw new Error('Admission cycle is required.');
  }
}

export const noticeService = {
  async getPublicNotices(cycleId?: string): Promise<Notice[]> {
    if (isApiMode()) {
      const path = cycleId
        ? `/api/notices?cycleId=${encodeURIComponent(cycleId)}`
        : '/api/notices';
      const res = await apiRequest<{ notices: Notice[] }>(path, {
        skipUnauthorizedHandler: true,
      });
      return res.notices;
    }

    initializeSeedData();
    await simulatedDelay();
    const notices = getCollection<Notice>(AAMS_STORAGE_KEYS.NOTICES);
    const activeOnly = notices.filter((n) => n.isActive !== false);
    const filtered = cycleId
      ? activeOnly.filter((n) => n.cycleId === cycleId)
      : activeOnly;
    return [...filtered].sort((a, b) => b.publishedDate.localeCompare(a.publishedDate));
  },

  // Admin notice routes stay on localStorage until Step B9.
  async listAdminNotices(): Promise<Notice[]> {
    initializeSeedData();
    await simulatedDelay(70);
    assertAdminAccess();
    const notices = getCollection<Notice>(AAMS_STORAGE_KEYS.NOTICES);
    return [...notices].sort((a, b) => b.publishedDate.localeCompare(a.publishedDate));
  },

  async createNotice(input: SaveNoticeInput, adminUserId: string): Promise<Notice> {
    initializeSeedData();
    await simulatedDelay(90);
    assertAdminAccess();

    const users = getCollection<User>(AAMS_STORAGE_KEYS.USERS);
    const adminUser = users.find((u) => u.id === adminUserId && u.role === 'ADMIN');
    if (!adminUser) {
      throw new Error('Valid Admin user account is required.');
    }

    validateNoticeInput(input);

    const notices = getCollection<Notice>(AAMS_STORAGE_KEYS.NOTICES);
    const auditLogs = getCollection<AuditLog>(AAMS_STORAGE_KEYS.AUDIT_LOGS);
    const now = new Date().toISOString();

    const created: Notice = {
      id: `not_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      cycleId: input.cycleId.trim(),
      title: input.title.trim(),
      summary: input.summary?.trim() || undefined,
      category: input.category?.trim() || 'General',
      publishedDate: input.publishedDate.trim(),
      pdfLabel: input.pdfLabel.trim().toUpperCase(),
      attachmentFileName: input.attachmentFileName?.trim() || undefined,
      attachmentSizeBytes: input.attachmentSizeBytes,
      isActive: input.isActive,
    };

    const auditEntry: AuditLog = {
      id: `audit_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      actorUserId: adminUser.id,
      entityType: 'NOTICE',
      entityId: created.id,
      action: 'CREATE_NOTICE',
      reason: `Created notice "${created.title}".`,
      beforeSnapshot: JSON.stringify(null),
      afterSnapshot: JSON.stringify(created),
      createdAt: now,
    };

    commitNoticeAtomically([
      { key: AAMS_STORAGE_KEYS.NOTICES, value: [created, ...notices] },
      { key: AAMS_STORAGE_KEYS.AUDIT_LOGS, value: [auditEntry, ...auditLogs] },
    ]);

    return created;
  },

  async updateNotice(
    noticeId: string,
    input: SaveNoticeInput,
    adminUserId: string
  ): Promise<Notice> {
    initializeSeedData();
    await simulatedDelay(90);
    assertAdminAccess();

    const users = getCollection<User>(AAMS_STORAGE_KEYS.USERS);
    const adminUser = users.find((u) => u.id === adminUserId && u.role === 'ADMIN');
    if (!adminUser) {
      throw new Error('Valid Admin user account is required.');
    }

    validateNoticeInput(input);

    const notices = getCollection<Notice>(AAMS_STORAGE_KEYS.NOTICES);
    const existing = notices.find((n) => n.id === noticeId);
    if (!existing) {
      throw new Error('Notice not found.');
    }

    const updated: Notice = {
      ...existing,
      cycleId: input.cycleId.trim(),
      title: input.title.trim(),
      summary: input.summary?.trim() || undefined,
      category: input.category?.trim() || 'General',
      publishedDate: input.publishedDate.trim(),
      pdfLabel: input.pdfLabel.trim().toUpperCase(),
      attachmentFileName: input.attachmentFileName?.trim() || undefined,
      attachmentSizeBytes: input.attachmentSizeBytes,
      isActive: input.isActive,
    };

    const auditLogs = getCollection<AuditLog>(AAMS_STORAGE_KEYS.AUDIT_LOGS);
    const auditEntry: AuditLog = {
      id: `audit_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      actorUserId: adminUser.id,
      entityType: 'NOTICE',
      entityId: noticeId,
      action: 'UPDATE_NOTICE',
      reason: `Updated notice "${updated.title}".`,
      beforeSnapshot: JSON.stringify(existing),
      afterSnapshot: JSON.stringify(updated),
      createdAt: new Date().toISOString(),
    };

    commitNoticeAtomically([
      {
        key: AAMS_STORAGE_KEYS.NOTICES,
        value: notices.map((n) => (n.id === noticeId ? updated : n)),
      },
      { key: AAMS_STORAGE_KEYS.AUDIT_LOGS, value: [auditEntry, ...auditLogs] },
    ]);

    return updated;
  },

  async setNoticeActive(
    noticeId: string,
    isActive: boolean,
    adminUserId: string
  ): Promise<Notice> {
    initializeSeedData();
    await simulatedDelay(70);
    assertAdminAccess();

    const users = getCollection<User>(AAMS_STORAGE_KEYS.USERS);
    const adminUser = users.find((u) => u.id === adminUserId && u.role === 'ADMIN');
    if (!adminUser) {
      throw new Error('Valid Admin user account is required.');
    }

    const notices = getCollection<Notice>(AAMS_STORAGE_KEYS.NOTICES);
    const existing = notices.find((n) => n.id === noticeId);
    if (!existing) {
      throw new Error('Notice not found.');
    }

    const updated: Notice = { ...existing, isActive };
    const auditLogs = getCollection<AuditLog>(AAMS_STORAGE_KEYS.AUDIT_LOGS);
    const auditEntry: AuditLog = {
      id: `audit_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      actorUserId: adminUser.id,
      entityType: 'NOTICE',
      entityId: noticeId,
      action: isActive ? 'ACTIVATE_NOTICE' : 'ARCHIVE_NOTICE',
      reason: `${isActive ? 'Activated' : 'Archived'} notice "${existing.title}".`,
      beforeSnapshot: JSON.stringify({ isActive: existing.isActive !== false }),
      afterSnapshot: JSON.stringify({ isActive }),
      createdAt: new Date().toISOString(),
    };

    commitNoticeAtomically([
      {
        key: AAMS_STORAGE_KEYS.NOTICES,
        value: notices.map((n) => (n.id === noticeId ? updated : n)),
      },
      { key: AAMS_STORAGE_KEYS.AUDIT_LOGS, value: [auditEntry, ...auditLogs] },
    ]);

    return updated;
  },

  async deleteNotice(noticeId: string, adminUserId: string): Promise<void> {
    initializeSeedData();
    await simulatedDelay(80);
    assertAdminAccess();

    const users = getCollection<User>(AAMS_STORAGE_KEYS.USERS);
    const adminUser = users.find((u) => u.id === adminUserId && u.role === 'ADMIN');
    if (!adminUser) {
      throw new Error('Valid Admin user account is required.');
    }

    const notices = getCollection<Notice>(AAMS_STORAGE_KEYS.NOTICES);
    const existing = notices.find((n) => n.id === noticeId);
    if (!existing) {
      throw new Error('Notice not found.');
    }

    const auditLogs = getCollection<AuditLog>(AAMS_STORAGE_KEYS.AUDIT_LOGS);
    const auditEntry: AuditLog = {
      id: `audit_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      actorUserId: adminUser.id,
      entityType: 'NOTICE',
      entityId: noticeId,
      action: 'DELETE_NOTICE',
      reason: `Deleted notice "${existing.title}".`,
      beforeSnapshot: JSON.stringify(existing),
      afterSnapshot: JSON.stringify(null),
      createdAt: new Date().toISOString(),
    };

    commitNoticeAtomically([
      {
        key: AAMS_STORAGE_KEYS.NOTICES,
        value: notices.filter((n) => n.id !== noticeId),
      },
      { key: AAMS_STORAGE_KEYS.AUDIT_LOGS, value: [auditEntry, ...auditLogs] },
    ]);
  },
};
