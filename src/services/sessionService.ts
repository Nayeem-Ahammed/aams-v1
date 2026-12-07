import { isApiMode } from '../config/dataSource';
import {
  AAMS_STORAGE_KEYS,
  getCollection,
  getStorageItem,
  initializeSeedData,
  removeStorageItem,
  setStorageItem,
  simulatedDelay,
} from '../data/store';
import type { PublicUser, User, UserRole } from '../data/types';
import { apiRequest } from '../lib/apiClient';

export interface SessionData {
  userId: string;
  role: UserRole;
}

// DEV-ONLY: Local session helper for Phase 1 local mode; in api mode sessions use HttpOnly cookies via /api/auth/me.
export const sessionService = {
  async getSession(): Promise<SessionData | null> {
    if (isApiMode()) {
      const user = await this.getSessionUser();
      if (!user) return null;
      return { userId: user.id, role: user.role };
    }

    initializeSeedData();
    await simulatedDelay(50);
    try {
      const raw = getStorageItem(AAMS_STORAGE_KEYS.SESSION);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as Partial<SessionData>;
      if (!parsed.userId || (parsed.role !== 'APPLICANT' && parsed.role !== 'ADMIN')) {
        return null;
      }
      return { userId: parsed.userId, role: parsed.role };
    } catch {
      return null;
    }
  },

  async getSessionUser(): Promise<User | null> {
    if (isApiMode()) {
      try {
        const data = await apiRequest<{ user: PublicUser }>('/api/auth/me', {
          method: 'GET',
          skipUnauthorizedHandler: true,
        });
        return data.user as User;
      } catch {
        return null;
      }
    }

    const session = await this.getSession();
    if (!session) return null;
    const users = getCollection<User>(AAMS_STORAGE_KEYS.USERS);
    return users.find((u) => u.id === session.userId) ?? null;
  },

  async setSession(userId: string, role: UserRole): Promise<void> {
    if (isApiMode()) {
      // Server sets HttpOnly cookie on login/register
      return;
    }

    initializeSeedData();
    await simulatedDelay(50);
    const payload: SessionData = { userId, role };
    setStorageItem(AAMS_STORAGE_KEYS.SESSION, JSON.stringify(payload));
  },

  async clearSession(): Promise<void> {
    if (isApiMode()) {
      try {
        await apiRequest('/api/auth/logout', {
          method: 'POST',
          skipUnauthorizedHandler: true,
        });
      } catch {
        // Ignore network errors when clearing session
      }
      return;
    }

    await simulatedDelay(40);
    removeStorageItem(AAMS_STORAGE_KEYS.SESSION);
  },
};
