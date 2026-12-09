import { isApiMode } from '../config/dataSource';
import {
  AAMS_STORAGE_KEYS,
  clearMemoryCollections,
  getCollection,
  initializeSeedData,
  isInTestLocalMode,
  setCollection,
  simulatedDelay,
} from '../data/store';
import type { Applicant, PublicUser, User, UserRole } from '../data/types';
import { apiRequest, clearClientCsrfCache } from '../lib/apiClient';
import {
  clearFirebaseSessionState,
  ensureSignedInUserDocuments,
  hydrateUserStateFromFirestore,
} from './firestoreRepository';
import { sessionService } from './sessionService';
import {
  validateEmail,
  validateFullName,
  validatePassword,
  validatePhone,
} from './validators';

export interface RegisterPayload {
  fullName: string;
  email: string;
  phone: string;
  password: string;
}

const GENERIC_LOGIN_ERROR = 'Invalid email or password';
const DEACTIVATED_ACCOUNT_ERROR =
  'This account is deactivated. Contact the admission office.';

let cachedApiUser: User | null = null;

export function clearCachedApiUser(): void {
  cachedApiUser = null;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function generateSaltHex(byteLength = 16): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return bytesToHex(bytes);
}

async function hashPasswordWithSalt(password: string, salt?: string): Promise<string> {
  const actualSalt = salt ?? generateSaltHex(16);
  const encoded = new TextEncoder().encode(`${actualSalt}:${password}`);
  const digest = await crypto.subtle.digest('SHA-256', encoded);
  const hashHex = bytesToHex(new Uint8Array(digest));
  return `sha256:${actualSalt}:${hashHex}`;
}

async function verifyPasswordHash(password: string, storedHash: string): Promise<boolean> {
  const parts = storedHash.split(':');
  if (parts.length !== 3 || parts[0] !== 'sha256') {
    return false;
  }
  const [, salt] = parts;
  if (!salt) return false;
  const candidate = await hashPasswordWithSalt(password, salt);
  if (candidate.length !== storedHash.length) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < candidate.length; i += 1) {
    diff |= candidate.charCodeAt(i) ^ storedHash.charCodeAt(i);
  }
  return diff === 0;
}

function createId(prefix: string): string {
  const suffix = bytesToHex(crypto.getRandomValues(new Uint8Array(4)));
  return `${prefix}_${Date.now()}_${suffix}`;
}

