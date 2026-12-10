import { auth } from '../firebase';

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  code?: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const currentUser = auth.currentUser;
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code: unknown }).code || '')
      : undefined;
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    ...(code ? { code } : {}),
    authInfo: {
      userId: currentUser?.uid,
      email: currentUser?.email,
      emailVerified: currentUser?.emailVerified,
      isAnonymous: currentUser?.isAnonymous,
      tenantId: currentUser?.tenantId,
      providerInfo:
        currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error:', errInfo, error);
  throw new Error(JSON.stringify(errInfo));
}

export function formatFirestoreErrorMessage(
  error: unknown,
  fallback = 'Unable to complete Firestore operation. Please try again.'
): string {
  if (!(error instanceof Error)) {
    return typeof error === 'string' && error.trim() ? error : fallback;
  }

  const raw = error.message || '';
  if (raw.includes('Quota exceeded')) {
    return `${raw} Daily free-tier Firestore quota resets at midnight Pacific.`;
  }

  const directCode =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code: unknown }).code || '')
      : '';

  try {
    const parsed = JSON.parse(raw) as Partial<FirestoreErrorInfo>;
    if (parsed && typeof parsed.error === 'string') {
      const resolvedCode =
        parsed.code ||
        (parsed.error.toLowerCase().includes('permission') ? 'permission-denied' : '');
      if (resolvedCode === 'permission-denied' || parsed.error.toLowerCase().includes('permission')) {
        return `[permission-denied] Permission denied while trying to ${parsed.operationType ?? 'access'} ${parsed.path ?? 'Firestore'}. Ensure the latest firestore.rules are published.`;
      }
      if (parsed.error.includes('Quota exceeded')) {
        return 'Daily Firestore free-tier quota exceeded. Quota resets at midnight Pacific.';
      }
      const prefix = resolvedCode ? `[${resolvedCode}] ` : '';
      return `${prefix}Cloud sync failed (${parsed.path ?? 'Firestore'}): ${parsed.error}`;
    }
  } catch {
    // Not a JSON FirestoreErrorInfo payload
  }

  if (directCode) {
    return `[${directCode}] ${raw || fallback}`;
  }
  return raw || fallback;
}
