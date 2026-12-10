/**
 * Auth error formatting and translation utility.
 * Maps Firebase Auth & Firestore error codes into clear messages that always
 * surface the exact Firebase error code on screen and log full errors to console.
 */

const EXPECTED_USER_AUTH_CODES = new Set([
  'auth/invalid-credential',
  'auth/wrong-password',
  'auth/user-not-found',
  'auth/email-already-in-use',
  'auth/weak-password',
  'auth/invalid-email',
  'auth/missing-password',
  'auth/missing-email',
]);

export function extractFirebaseErrorCode(error: unknown): string {
  if (!error) return '';
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const code = String((error as { code: unknown }).code || '').trim();
    if (code) return code;
  }

  const rawMessage = error instanceof Error ? error.message : String(error);

  try {
    const parsed = JSON.parse(rawMessage) as { error?: string };
    if (parsed && typeof parsed.error === 'string') {
      const lower = parsed.error.toLowerCase();
      if (lower.includes('permission-denied') || lower.includes('missing or insufficient permissions')) {
        return 'permission-denied';
      }
      const embedded = parsed.error.match(/\(([a-z0-9_-]+\/[a-z0-9_-]+)\)/i);
      if (embedded?.[1]) return embedded[1];
    }
  } catch {
    // Not JSON
  }

  const codeMatch = rawMessage.match(/\b((?:auth|firestore)\/[a-z0-9-]+|permission-denied)\b/i);
  if (codeMatch?.[1]) {
    return codeMatch[1].toLowerCase();
  }
  if (rawMessage.toLowerCase().includes('missing or insufficient permissions')) {
    return 'permission-denied';
  }
  return '';
}

export function getAuthErrorMessage(
  error: unknown,
  defaultMessage = 'An unexpected authentication error occurred.'
): string {
  if (!error) return defaultMessage;

  const rawCode = extractFirebaseErrorCode(error);
  const rawMessage = error instanceof Error ? error.message : String(error);

  if (EXPECTED_USER_AUTH_CODES.has(rawCode)) {
    console.warn('[Auth Validation]', rawCode, error);
  } else {
    console.error('[Auth Error]', error);
  }

  switch (rawCode) {
    case 'auth/invalid-credential':
      return '[auth/invalid-credential] Incorrect email address or password. Please verify your credentials and try again.';
    case 'auth/wrong-password':
      return '[auth/wrong-password] Incorrect password. Please try again.';
    case 'auth/user-not-found':
      return '[auth/user-not-found] No account was found with this email address. Please register first.';
    case 'auth/email-already-in-use':
      return '[auth/email-already-in-use] This email address is already registered. Please sign in or reset your password.';
    case 'auth/weak-password':
      return '[auth/weak-password] The password is too weak. Please use at least 6 characters.';
    case 'auth/invalid-email':
      return '[auth/invalid-email] Please enter a valid email address.';
    case 'auth/missing-password':
      return '[auth/missing-password] Please enter your password.';
    case 'auth/missing-email':
      return '[auth/missing-email] Please enter your email address.';
    case 'auth/unauthorized-domain':
      return '[auth/unauthorized-domain] This domain is not authorized in Firebase Authentication. Add it in Firebase Console -> Authentication -> Settings -> Authorized domains.';
    case 'auth/operation-not-allowed':
      return '[auth/operation-not-allowed] Email/Password sign-in is disabled. Enable it in Firebase Console -> Authentication -> Sign-in method.';
    case 'auth/too-many-requests':
      return '[auth/too-many-requests] Too many attempts. Access is temporarily restricted; please wait a few minutes or reset your password.';
    case 'auth/user-disabled':
      return '[auth/user-disabled] This account has been disabled. Please contact the admission office.';
    case 'auth/network-request-failed':
      return '[auth/network-request-failed] Network connection issue reaching Firebase. Please check your internet connection and try again.';
    case 'permission-denied':
    case 'firestore/permission-denied':
      return '[permission-denied] Firestore security rules rejected this operation. Publish the updated firestore.rules in the Firebase Console.';
    default:
      if (rawCode) {
        return `[${rawCode}] ${rawMessage || defaultMessage}`;
      }
      return rawMessage || defaultMessage;
  }
}
