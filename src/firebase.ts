import { getApp, getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import { getAuth, type Auth } from 'firebase/auth';
import { doc, getDocFromServer, getFirestore, type Firestore } from 'firebase/firestore';
import firebaseConfigJson from '../firebase-applet-config.json';

export const firebaseConfig = firebaseConfigJson;

let appInstance: FirebaseApp;
let dbInstance: Firestore;
let authInstance: Auth;
let initialized = false;
let initErrorMessage: string | null = null;

try {
  appInstance = getApps().length ? getApp() : initializeApp(firebaseConfig);
  dbInstance = getFirestore(appInstance);
  authInstance = getAuth(appInstance);
  initialized = Boolean(appInstance && dbInstance && authInstance && firebaseConfig.projectId);
} catch (err) {
  initErrorMessage = err instanceof Error ? err.message : String(err);
  console.error('[Firebase Init Error]', err);
  throw err;
}

export const app = appInstance;
export const db = dbInstance;
export const auth = authInstance;
export const firebaseInitialized = initialized;
export const firebaseInitError = initErrorMessage;

export function isFirebaseConfigured(): boolean {
  return (
    firebaseInitialized &&
    Boolean(firebaseConfig.projectId) &&
    firebaseConfig.projectId !== 'demo-aams-project' &&
    Boolean(firebaseConfig.apiKey) &&
    !firebaseConfig.apiKey.includes('Placeholder')
  );
}

export async function testConnection(): Promise<void> {
  if (!isFirebaseConfigured()) {
    return;
  }
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    console.error('[Firestore Connection Check Error]', error);
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

if (typeof window !== 'undefined' && import.meta.env?.MODE !== 'test') {
  void testConnection();
}
