import { isApiMode } from '../config/dataSource';
import type { Applicant, Application, Notification, UserRole } from '../data/types';
import {
  AAMS_STORAGE_KEYS,
  getCollection,
  getStorageItem,
  isInTestLocalMode,
} from '../data/store';
import { getActiveMemoryUser } from './firestoreRepository';

interface StoredSession {
  userId: string;
  role: UserRole;
}

function getActiveSessionSync(): StoredSession | null {
  if (!isInTestLocalMode()) {
    const active = getActiveMemoryUser();
    if (!active) return null;
    return { userId: active.id, role: active.role };
  }

  try {
    const raw = getStorageItem(AAMS_STORAGE_KEYS.SESSION);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredSession>;
    if (!parsed.userId || (parsed.role !== 'APPLICANT' && parsed.role !== 'ADMIN')) {
      return null;
    }
    return { userId: parsed.userId, role: parsed.role };
  } catch {
    return null;
  }
}

export function assertUserOwnership(targetUserId: string): void {
  if (isApiMode()) return;
  const session = getActiveSessionSync();
  if (session?.role === 'APPLICANT' && session.userId !== targetUserId) {
    throw new Error('Access denied: you cannot access another user account or notifications.');
  }
}

export function assertApplicantOwnership(targetApplicantId: string): void {
  if (isApiMode()) return;
  const session = getActiveSessionSync();
  if (session?.role !== 'APPLICANT') return;

  const applicants = getCollection<Applicant>(AAMS_STORAGE_KEYS.APPLICANTS);
  const applicant = applicants.find((a) => a.id === targetApplicantId);
  if (!applicant || applicant.userId !== session.userId) {
    throw new Error('Access denied: you cannot access another applicant profile or record.');
  }
}

export function assertApplicationOwnership(applicationId: string): void {
  if (isApiMode()) return;
  const session = getActiveSessionSync();
  if (session?.role !== 'APPLICANT') return;

  const applications = getCollection<Application>(AAMS_STORAGE_KEYS.APPLICATIONS);
  const app = applications.find((a) => a.id === applicationId);
  if (!app) return;

  assertApplicantOwnership(app.applicantId);
}

export function assertNotificationOwnership(notificationId: string): void {
  if (isApiMode()) return;
  const session = getActiveSessionSync();
  if (session?.role !== 'APPLICANT') return;

  const items = getCollection<Notification>(AAMS_STORAGE_KEYS.NOTIFICATIONS);
  const notif = items.find((n) => n.id === notificationId);
  if (notif && notif.userId !== session.userId) {
    throw new Error('Access denied: you cannot modify another user notification.');
  }
}

export function assertAdminOrNoApplicantRestriction(): void {
  if (isApiMode()) return;
  const session = getActiveSessionSync();
  if (session?.role === 'APPLICANT') {
    throw new Error(
      'Access denied: applicants cannot list other applicants or cycle applications.'
    );
  }
}

export function assertAdminAccess(): void {
  if (isApiMode()) return;
  const session = getActiveSessionSync();
  if (!session || session.role !== 'ADMIN') {
    throw new Error('Access denied: Admin privileges are required for this action.');
  }
}
