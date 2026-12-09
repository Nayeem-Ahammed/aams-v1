import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Alert,
  AuthWelcomePanel,
  Button,
  PasswordInput,
  TextInput,
  useToast,
} from '../../components';
import { isApiMode } from '../../config/dataSource';
import { useFirebaseAuth } from '../../contexts/FirebaseContext';
import { ApiError } from '../../lib/apiClient';
import { authService } from '../../services/authService';
import {
  getPasswordStrengthLabel,
  validateConfirmPassword,
  validateEmail,
  validateFullName,
  validatePassword,
  validatePhone,
} from '../../services/validators';

interface FieldErrors {
  fullName?: string;
  email?: string;
  phone?: string;
  password?: string;
  confirmPassword?: string;
}

export function RegisterPage() {
  const navigate = useNavigate();
  const toast = useToast();
  const { signInWithGoogle, hydrating, hydrationError } = useFirebaseAuth();

  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [googleSubmitting, setGoogleSubmitting] = useState(false);

  const apiMode = isApiMode();
  const strength = getPasswordStrengthLabel(password);

  const validateAll = (): FieldErrors => {
    const next: FieldErrors = {};
    const nameErr = validateFullName(fullName);
    if (nameErr) next.fullName = nameErr;

    const emailErr = validateEmail(email);
    if (emailErr) next.email = emailErr;

    const phoneErr = validatePhone(phone);
    if (phoneErr) next.phone = phoneErr;

    const passErr = validatePassword(password);
    if (passErr) next.password = passErr;

    const confirmErr = validateConfirmPassword(password, confirmPassword);
    if (confirmErr) next.confirmPassword = confirmErr;

    return next;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setSuccessMessage(null);

    const errors = validateAll();
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) {
      return;
    }

    setSubmitting(true);
    try {
      await authService.register({ fullName, email, phone, password });
      setSuccessMessage('Registration successful. Redirecting to your dashboard...');
      toast.success('Account created');
      navigate('/applicant/dashboard', { replace: true });
    } catch (err) {
      if (err instanceof ApiError && err.fieldErrors) {
        setFieldErrors((prev) => ({ ...prev, ...err.fieldErrors }));
      }
      setFormError(
        err instanceof Error ? err.message : 'Unable to register account. Please try again.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogleRegister = async () => {
    setFormError(null);
    setSuccessMessage(null);
    setGoogleSubmitting(true);
    try {
      await signInWithGoogle('APPLICANT');
      setSuccessMessage('Account ready. Redirecting to your dashboard...');
      toast.success('Signed in with Google');
      navigate('/applicant/dashboard', { replace: true });
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : 'Unable to register with Google. Please try again.'
      );
    } finally {
      setGoogleSubmitting(false);
    }
  };

  const activeError = formError ?? hydrationError;

  return (
    <div className="mx-auto w-full px-4 py-6 md:max-w-[560px] md:px-6 md:py-10 lg:max-w-5xl lg:py-12">
      <div className="lg:grid lg:grid-cols-12 lg:items-start lg:gap-8">
        <AuthWelcomePanel />

        <div className="lg:col-span-7">
          <section className="rounded-[4px] border border-cou-border bg-cou-surface">
            <div className="cou-section-banner">
              <h1 className="text-base font-semibold text-white">Applicant Registration</h1>
            </div>

            <div className="p-4 md:p-6">
              {activeError && (
                <Alert variant="error" message={activeError} className="mb-4" />
              )}

              {successMessage && (
                <Alert variant="success" message={successMessage} className="mb-4" />
              )}

              {apiMode ? (
                <form onSubmit={(e) => void handleSubmit(e)} noValidate className="space-y-4">
                  <TextInput
                    id="reg-fullname"
                    label="Full Name"
                    type="text"
                    autoComplete="name"
                    required
                    value={fullName}
                    onChange={(e) => {
                      setFullName(e.target.value);
                      if (fieldErrors.fullName) {
                        setFieldErrors((prev) => ({ ...prev, fullName: undefined }));
                      }
                    }}
                    error={fieldErrors.fullName}
                    placeholder="Enter your full name"
                  />

                  <TextInput
                    id="reg-email"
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
                    placeholder="applicant@example.com"
                  />

                  <TextInput
                    id="reg-phone"
                    label="Phone"
                    type="tel"
                    inputMode="numeric"
                    autoComplete="tel"
                    required
                    tabular
                    value={phone}
                    onChange={(e) => {
                      setPhone(e.target.value);
                      if (fieldErrors.phone) {
                        setFieldErrors((prev) => ({ ...prev, phone: undefined }));
                      }
                    }}
                    hint="11-digit Bangladesh mobile number (e.g. 01711223344)."
                    error={fieldErrors.phone}
                    placeholder="01XXXXXXXXX"
                  />

                  <PasswordInput
                    id="reg-password"
                    label="Password"
                    autoComplete="new-password"
                    required
                    value={password}
                    onChange={(e) => {
                      setPassword(e.target.value);
                      if (fieldErrors.password) {
                        setFieldErrors((prev) => ({ ...prev, password: undefined }));
                      }
                    }}
                    hint={strength.label}
                    hintClassName={
                      password && strength.valid ? 'text-cou-green-dark' : 'text-cou-text-muted'
                    }
                    error={fieldErrors.password}
                    placeholder="Minimum 8 characters"
                  />

                  <PasswordInput
                    id="reg-confirm-password"
                    label="Confirm Password"
                    autoComplete="new-password"
                    required
                    value={confirmPassword}
                    onChange={(e) => {
                      setConfirmPassword(e.target.value);
                      if (fieldErrors.confirmPassword) {
                        setFieldErrors((prev) => ({ ...prev, confirmPassword: undefined }));
                      }
                    }}
                    error={fieldErrors.confirmPassword}
                    placeholder="Re-enter your password"
                  />

                  <Button
                    type="submit"
                    variant="apply"
                    loading={submitting}
                    className="w-full"
                  >
                    {submitting ? 'Creating Account...' : 'Register Account'}
                  </Button>
                </form>
              ) : (
                <div className="space-y-4">
                  <p className="text-sm leading-relaxed text-cou-text-muted">
                    Create your applicant account with Google Sign-In. Once signed in, complete
                    your central personal and academic profile once to apply across any eligible
                    admission unit.
                  </p>

                  <Button
                    type="button"
                    variant="apply"
                    loading={googleSubmitting || hydrating}
                    onClick={() => void handleGoogleRegister()}
                    className="w-full"
                  >
                    {googleSubmitting || hydrating
                      ? 'Creating Account with Google...'
                      : 'Sign Up with Google'}
                  </Button>
                </div>
              )}

              <div className="mt-5 border-t border-cou-border pt-4 text-sm text-cou-text-muted">
                <span>Already have an account? </span>
                <Link to="/login" className="font-semibold text-cou-blue hover:underline">
                  Login
                </Link>
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
