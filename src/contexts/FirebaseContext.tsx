import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import {
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User as FirebaseUser,
} from 'firebase/auth';
import type { User, UserRole } from '../data/types';
import { clearMemoryCollections } from '../data/store';
import { auth, googleProvider } from '../firebase';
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
  signInWithGoogle: (expectedRole: UserRole) => Promise<User>;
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
        if (nextUser && nextUser.emailVerified) {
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

  const signInWithGoogle = async (expectedRole: UserRole): Promise<User> => {
    setHydrationError(null);
    const credential = await signInWithPopup(auth, googleProvider);
    const fbUser = credential.user;
    setHydrating(true);
    try {
      const { user, firebaseRole: resolvedRole } = await ensureSignedInUserDocuments(
        fbUser,
        expectedRole
      );
      await hydrateUserStateFromFirestore(fbUser, resolvedRole, true);
      setFirebaseUser(fbUser);
      setCurrentUser(user);
      setFirebaseRole(resolvedRole);
      setIsFirebaseAdmin(resolvedRole === 'admin');
      setAuthReady(true);
      return user;
    } catch (error) {
      clearFirebaseSessionState();
      clearMemoryCollections();
      setCurrentUser(null);
      setFirebaseRole(null);
      setIsFirebaseAdmin(false);
      await signOut(auth).catch(() => undefined);
      throw new Error(formatFirestoreErrorMessage(error, 'Unable to sign in with Google.'));
    } finally {
      setHydrating(false);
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
        signInWithGoogle,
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
