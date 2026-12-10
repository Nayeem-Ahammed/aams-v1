import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import {
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signOut,
  updateProfile,
  type User as FirebaseUser,
} from 'firebase/auth';
import type { User } from '../data/types';
import { clearMemoryCollections } from '../data/store';
import { auth } from '../firebase';
import { formatFirestoreErrorMessage } from '../lib/firestoreErrors';
import {
  clearFirebaseSessionState,
  ensureSignedInUserDocuments,
  hydratePublicCatalogFromFirestore,
  hydrateUserStateFromFirestore,
  type FirebasePortalRole,
} from '../services/firestoreRepository';

const ADMIN_EMAIL = 'nayeem.ahammed01@gmail.com';

interface FirebaseContextValue {
  firebaseUser: FirebaseUser | null;
  currentUser: User | null;
  firebaseRole: FirebasePortalRole | null;
  authReady: boolean;
  hydrating: boolean;
  hydrationError: string | null;
  isFirebaseAdmin: boolean;
  loginWithEmailPassword: (
    email: string,
    password: string
  ) => Promise<{ user: User; isAdmin: boolean }>;
  registerApplicantWithEmailPassword: (data: {
    fullName: string;
    email: string;
    phone: string;
    password: string;
  }) => Promise<User>;
  sendPasswordReset: (email: string) => Promise<void>;
  signOutFirebase: () => Promise<void>;
  refreshCloudState: () => Promise<void>;
}

const FirebaseContext = createContext<FirebaseContextValue | null>(null);

