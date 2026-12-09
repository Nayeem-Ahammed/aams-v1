import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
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

  const runHydrationForUser = useCallback(
    async (nextUser: FirebaseUser | null, forceRefresh = false) => {
      setHydrating(true);
      setHydrationError(null);

      try {
        if (nextUser && nextUser.email) {
          const { user, firebaseRole: resolvedRole } =
            await ensureSignedInUserDocuments(nextUser);
          await hydrateUserStateFromFirestore(nextUser, resolvedRole, forceRefresh);
          setCurrentUser(user);
          setFirebaseRole(resolvedRole);
          setIsFirebaseAdmin(resolvedRole === 'admin');
        } else {
          clearFirebaseSessionState();
          clearMemoryCollections();
          setCurrentUser(null);
          setFirebaseRole(null);
          setIsFirebaseAdmin(false);
          await hydratePublicCatalogFromFirestore(false, forceRefresh);
        }
      } catch (err) {
        setHydrationError(
          formatFirestoreErrorMessage(
            err,
            'Unable to load portal data from Firestore. Please retry.'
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

    const credential = await signInWithEmailAndPassword(auth, trimmedEmail, passwordInput);
    const fbUser = credential.user;
    setHydrating(true);
    try {
      const { user, firebaseRole: resolvedRole } = await ensureSignedInUserDocuments(
        fbUser
      );
      await hydrateUserStateFromFirestore(fbUser, resolvedRole, true);
      setFirebaseUser(fbUser);
      setCurrentUser(user);
      setFirebaseRole(resolvedRole);
      const isAdmin = resolvedRole === 'admin';
      setIsFirebaseAdmin(isAdmin);
      setAuthReady(true);
      return { user, isAdmin };
    } catch (error) {
      clearFirebaseSessionState();
      clearMemoryCollections();
      setCurrentUser(null);
      setFirebaseRole(null);
      setIsFirebaseAdmin(false);
      await signOut(auth).catch(() => undefined);
      throw error;
    } finally {
      setHydrating(false);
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

    const credential = await createUserWithEmailAndPassword(auth, trimmedEmail, data.password);
    const fbUser = credential.user;

    try {
      await updateProfile(fbUser, { displayName: trimmedName });
    } catch {
      // Non-fatal
    }

    setHydrating(true);
    try {
      const { user, firebaseRole: resolvedRole } = await ensureSignedInUserDocuments(
        fbUser,
        'APPLICANT',
        { fullName: trimmedName, phone: trimmedPhone }
      );
      await hydrateUserStateFromFirestore(fbUser, resolvedRole, true);
      setFirebaseUser(fbUser);
      setCurrentUser(user);
      setFirebaseRole(resolvedRole);
      setIsFirebaseAdmin(false);
      setAuthReady(true);
      return user;
    } catch (error) {
      clearFirebaseSessionState();
      clearMemoryCollections();
      setCurrentUser(null);
      setFirebaseRole(null);
      setIsFirebaseAdmin(false);
      await signOut(auth).catch(() => undefined);
      throw error;
    } finally {
      setHydrating(false);
    }
  };

  const sendPasswordReset = async (emailInput: string): Promise<void> => {
    const trimmedEmail = emailInput.trim();
    if (!trimmedEmail) {
      throw new Error('Please enter your email address to receive password reset instructions.');
    }
    await sendPasswordResetEmail(auth, trimmedEmail);
  };

  const signOutFirebase = async (): Promise<void> => {
    await signOut(auth);
    clearFirebaseSessionState();
    clearMemoryCollections();
    setFirebaseUser(null);
    setCurrentUser(null);
    setFirebaseRole(null);
    setIsFirebaseAdmin(false);
    await hydratePublicCatalogFromFirestore(false, true).catch(() => undefined);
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
