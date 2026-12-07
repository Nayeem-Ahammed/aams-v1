import { isApiMode } from '../config/dataSource';
import {
  AAMS_STORAGE_KEYS,
  getCollection,
  initializeSeedData,
  setCollection,
  simulatedDelay,
} from '../data/store';
import type { Notification } from '../data/types';
import { apiRequest } from '../lib/apiClient';
import { assertNotificationOwnership, assertUserOwnership } from './ownership';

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

  async markAsRead(notificationId: string): Promise<void> {
    if (isApiMode()) {
      await apiRequest(`/api/notifications/${encodeURIComponent(notificationId)}/read`, {
        method: 'PATCH',
      });
      return;
    }

    assertNotificationOwnership(notificationId);
    const items = getCollection<Notification>(AAMS_STORAGE_KEYS.NOTIFICATIONS);
    const updated = items.map((n) => (n.id === notificationId ? { ...n, isRead: true } : n));
    setCollection(AAMS_STORAGE_KEYS.NOTIFICATIONS, updated);
  },
};
