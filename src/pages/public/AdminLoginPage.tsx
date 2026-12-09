import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Alert,
  Button,
  PasswordInput,
  TextInput,
} from '../../components';
import { isApiMode } from '../../config/dataSource';
import { useFirebaseAuth } from '../../contexts/FirebaseContext';
import { getAuthErrorMessage } from '../../lib/authErrors';
import { authService } from '../../services/authService';
import { validateEmail } from '../../services/validators';

interface AdminLoginErrors {
  email?: string;
  password?: string;
}

const ADMIN_EMAIL = 'nayeem.ahammed01@gmail.com';

export function AdminLoginPage() {
  const navigate = useNavigate();
  const { loginWithEmailPassword, sendPasswordReset, hydrating, hydrationError } = useFirebaseAuth();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  const [fieldErrors, setFieldErrors] = useState<AdminLoginErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Forgot password state
  const [showForgotModal, setShowForgotModal] = useState(false);
  const [forgotEmail, setForgotEmail] = useState('');
  const [forgotSubmitting, setForgotSubmitting] = useState(false);
  const [forgotSuccess, setForgotSuccess] = useState<string | null>(null);
  const [forgotError, setForgotError] = useState<string | null>(null);

  const apiMode = isApiMode();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setSuccessMessage(null);

    const errors: AdminLoginErrors = {};
    const emailErr = validateEmail(email);
    if (emailErr) errors.email = emailErr;
    if (!password) errors.password = 'Password is required.';

    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) {
      return;
    }

    const trimmedEmail = email.trim().toLowerCase();
    if (trimmedEmail !== ADMIN_EMAIL) {
      setFormError('Access restricted: Only the authorized administrator account can access the Admin Portal.');
      return;
    }

    setSubmitting(true);
    try {
      if (apiMode) {
        await authService.login(trimmedEmail, password, 'ADMIN');
      } else {
        const { isAdmin } = await loginWithEmailPassword(trimmedEmail, password);
        if (!isAdmin) {
          throw new Error('This account does not have administrator access.');
        }
      }
      setSuccessMessage('Administrator sign-in successful. Opening Admin Dashboard...');
      navigate('/admin/dashboard', { replace: true });
    } catch (err) {
      setFormError(
        getAuthErrorMessage(
          err,
          'Unable to sign in as administrator. Please verify your credentials.'
        )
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
        'A password reset link has been sent to your email. Please check your inbox.'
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

  const activeError = formError ?? hydrationError;

  return (
    <div className="mx-auto w-full px-4 py-6 md:max-w-[560px] md:px-6 md:py-10 lg:max-w-[480px] lg:py-12">
      <section className="rounded-[4px] border border-cou-border bg-cou-surface">
        <div className="cou-section-banner">
          <h1 className="text-base font-semibold text-white">Administrator Sign In</h1>
        </div>

        <div className="p-4 md:p-6">
          {activeError && (
            <Alert variant="error" message={activeError} className="mb-4" />
          )}

          {successMessage && (
            <Alert variant="success" message={successMessage} className="mb-4" />
          )}

          <p className="mb-4 text-xs leading-relaxed text-cou-text-muted">
            Authorized admin: <span className="font-semibold text-cou-text">{ADMIN_EMAIL}</span>.
            You can also log in directly via the unified <Link to="/login" className="text-cou-blue hover:underline">Applicant / Admin Login</Link> page.
          </p>

          <form onSubmit={(e) => void handleSubmit(e)} noValidate className="space-y-4">
            <TextInput
              id="admin-login-email"
              label="Admin Email"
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
              placeholder={ADMIN_EMAIL}
            />

            <div>
              <PasswordInput
                id="admin-login-password"
                label="Admin Password"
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
                placeholder="Enter admin password"
              />
              <div className="mt-1.5 flex justify-end">
                <button
                  type="button"
                  onClick={() => {
                    setForgotEmail(email.trim() || ADMIN_EMAIL);
                    setForgotError(null);
                    setForgotSuccess(null);
                    setShowForgotModal(true);
                  }}
                  className="text-xs font-medium text-cou-blue hover:underline"
                >
                  Forgot password?
                </button>
              </div>
            </div>

            <Button
              type="submit"
              variant="primary"
              loading={submitting || hydrating}
              className="w-full"
            >
              {submitting || hydrating ? 'Signing In...' : 'Sign In as Admin'}
            </Button>
          </form>

          <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-cou-border pt-4 text-xs">
            <Link to="/login" className="text-cou-text-muted hover:text-cou-blue hover:underline">
              Standard Login
            </Link>
            <Link to="/" className="text-cou-text-muted hover:text-cou-blue hover:underline">
              Return to Home
            </Link>
          </div>
        </div>
      </section>

      {/* Forgot Password Modal */}
      {showForgotModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="admin-forgot-modal-title"
        >
          <div className="w-full max-w-md rounded-[4px] border border-cou-border bg-cou-surface shadow-xl">
            <div className="cou-section-banner flex items-center justify-between">
              <h2 id="admin-forgot-modal-title" className="text-sm font-semibold text-white">
                Reset Administrator Password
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
                Enter your administrator email address below to receive a password reset link.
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
                    id="admin-forgot-email"
                    label="Administrator Email"
                    type="email"
                    required
                    value={forgotEmail}
                    onChange={(e) => setForgotEmail(e.target.value)}
                    placeholder={ADMIN_EMAIL}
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
                    Back to Admin Login
                  </Button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
