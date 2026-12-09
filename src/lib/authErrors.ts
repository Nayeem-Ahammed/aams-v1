/**
 * Auth error formatting and translation utility.
 * Maps Firebase Auth error codes into clear, user-friendly messages.
 */

export function getAuthErrorMessage(error: unknown, defaultMessage = 'An unexpected authentication error occurred.'): string {
  if (!error) return defaultMessage;

  const rawCode =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code: unknown }).code)
      : '';

  const rawMessage = error instanceof Error ? error.message : String(error);

  switch (rawCode) {
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
      return 'Incorrect email address or password. Please try again.';
    case 'auth/user-not-found':
      return 'No account was found with this email address. Please register first.';
    case 'auth/email-already-in-use':
      return 'This email address is already registered. Please log in or reset your password.';
    case 'auth/weak-password':
      return 'The password is too weak. Please use at least 6 characters.';
    case 'auth/invalid-email':
      return 'Please enter a valid email address.';
    case 'auth/missing-password':
      return 'Please enter your password.';
    case 'auth/missing-email':
      return 'Please enter your email address.';
    case 'auth/too-many-requests':
      return 'Too many unsuccessful attempts. Access has been temporarily restricted. Please wait a few minutes or reset your password.';
    case 'auth/user-disabled':
      return 'This account has been disabled. Please contact the admission office.';
    case 'auth/network-request-failed':
      return 'Network connection issue. Please check your internet connection and try again.';
    case 'auth/operation-not-allowed':
      return 'Email and password authentication is not enabled. Please contact support.';
    default:
      if (rawMessage.includes('auth/invalid-credential') || rawMessage.includes('wrong-password')) {
        return 'Incorrect email address or password. Please try again.';
      }
      if (rawMessage.includes('auth/email-already-in-use')) {
        return 'This email address is already registered. Please log in or reset your password.';
      }
      if (rawMessage.includes('auth/weak-password')) {
        return 'The password is too weak. Please use at least 6 characters.';
      }
      if (rawMessage.includes('auth/user-not-found')) {
        return 'No account was found with this email address. Please register first.';
      }
      return rawMessage || defaultMessage;
  }
}
