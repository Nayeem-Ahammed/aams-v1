import { SUPPORTED_ACADEMIC_BOARDS, type AcademicGroup } from '../data/types';

export const ACADEMIC_VERIFICATION_BOARDS = SUPPORTED_ACADEMIC_BOARDS;

export const EDUCATION_BOARDS = [
  'Dhaka',
  'Rajshahi',
  'Chattogram',
  'Cumilla',
  'Comilla',
  'Jashore',
  'Barishal',
  'Sylhet',
  'Dinajpur',
  'Mymensingh',
  'Madrasah',
  'Technical',
] as const;

export const ACADEMIC_GROUPS: ReadonlyArray<{ value: AcademicGroup; label: string }> = [
  { value: 'SCIENCE', label: 'Science' },
  { value: 'HUMANITIES', label: 'Humanities' },
  { value: 'BUSINESS', label: 'Business Studies' },
];

export const QUOTA_OPTIONS = [
  'None',
  'Freedom Fighter',
  'Tribal',
  'Disability',
] as const;

export function validateFullName(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) {
    return 'Full name is required.';
  }
  if (trimmed.length < 3) {
    return 'Full name must be at least 3 characters.';
  }
  if (trimmed.length > 100) {
    return 'Full name cannot exceed 100 characters.';
  }
  return null;
}

export function validateEmail(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) {
    return 'Email address is required.';
  }
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
  if (!emailRegex.test(trimmed)) {
    return 'Enter a valid email address.';
  }
  return null;
}

export function validatePhone(value: string, label = 'Phone number'): string | null {
  const trimmed = value.trim();
  if (!trimmed) {
    return `${label} is required.`;
  }
  const bdPhoneRegex = /^01\d{9}$/;
  if (!bdPhoneRegex.test(trimmed)) {
    return `Enter an 11-digit Bangladesh mobile number (01XXXXXXXXX).`;
  }
  return null;
}

export function validateGuardianPhone(value: string): string | null {
  return validatePhone(value, 'Guardian phone');
}

export function validatePassword(value: string): string | null {
  if (!value) {
    return 'Password is required.';
  }
  if (value.length < 8) {
    return 'Password must be at least 8 characters.';
  }
  if (!/[A-Za-z]/.test(value) || !/\d/.test(value)) {
    return 'Password must include at least one letter and one number.';
  }
  return null;
}

export function validateConfirmPassword(
  password: string,
  confirmPassword: string
): string | null {
  if (!confirmPassword) {
    return 'Please confirm your password.';
  }
  if (password !== confirmPassword) {
    return 'Passwords do not match.';
  }
  return null;
}

export function getPasswordStrengthLabel(password: string): {
  label: string;
  valid: boolean;
} {
  if (!password) {
    return {
      label: 'Use at least 8 characters with at least one letter and one number.',
      valid: false,
    };
  }
  const hasLength = password.length >= 8;
  const hasLetter = /[A-Za-z]/.test(password);
  const hasDigit = /\d/.test(password);

  if (!hasLength || !hasLetter || !hasDigit) {
    return {
      label: 'Weak: requires 8+ characters, at least one letter, and one number.',
      valid: false,
    };
  }
  if (password.length >= 12 && /[^A-Za-z0-9]/.test(password)) {
    return {
      label: 'Strong password.',
      valid: true,
    };
  }
  return {
    label: 'Password meets requirements.',
    valid: true,
  };
}

export function validateGpa(value: string | number, label = 'GPA'): string | null {
  const raw = String(value).trim();
  if (!raw) {
    return `${label} is required.`;
  }
  if (!/^\d+(\.\d{1,2})?$/.test(raw)) {
    return `${label} must be a valid number with at most 2 decimal places.`;
  }
  const num = Number(raw);
  if (Number.isNaN(num) || num < 0 || num > 5) {
    return `${label} must be between 0.00 and 5.00.`;
  }
  return null;
}

export function validateNumericCode(
  value: string,
  label: string,
  minLen = 2,
  maxLen = 20
): string | null {
  const trimmed = value.trim();
  if (!trimmed) {
    return `${label} is required.`;
  }
  if (!/^\d+$/.test(trimmed)) {
    return `${label} must contain digits only.`;
  }
  if (trimmed.length < minLen || trimmed.length > maxLen) {
    return `${label} must be between ${minLen} and ${maxLen} digits.`;
  }
  return null;
}

