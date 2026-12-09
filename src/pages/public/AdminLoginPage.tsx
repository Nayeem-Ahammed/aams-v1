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
import { authService } from '../../services/authService';
import { validateEmail } from '../../services/validators';

interface AdminLoginErrors {
  email?: string;
  password?: string;
}

export function AdminLoginPage() {
  const navigate = useNavigate();
  const { signInWithGoogle, hydrating, hydrationError } = useFirebaseAuth();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  const [fieldErrors, setFieldErrors] = useState<AdminLoginErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [googleSubmitting, setGoogleSubmitting] = useState(false);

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

    setSubmitting(true);
    try {
      await authService.login(email, password, 'ADMIN');
      setSuccessMessage('Sign in successful. Redirecting to Admin Dashboard...');
      navigate('/admin/dashboard', { replace: true });
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : 'Unable to sign in. Please try again.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogleAdminLogin = async () => {
    setFormError(null);
    setSuccessMessage(null);
    setGoogleSubmitting(true);
    try {
      await signInWithGoogle('ADMIN');
      setSuccessMessage('Google Admin Sign-In successful. Redirecting...');
      navigate('/admin/dashboard', { replace: true });
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : 'Unable to sign in with Google.'
      );
    } finally {
      setGoogleSubmitting(false);
    }
  };

  const activeError = formError ?? hydrationError;

  return (
    <div className="mx-auto w-full px-4 py-6 md:max-w-[560px] md:px-6 md:py-10 lg:max-w-[480px] lg:py-12">
      <section className="rounded-[4px] border border-cou-border bg-cou-surface">
        <div className="cou-section-banner">
          <h1 className="text-base font-semibold text-white">Admin Sign In</h1>
        </div>

        <div className="p-4 md:p-6">
          {activeError && (
            <Alert variant="error" message={activeError} className="mb-4" />
          )}

          {successMessage && (
            <Alert variant="success" message={successMessage} className="mb-4" />
          )}

          {apiMode ? (
            <>
              <form onSubmit={(e) => void handleSubmit(e)} noValidate className="space-y-4">
                <TextInput
                  id="admin-login-email"
                  label="Email"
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
                  placeholder="admin@aams.test"
                />

                <PasswordInput
                  id="admin-login-password"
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
                  placeholder="Enter admin password"
                />

                <Button
                  type="submit"
                  variant="primary"
                  loading={submitting}
                  disabled={googleSubmitting}
                  className="w-full"
                >
                  {submitting ? 'Signing In...' : 'Sign In'}
                </Button>
              </form>

              <div className="my-4 flex items-center gap-3 text-xs text-cou-text-muted">
                <span className="h-px flex-1 bg-cou-border" />
                <span>or</span>
                <span className="h-px flex-1 bg-cou-border" />
              </div>

              <Button
                type="button"
                variant="secondary"
                loading={googleSubmitting}
                disabled={submitting}
                onClick={() => void handleGoogleAdminLogin()}
                className="w-full"
              >
                {googleSubmitting ? 'Connecting with Google...' : 'Continue with Google'}
              </Button>
            </>
          ) : (
            <div className="space-y-4">
              <p className="text-sm leading-relaxed text-cou-text-muted">
                Sign in with an authorized administrator Google account to manage cycles,
                review applications, verify documents and payments, and publish results.
              </p>

              <Button
                type="button"
                variant="primary"
                loading={googleSubmitting || hydrating}
                onClick={() => void handleGoogleAdminLogin()}
                className="w-full"
              >
                {googleSubmitting || hydrating
                  ? 'Signing In with Google...'
                  : 'Continue with Google (Admin)'}
              </Button>
            </div>
          )}

          <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-cou-border pt-4 text-xs">
            <Link to="/login" className="text-cou-text-muted hover:text-cou-blue hover:underline">
              Applicant Login
            </Link>
            <Link to="/" className="text-cou-text-muted hover:text-cou-blue hover:underline">
              Return to Home
            </Link>
          </div>
        </div>
      </section>
    </div>
  );
}
