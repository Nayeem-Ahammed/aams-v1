import { getApp, getApps, initializeApp } from 'firebase/app';
import { getAuth } from 'firebase/auth';
import { doc, getDocFromServer, getFirestore } from 'firebase/firestore';
import baseConfig from '../firebase-applet-config.json';

const clientEnv = (import.meta as { env?: Record<string, string> }).env || {};

export const firebaseConfig = {
  apiKey:
    clientEnv.VITE_FIREBASE_API_KEY ||
    baseConfig.apiKey ||
    'AIzaSyDemoPlaceholderForAppConfiguration',
  authDomain: clientEnv.VITE_FIREBASE_AUTH_DOMAIN || baseConfig.authDomain || '',
  projectId:
    clientEnv.VITE_FIREBASE_PROJECT_ID ||
    baseConfig.projectId ||
    'demo-aams-project',
  storageBucket: clientEnv.VITE_FIREBASE_STORAGE_BUCKET || baseConfig.storageBucket || '',
  messagingSenderId: clientEnv.VITE_FIREBASE_MESSAGING_SENDER_ID || baseConfig.messagingSenderId || '',
  appId: clientEnv.VITE_FIREBASE_APP_ID || baseConfig.appId || '',
  measurementId: clientEnv.VITE_FIREBASE_MEASUREMENT_ID || baseConfig.measurementId || '',
};

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);

// Connected to the default Firestore database
export const db = getFirestore(app);
export const auth = getAuth(app);

export function isFirebaseConfigured(): boolean {
  return (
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
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

if (typeof window !== 'undefined' && import.meta.env?.MODE !== 'test') {
  void testConnection();
}