export function validateRollNumber(value: string, label = 'Roll number'): string | null {
  return validateNumericCode(value, label, 4, 15);
}

export function validateRegistrationNumber(
  value: string,
  label = 'Registration number'
): string | null {
  return validateNumericCode(value, label, 4, 18);
}

export function validateBoard(value: string, label = 'Board'): string | null {
  const trimmed = value.trim();
  if (!trimmed) {
    return `${label} is required.`;
  }
  const allowed = new Set<string>([
    ...EDUCATION_BOARDS.map((b) => b.toLowerCase()),
    ...SUPPORTED_ACADEMIC_BOARDS.map((b) => b.toLowerCase()),
  ]);
  if (!allowed.has(trimmed.toLowerCase())) {
    return `Select a valid ${label.toLowerCase()}.`;
  }
  return null;
}

export function validateAcademicGroup(value: string, label = 'Group'): string | null {
  const trimmed = value.trim();
  if (!trimmed) {
    return `${label} is required.`;
  }
  if (!ACADEMIC_GROUPS.some((g) => g.value === trimmed)) {
    return `Select a valid ${label.toLowerCase()}.`;
  }
  return null;
}

export function validatePassingYears(
  sscYearRaw: string | number,
  hscYearRaw: string | number
): { sscYearError: string | null; hscYearError: string | null } {
  const currentYear = new Date().getFullYear();
  const sscStr = String(sscYearRaw).trim();
  const hscStr = String(hscYearRaw).trim();

  let sscYearError: string | null = null;
  let hscYearError: string | null = null;

  const sscNum = Number(sscStr);
  const hscNum = Number(hscStr);

  if (!sscStr) {
    sscYearError = 'SSC passing year is required.';
  } else if (!/^\d{4}$/.test(sscStr) || sscNum < 1990 || sscNum > currentYear) {
    sscYearError = `Enter a valid passing year between 1990 and ${currentYear}.`;
  }

  if (!hscStr) {
    hscYearError = 'HSC passing year is required.';
  } else if (!/^\d{4}$/.test(hscStr) || hscNum < 1990) {
    hscYearError = 'Enter a valid 4-digit HSC passing year.';
  } else if (hscNum > currentYear) {
    hscYearError = `HSC passing year cannot be later than ${currentYear}.`;
  }

  if (!sscYearError && !hscYearError && sscNum >= hscNum) {
    sscYearError = 'SSC passing year must be earlier than HSC passing year.';
  }

  return { sscYearError, hscYearError };
}

export function validateDateOfBirth(value: string, minAge = 15): string | null {
  const trimmed = value.trim();
  if (!trimmed) {
    return 'Date of birth is required.';
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return 'Enter a valid date of birth.';
  }
  const [y, m, d] = trimmed.split('-').map(Number);
  const dob = new Date(y, m - 1, d);
  if (
    Number.isNaN(dob.getTime()) ||
    dob.getFullYear() !== y ||
    dob.getMonth() !== m - 1 ||
    dob.getDate() !== d
  ) {
    return 'Enter a valid calendar date.';
  }

  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (dob >= today) {
    return 'Date of birth must be in the past.';
  }

  let age = today.getFullYear() - dob.getFullYear();
  const monthDiff = today.getMonth() - dob.getMonth();
  if (monthDiff < 0 || (monthDiff === 0 && today.getDate() < dob.getDate())) {
    age -= 1;
  }

  if (age < minAge) {
    return `Applicant must be at least ${minAge} years old.`;
  }
  return null;
}

export function validateTextLength(
  value: string,
  options: { label: string; required?: boolean; min?: number; max?: number }
): string | null {
  const { label, required = false, min = 0, max = 200 } = options;
  const trimmed = value.trim();

  if (required && !trimmed) {
    return `${label} is required.`;
  }
  if (!trimmed) {
    return null;
  }
  if (trimmed.length < min) {
    return `${label} must be at least ${min} characters.`;
  }
  if (trimmed.length > max) {
    return `${label} cannot exceed ${max} characters.`;
  }
  return null;
}
