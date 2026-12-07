import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Alert,
  AuthWelcomePanel,
  Button,
  DevDemoCredentialsBox,
  PasswordInput,
  TextInput,
} from '../../components';
import { isApiMode } from '../../config/dataSource';
import { authService } from '../../services/authService';
import { validateEmail } from '../../services/validators';

interface LoginErrors {
  email?: string;
  password?: string;
}

export function LoginPage() {
  const navigate = useNavigate();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  const [fieldErrors, setFieldErrors] = useState<LoginErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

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
      await authService.login(email, password, 'APPLICANT');
      setSuccessMessage('Login successful. Redirecting to dashboard...');
      navigate('/applicant/dashboard', { replace: true });
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : 'Unable to sign in. Please try again.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="mx-auto w-full px-4 py-6 md:max-w-[560px] md:px-6 md:py-10 lg:max-w-5xl lg:py-12">
      <div className="lg:grid lg:grid-cols-12 lg:items-start lg:gap-8">
        <AuthWelcomePanel />

        <div className="lg:col-span-7">
          <section className="rounded-[4px] border border-cou-border bg-cou-surface">
            <div className="cou-section-banner">
              <h1 className="text-base font-semibold text-white">Applicant Login</h1>
            </div>

            <div className="p-4 md:p-6">
              {formError && (
                <Alert variant="error" message={formError} className="mb-4" />
              )}

              {successMessage && (
                <Alert variant="success" message={successMessage} className="mb-4" />
              )}

              <form onSubmit={(e) => void handleSubmit(e)} noValidate className="space-y-4">
                <TextInput
                  id="login-email"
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
                  placeholder="applicant@student.edu"
                />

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

                <Button
                  type="submit"
                  variant="primary"
                  loading={submitting}
                  className="w-full"
                >
                  {submitting ? 'Signing In...' : 'Login'}
                </Button>
              </form>

              <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-cou-border pt-4 text-sm">
                <div className="text-cou-text-muted">
                  <span>New applicant? </span>
                  <Link to="/register" className="font-semibold text-cou-blue hover:underline">
                    Register
                  </Link>
                </div>

                <Link
                  to="/admin/login"
                  className="text-xs text-cou-text-muted hover:text-cou-blue hover:underline"
                >
                  Admin? Use the admin login
                </Link>
              </div>

              {/* DEV-ONLY: Collapsible prototype demo credentials list; hidden in api mode and removed in B10. */}
              {!isApiMode() && (
                <>
                  <DevDemoCredentialsBox />
                  <p className="mt-4 text-xs text-cou-text-muted">
                    Prototype: data is stored in your browser only.
                  </p>
                </>
              )}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