export const authService = {
  async register({ fullName, email, phone, password }: RegisterPayload): Promise<User> {
    if (isApiMode()) {
      const data = await apiRequest<{ user: PublicUser; applicant: Applicant }>(
        '/api/auth/register',
        {
          method: 'POST',
          skipUnauthorizedHandler: true,
          body: JSON.stringify({ fullName, email, phone, password }),
        }
      );
      cachedApiUser = data.user as User;
      return cachedApiUser;
    }

    if (!isInTestLocalMode()) {
      throw new Error('Please use the email and password form to register or sign in.');
    }

    initializeSeedData();
    await simulatedDelay(180);

    const nameError = validateFullName(fullName);
    if (nameError) throw new Error(nameError);

    const emailError = validateEmail(email);
    if (emailError) throw new Error(emailError);

    const phoneError = validatePhone(phone);
    if (phoneError) throw new Error(phoneError);

    const passwordError = validatePassword(password);
    if (passwordError) throw new Error(passwordError);

    const normalizedEmail = email.trim().toLowerCase();
    const users = getCollection<User>(AAMS_STORAGE_KEYS.USERS);
    const duplicate = users.some(
      (u) => u.email.trim().toLowerCase() === normalizedEmail
    );
    if (duplicate) {
      throw new Error('An account with this email address already exists.');
    }

    const passwordHash = await hashPasswordWithSalt(password);
    const now = new Date().toISOString();

    const newUser: User = {
      id: createId('usr'),
      email: normalizedEmail,
      passwordHash,
      role: 'APPLICANT',
      fullName: fullName.trim(),
      phone: phone.trim(),
      isActive: true,
      createdAt: now,
    };

    const newApplicant: Applicant = {
      id: createId('app_prof'),
      userId: newUser.id,
      dateOfBirth: '',
      gender: '',
      guardianName: '',
      address: '',
      quota: 'General',
    };

    const applicants = getCollection<Applicant>(AAMS_STORAGE_KEYS.APPLICANTS);
    setCollection(AAMS_STORAGE_KEYS.USERS, [...users, newUser]);
    setCollection(AAMS_STORAGE_KEYS.APPLICANTS, [...applicants, newApplicant]);

    await sessionService.setSession(newUser.id, newUser.role);
    return newUser;
  },

  async login(email: string, password: string, expectedRole: UserRole): Promise<User> {
    if (isApiMode()) {
      const data = await apiRequest<{ user: PublicUser; applicant?: Applicant }>(
        '/api/auth/login',
        {
          method: 'POST',
          skipUnauthorizedHandler: true,
          body: JSON.stringify({ email, password, expectedRole }),
        }
      );
      cachedApiUser = data.user as User;
      return cachedApiUser;
    }

    if (!isInTestLocalMode()) {
      throw new Error('Please use the email and password form to sign in.');
    }

    initializeSeedData();
    await simulatedDelay(180);

    const normalizedEmail = email.trim().toLowerCase();
    if (!normalizedEmail || !password) {
      throw new Error(GENERIC_LOGIN_ERROR);
    }

    const users = getCollection<User>(AAMS_STORAGE_KEYS.USERS);
    const user = users.find((u) => u.email.trim().toLowerCase() === normalizedEmail);
    if (!user) {
      throw new Error(GENERIC_LOGIN_ERROR);
    }

    const passwordMatches = await verifyPasswordHash(password, user.passwordHash);
    if (!passwordMatches) {
      throw new Error(GENERIC_LOGIN_ERROR);
    }

    if (user.role !== expectedRole) {
      throw new Error(GENERIC_LOGIN_ERROR);
    }

    if (!user.isActive) {
      throw new Error(DEACTIVATED_ACCOUNT_ERROR);
    }

    await sessionService.setSession(user.id, user.role);
    return user;
  },

  async loginWithFirebaseUser(
    firebaseUser: import('firebase/auth').User,
    expectedRole: UserRole
  ): Promise<User> {
    if (isApiMode()) {
      const idToken = await firebaseUser.getIdToken();
      const data = await apiRequest<{ user: PublicUser; applicant?: Applicant }>(
        '/api/auth/firebase-session',
        {
          method: 'POST',
          skipUnauthorizedHandler: true,
          body: JSON.stringify({ idToken, expectedRole }),
        }
      );
      cachedApiUser = data.user as User;
      return cachedApiUser;
    }

    const { user, firebaseRole } = await ensureSignedInUserDocuments(
      firebaseUser,
      expectedRole
    );
    await hydrateUserStateFromFirestore(firebaseUser, firebaseRole, true);
    return user;
  },

  async logout(): Promise<void> {
    try {
      const { signOut } = await import('firebase/auth');
      const { auth } = await import('../firebase');
      if (auth.currentUser) {
        await signOut(auth);
      }
    } catch {
      // Ignore Firebase sign-out cleanup failures in non-browser or test environments
    }

    if (isApiMode()) {
      cachedApiUser = null;
      try {
        await apiRequest<{ ok: boolean }>('/api/auth/logout', {
          method: 'POST',
          skipUnauthorizedHandler: true,
        });
      } finally {
        clearClientCsrfCache();
      }
      return;
    }

    if (!isInTestLocalMode()) {
      clearFirebaseSessionState();
      clearMemoryCollections();
      return;
    }

    await sessionService.clearSession();
  },

  async getCurrentUser(): Promise<User | null> {
    if (isApiMode()) {
      try {
        const data = await apiRequest<{ user: PublicUser }>('/api/auth/me', {
          method: 'GET',
          skipUnauthorizedHandler: true,
        });
        cachedApiUser = data.user as User;
        return cachedApiUser;
      } catch {
        cachedApiUser = null;
        return null;
      }
    }

    const user = await sessionService.getSessionUser();
    if (!user) return null;
    if (!user.isActive) {
      await sessionService.clearSession();
      return null;
    }
    return user;
  },
};
