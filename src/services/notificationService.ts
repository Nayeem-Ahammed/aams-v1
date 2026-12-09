import { isApiMode } from '../config/dataSource';
import {
  AAMS_STORAGE_KEYS,
  commitCollection,
  getCollection,
  initializeSeedData,
  simulatedDelay,
} from '../data/store';
import type { Applicant, Notification } from '../data/types';
import { apiRequest } from '../lib/apiClient';
import {
  assertApplicantOwnership,
  assertNotificationOwnership,
  assertUserOwnership,
} from './ownership';

export const notificationService = {
  async getNotificationsByUser(userId: string): Promise<Notification[]> {
    if (isApiMode()) {
      const res = await apiRequest<{ notifications: Notification[] }>('/api/notifications');
      return res.notifications;
    }

    initializeSeedData();
    await simulatedDelay(60);
    assertUserOwnership(userId);
    return getCollection<Notification>(AAMS_STORAGE_KEYS.NOTIFICATIONS)
      .filter((n) => n.userId === userId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  },

  async getNotificationsByApplicant(applicantId: string): Promise<Notification[]> {
    if (isApiMode()) {
      const res = await apiRequest<{ notifications: Notification[] }>('/api/notifications');
      return res.notifications;
    }

    initializeSeedData();
    await simulatedDelay(60);
    assertApplicantOwnership(applicantId);
    const applicants = getCollection<Applicant>(AAMS_STORAGE_KEYS.APPLICANTS);
    const applicant = applicants.find((a) => a.id === applicantId);
    const targetUserId = applicant?.userId;

    return getCollection<Notification>(AAMS_STORAGE_KEYS.NOTIFICATIONS)
      .filter(
        (n) =>
          n.applicantId === applicantId || (targetUserId !== undefined && n.userId === targetUserId)
      )
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  },

  async markAsRead(notificationId: string): Promise<void> {
    if (isApiMode()) {
      await apiRequest(`/api/notifications/${encodeURIComponent(notificationId)}/read`, {
        method: 'PATCH',
      });
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new Event('aams-notifications-updated'));
      }
      return;
    }

    assertNotificationOwnership(notificationId);
    const items = getCollection<Notification>(AAMS_STORAGE_KEYS.NOTIFICATIONS);
    const updated = items.map((n) => (n.id === notificationId ? { ...n, isRead: true } : n));
    await commitCollection(AAMS_STORAGE_KEYS.NOTIFICATIONS, updated);
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event('aams-notifications-updated'));
    }
  },

  async markAllAsRead(userId: string): Promise<void> {
    if (isApiMode()) {
      const res = await apiRequest<{ notifications: Notification[] }>('/api/notifications');
      await Promise.all(
        res.notifications
          .filter((n) => !n.isRead)
          .map((n) =>
            apiRequest(`/api/notifications/${encodeURIComponent(n.id)}/read`, {
              method: 'PATCH',
            })
          )
      );
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new Event('aams-notifications-updated'));
      }
      return;
    }

    assertUserOwnership(userId);
    const items = getCollection<Notification>(AAMS_STORAGE_KEYS.NOTIFICATIONS);
    const updated = items.map((n) => (n.userId === userId ? { ...n, isRead: true } : n));
    await commitCollection(AAMS_STORAGE_KEYS.NOTIFICATIONS, updated);
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event('aams-notifications-updated'));
    }
  },
};