export function FirebaseProvider({ children }: { children: React.ReactNode }) {
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [firebaseRole, setFirebaseRole] = useState<FirebasePortalRole | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [hydrating, setHydrating] = useState(true);
  const [hydrationError, setHydrationError] = useState<string | null>(null);
  const [isFirebaseAdmin, setIsFirebaseAdmin] = useState(false);

  // Prevents onAuthStateChanged from racing with explicit login/registration flows.
  const manualAuthInFlightRef = useRef(false);

  const runHydrationForUser = useCallback(
    async (nextUser: FirebaseUser | null, forceRefresh = false) => {
      setHydrationError(null);

      if (!nextUser || !nextUser.email) {
        clearFirebaseSessionState();
        clearMemoryCollections();
        setCurrentUser(null);
        setFirebaseRole(null);
        setIsFirebaseAdmin(false);
        setHydrating(false);
        setAuthReady(true);
        void hydratePublicCatalogFromFirestore(false, forceRefresh).catch((err) => {
          console.error('[Public Catalog Hydration Error]', err);
        });
        return;
      }

      setHydrating(true);
      try {
        const { user, firebaseRole: resolvedRole } =
          await ensureSignedInUserDocuments(nextUser);
        setCurrentUser(user);
        setFirebaseRole(resolvedRole);
        setIsFirebaseAdmin(
          resolvedRole === 'admin' ||
            nextUser.email.trim().toLowerCase() === ADMIN_EMAIL
        );

        try {
          await hydrateUserStateFromFirestore(nextUser, resolvedRole, forceRefresh);
        } catch (hydrateErr) {
          console.error('[Firestore Hydration Error]', hydrateErr);
          setHydrationError(
            formatFirestoreErrorMessage(
              hydrateErr,
              'Unable to load portal data from Firestore. Please retry.'
            )
          );
        }
      } catch (err) {
        console.error('[Auth Session Hydration Error]', err);
        setHydrationError(
          formatFirestoreErrorMessage(
            err,
            'Unable to load user profile from Firestore. Please retry.'
          )
        );
      } finally {
        setHydrating(false);
        setAuthReady(true);
      }
    },
    []
  );

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (nextUser) => {
      setFirebaseUser(nextUser);
      if (manualAuthInFlightRef.current) {
        return;
      }
      void runHydrationForUser(nextUser, false);
    });
    return unsubscribe;
  }, [runHydrationForUser]);

  const loginWithEmailPassword = async (
    emailInput: string,
    passwordInput: string
  ): Promise<{ user: User; isAdmin: boolean }> => {
    setHydrationError(null);
    const trimmedEmail = emailInput.trim();
    if (!trimmedEmail) throw new Error('Please enter your email address.');
    if (!passwordInput) throw new Error('Please enter your password.');

    manualAuthInFlightRef.current = true;
    try {
      const credential = await signInWithEmailAndPassword(auth, trimmedEmail, passwordInput);
      const fbUser = credential.user;
      setHydrating(true);
      try {
        const { user, firebaseRole: resolvedRole } = await ensureSignedInUserDocuments(fbUser);
        const isAdmin =
          resolvedRole === 'admin' ||
          fbUser.email?.trim().toLowerCase() === ADMIN_EMAIL;

        setFirebaseUser(fbUser);
        setCurrentUser(user);
        setFirebaseRole(resolvedRole);
        setIsFirebaseAdmin(isAdmin);
        setAuthReady(true);

        try {
          await hydrateUserStateFromFirestore(fbUser, resolvedRole, true);
        } catch (hydrateErr) {
          console.error('[Login Data Hydration Error]', hydrateErr);
          setHydrationError(
            formatFirestoreErrorMessage(
              hydrateErr,
              'Signed in, but failed to load some portal data.'
            )
          );
        }

        return { user, isAdmin };
      } catch (profileErr) {
        console.error('[Login Profile Sync Error]', profileErr);
        clearFirebaseSessionState();
        clearMemoryCollections();
        setCurrentUser(null);
        setFirebaseRole(null);
        setIsFirebaseAdmin(false);
        await signOut(auth).catch(() => undefined);
        throw profileErr;
      } finally {
        setHydrating(false);
      }
    } catch (err) {
      console.error('[Login Error]', err);
      throw err;
    } finally {
      manualAuthInFlightRef.current = false;
    }
  };

  const registerApplicantWithEmailPassword = async (data: {
    fullName: string;
    email: string;
    phone: string;
    password: string;
  }): Promise<User> => {
    setHydrationError(null);
    const trimmedEmail = data.email.trim();
    const trimmedName = data.fullName.trim();
    const trimmedPhone = data.phone.trim();

    if (!trimmedName) throw new Error('Please enter your full name.');
    if (!trimmedEmail) throw new Error('Please enter your email address.');
    if (!trimmedPhone) throw new Error('Please enter your phone number.');
    if (!data.password || data.password.length < 6) {
      throw new Error('Password must be at least 6 characters.');
    }

    manualAuthInFlightRef.current = true;
    try {
      const credential = await createUserWithEmailAndPassword(auth, trimmedEmail, data.password);
      const fbUser = credential.user;

      try {
        await updateProfile(fbUser, { displayName: trimmedName });
      } catch (profileUpdateErr) {
        console.error('[Update DisplayName Warning]', profileUpdateErr);
      }

      setHydrating(true);
      try {
        const { user, firebaseRole: resolvedRole } = await ensureSignedInUserDocuments(
          fbUser,
          'APPLICANT',
          { fullName: trimmedName, phone: trimmedPhone }
        );

        setFirebaseUser(fbUser);
        setCurrentUser(user);
        setFirebaseRole(resolvedRole);
        setIsFirebaseAdmin(resolvedRole === 'admin');
        setAuthReady(true);

        try {
          await hydrateUserStateFromFirestore(fbUser, resolvedRole, true);
        } catch (hydrateErr) {
          console.error('[Register Data Hydration Warning]', hydrateErr);
        }

        return user;
      } catch (profileErr) {
        console.error('[Register Student Document Error]', profileErr);
        clearFirebaseSessionState();
        clearMemoryCollections();
        setCurrentUser(null);
        setFirebaseRole(null);
        setIsFirebaseAdmin(false);
        await signOut(auth).catch(() => undefined);
        throw profileErr;
      } finally {
        setHydrating(false);
      }
    } catch (err) {
      console.error('[Register Error]', err);
      throw err;
    } finally {
      manualAuthInFlightRef.current = false;
    }
  };

  const sendPasswordReset = async (emailInput: string): Promise<void> => {
    const trimmedEmail = emailInput.trim();
    if (!trimmedEmail) {
      throw new Error('Please enter your email address to receive password reset instructions.');
    }
    try {
      await sendPasswordResetEmail(auth, trimmedEmail);
    } catch (err) {
      console.error('[Password Reset Error]', err);
      throw err;
    }
  };

  const signOutFirebase = async (): Promise<void> => {
    await signOut(auth);
    clearFirebaseSessionState();
    clearMemoryCollections();
    setFirebaseUser(null);
    setCurrentUser(null);
    setFirebaseRole(null);
    setIsFirebaseAdmin(false);
    void hydratePublicCatalogFromFirestore(false, true).catch((err) => {
      console.error('[SignOut Catalog Hydration Error]', err);
    });
  };

  const refreshCloudState = useCallback(async () => {
    await runHydrationForUser(auth.currentUser, true);
  }, [runHydrationForUser]);

  return (
    <FirebaseContext.Provider
      value={{
        firebaseUser,
        currentUser,
        firebaseRole,
        authReady,
        hydrating,
        hydrationError,
        isFirebaseAdmin,
        loginWithEmailPassword,
        registerApplicantWithEmailPassword,
        sendPasswordReset,
        signOutFirebase,
        refreshCloudState,
      }}
    >
      {children}
    </FirebaseContext.Provider>
  );
}

export function useFirebaseAuth(): FirebaseContextValue {
  const ctx = useContext(FirebaseContext);
  if (!ctx) {
    throw new Error('useFirebaseAuth must be used inside a FirebaseProvider.');
  }
  return ctx;
}
