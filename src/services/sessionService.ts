import { isApiMode } from '../config/dataSource';
import {
  AAMS_STORAGE_KEYS,
  getCollection,
  getStorageItem,
  initializeSeedData,
  isInTestLocalMode,
  removeStorageItem,
  setStorageItem,
  simulatedDelay,
} from '../data/store';
import type { PublicUser, User, UserRole } from '../data/types';
import { apiRequest } from '../lib/apiClient';
import {
  clearFirebaseSessionState,
  getActiveMemoryUser,
} from './firestoreRepository';

export interface SessionData {
  userId: string;
  role: UserRole;
}

export const sessionService = {
  async getSession(): Promise<SessionData | null> {
    if (isApiMode()) {
      const user = await this.getSessionUser();
      if (!user) return null;
      return { userId: user.id, role: user.role };
    }

    if (!isInTestLocalMode()) {
      const activeUser = getActiveMemoryUser();
      if (!activeUser) return null;
      return { userId: activeUser.id, role: activeUser.role };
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

    if (!isInTestLocalMode()) {
      const activeUser = getActiveMemoryUser();
      if (!activeUser) return null;
      const hydrated = getCollection<User>(AAMS_STORAGE_KEYS.USERS).find(
        (u) => u.id === activeUser.id
      );
      return hydrated ?? activeUser;
    }

    const session = await this.getSession();
    if (!session) return null;
    const users = getCollection<User>(AAMS_STORAGE_KEYS.USERS);
    return users.find((u) => u.id === session.userId) ?? null;
  },

  async setSession(userId: string, role: UserRole): Promise<void> {
    if (isApiMode()) {
      return;
    }
    if (!isInTestLocalMode()) {
      // Live runtime session is managed by Firebase Auth (onAuthStateChanged).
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

    if (!isInTestLocalMode()) {
      clearFirebaseSessionState();
      return;
    }

    await simulatedDelay(40);
    removeStorageItem(AAMS_STORAGE_KEYS.SESSION);
  },
};
