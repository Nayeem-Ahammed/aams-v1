import React, { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  Alert,
  AuthWelcomePanel,
  Button,
  PasswordInput,
  TextInput,
} from '../../components';
import { isApiMode } from '../../config/dataSource';
import { useFirebaseAuth } from '../../contexts/FirebaseContext';
import { firebaseConfig, firebaseInitError, firebaseInitialized } from '../../firebase';
import { getAuthErrorMessage } from '../../lib/authErrors';
import { authService } from '../../services/authService';
import { validateEmail } from '../../services/validators';

interface LoginErrors {
  email?: string;
  password?: string;
}

const ADMIN_EMAIL = 'nayeem.ahammed01@gmail.com';

export function LoginPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const { loginWithEmailPassword, sendPasswordReset, hydrationError } = useFirebaseAuth();

  const initialEmail =
    typeof (location.state as { prefillEmail?: unknown } | null)?.prefillEmail === 'string'
      ? ((location.state as { prefillEmail: string }).prefillEmail ?? '')
      : '';

  const [email, setEmail] = useState(initialEmail);
  const [password, setPassword] = useState('');

  const [fieldErrors, setFieldErrors] = useState<LoginErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Forgot Password modal state
  const [showForgotModal, setShowForgotModal] = useState(false);
  const [forgotEmail, setForgotEmail] = useState('');
  const [forgotSubmitting, setForgotSubmitting] = useState(false);
  const [forgotSuccess, setForgotSuccess] = useState<string | null>(null);
  const [forgotError, setForgotError] = useState<string | null>(null);

  const apiMode = isApiMode();
  const currentHostname =
    typeof window !== 'undefined' ? window.location.hostname : 'unknown';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setSuccessMessage(null);

    const errors: LoginErrors = {};
    const emailErr = validateEmail(email);
    if (emailErr) errors.email = emailErr;
    if (!password) errors.password = 'Password is required.';

    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) {
      return;
    }

    setSubmitting(true);
    try {
      const trimmedEmail = email.trim().toLowerCase();
      const isAdminEmail = trimmedEmail === ADMIN_EMAIL;

      if (apiMode) {
        const expectedRole = isAdminEmail ? 'ADMIN' : 'APPLICANT';
        const user = await authService.login(trimmedEmail, password, expectedRole);
        if (user.role === 'ADMIN' || isAdminEmail) {
          setSuccessMessage('Administrator verified. Opening admin dashboard...');
          navigate('/admin/dashboard', { replace: true });
        } else {
          setSuccessMessage('Login successful. Redirecting to dashboard...');
          navigate('/applicant/dashboard', { replace: true });
        }
      } else {
        const { user, isAdmin } = await loginWithEmailPassword(trimmedEmail, password);
        if (isAdmin || user.role === 'ADMIN' || isAdminEmail) {
          setSuccessMessage('Administrator verified. Opening admin dashboard...');
          navigate('/admin/dashboard', { replace: true });
        } else {
          setSuccessMessage('Login successful. Redirecting to dashboard...');
          navigate('/applicant/dashboard', { replace: true });
        }
      }
    } catch (err) {
      setFormError(
        getAuthErrorMessage(err, 'Unable to sign in. Please check your email and password.')
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleSendResetEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    setForgotError(null);
    setForgotSuccess(null);

    const err = validateEmail(forgotEmail);
    if (err) {
      setForgotError(err);
      return;
    }

    setForgotSubmitting(true);
    try {
      await sendPasswordReset(forgotEmail.trim());
      setForgotSuccess(
        'A password reset link has been sent to your email. Please check your inbox and spam folder.'
      );
    } catch (err) {
      setForgotError(
        getAuthErrorMessage(
          err,
          'Unable to send password reset email. Please ensure the email address is correct.'
        )
      );
    } finally {
      setForgotSubmitting(false);
    }
  };

  const openForgotModal = () => {
    setForgotEmail(email.trim());
    setForgotError(null);
    setForgotSuccess(null);
    setShowForgotModal(true);
  };

  const activeError = formError ?? hydrationError;

  return (
    <div className="mx-auto w-full px-4 py-6 md:max-w-[560px] md:px-6 md:py-10 lg:max-w-5xl lg:py-12">
      <div className="lg:grid lg:grid-cols-12 lg:items-start lg:gap-8">
        <AuthWelcomePanel />

        <div className="lg:col-span-7">
          <section className="rounded-[4px] border border-cou-border bg-cou-surface">
            <div className="cou-section-banner">
              <h1 className="text-base font-semibold text-white">Sign In to Admission Portal</h1>
            </div>

            <div className="p-4 md:p-6">
              {activeError && (
                <Alert variant="error" message={activeError} className="mb-4" />
              )}

              {successMessage && (
                <Alert variant="success" message={successMessage} className="mb-4" />
              )}

              <form onSubmit={(e) => void handleSubmit(e)} noValidate className="space-y-4">
                <TextInput
                  id="login-email"
                  label="Email Address"
                  type="email"
                  autoComplete="email"
                  required
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    if (fieldErrors.email) {
                      setFieldErrors((prev) => ({ ...prev, email: undefined }));
                    }
                  }}
                  error={fieldErrors.email}
                  placeholder="applicant@example.com"
                />

                <div>
                  <PasswordInput
                    id="login-password"
                    label="Password"
                    autoComplete="current-password"
                    required
                    value={password}
                    onChange={(e) => {
                      setPassword(e.target.value);
                      if (fieldErrors.password) {
                        setFieldErrors((prev) => ({ ...prev, password: undefined }));
                      }
                    }}
                    error={fieldErrors.password}
                    placeholder="Enter your password"
                  />
                  <div className="mt-1.5 flex justify-end">
                    <button
                      type="button"
                      onClick={openForgotModal}
                      className="text-xs font-medium text-cou-blue hover:underline"
                    >
                      Forgot password?
                    </button>
                  </div>
                </div>

                <Button
                  type="submit"
                  variant="primary"
                  loading={submitting}
                  className="w-full"
                >
                  {submitting ? 'Signing In...' : 'Sign In'}
                </Button>
              </form>

              <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-cou-border pt-4 text-sm">
                <div className="text-cou-text-muted">
                  <span>New applicant? </span>
                  <Link to="/register" className="font-semibold text-cou-blue hover:underline">
                    Register here
                  </Link>
                </div>

                <div className="text-xs text-cou-text-muted">
                  <span>Sign in with your applicant or administrator email.</span>
                </div>
              </div>

              {/* Temporary Diagnostic Panel */}
              <div className="mt-4 rounded-[3px] border border-cou-border/70 bg-cou-bg-page px-3 py-2 text-[11px] text-cou-text-muted">
                <div>Domain: {currentHostname}</div>
                <div>Firebase Project ID: {firebaseConfig?.projectId || 'missing'}</div>
                <div>
                  Firebase Initialized: {firebaseInitialized ? 'Yes' : 'No'}
                  {firebaseInitError ? ` (${firebaseInitError})` : ''}
                </div>
              </div>
            </div>
          </section>

          {/* Forgot Password Modal */}
          {showForgotModal && (
            <div
              className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
              role="dialog"
              aria-modal="true"
              aria-labelledby="forgot-modal-title"
            >
              <div className="w-full max-w-md rounded-[4px] border border-cou-border bg-cou-surface shadow-xl">
                <div className="cou-section-banner flex items-center justify-between">
                  <h2 id="forgot-modal-title" className="text-sm font-semibold text-white">
                    Reset Password
                  </h2>
                  <button
                    type="button"
                    onClick={() => setShowForgotModal(false)}
                    className="text-white/80 hover:text-white"
                    aria-label="Close"
                  >
                    ✕
                  </button>
                </div>

                <div className="p-5">
                  <p className="mb-4 text-xs leading-relaxed text-cou-text-muted">
                    Enter your registered email address below. We will send an email with instructions
                    and a secure link to reset your password.
                  </p>

                  {forgotError && (
                    <Alert variant="error" message={forgotError} className="mb-4" />
                  )}

                  {forgotSuccess && (
                    <Alert variant="success" message={forgotSuccess} className="mb-4" />
                  )}

                  {!forgotSuccess ? (
                    <form onSubmit={(e) => void handleSendResetEmail(e)} noValidate className="space-y-4">
                      <TextInput
                        id="forgot-email"
                        label="Registered Email"
                        type="email"
                        required
                        value={forgotEmail}
                        onChange={(e) => setForgotEmail(e.target.value)}
                        placeholder="your-email@example.com"
                      />

                      <div className="flex items-center justify-end gap-3 pt-2">
                        <Button
                          type="button"
                          variant="secondary"
                          onClick={() => setShowForgotModal(false)}
                        >
                          Cancel
                        </Button>
                        <Button
                          type="submit"
                          variant="primary"
                          loading={forgotSubmitting}
                        >
                          {forgotSubmitting ? 'Sending Link...' : 'Send Reset Link'}
                        </Button>
                      </div>
                    </form>
                  ) : (
                    <div className="mt-4 flex justify-end">
                      <Button
                        type="button"
                        variant="primary"
                        onClick={() => setShowForgotModal(false)}
                      >
                        Back to Login
                      </Button>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
