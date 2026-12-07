import React, { useId, useRef, useState } from 'react';
import { Eye, EyeOff, FileText, Upload, X } from 'lucide-react';

interface BaseFieldProps {
  id?: string;
  label: string;
  required?: boolean;
  hint?: string;
  error?: string;
  className?: string;
}

function buildDescribedBy(
  hintId: string,
  errorId: string,
  hint?: string,
  error?: string,
  extra?: string
): string | undefined {
  const ids = [hint ? hintId : null, error ? errorId : null, extra ?? null].filter(Boolean);
  return ids.length > 0 ? ids.join(' ') : undefined;
}

const INPUT_BASE_CLASS =
  'min-h-[44px] md:min-h-[40px] w-full rounded-[4px] border bg-white px-3 py-2 text-sm text-cou-text-main placeholder:text-cou-text-muted disabled:cursor-not-allowed disabled:bg-cou-bg-page disabled:text-cou-text-muted read-only:bg-cou-bg-page read-only:text-cou-text-muted';

export function FormFieldWrapper({
  id,
  label,
  required,
  hint,
  error,
  className = '',
  children,
}: BaseFieldProps & { children: React.ReactNode }) {
  const autoId = useId();
  const fieldId = id ?? autoId;
  const hintId = `${fieldId}-hint`;
  const errorId = `${fieldId}-error`;

  return (
    <div className={className}>
      <label htmlFor={fieldId} className="mb-1.5 block text-sm font-semibold text-cou-text-main">
        {label}{' '}
        {required && (
          <span className="text-cou-red" aria-hidden="true">
            *
          </span>
        )}
      </label>
      {children}
      {hint && (
        <p id={hintId} className="mt-1 text-xs text-cou-text-muted">
          {hint}
        </p>
      )}
      {error && (
        <p id={errorId} className="mt-1 text-xs text-cou-red">
          {error}
        </p>
      )}
    </div>
  );
}

export interface TextInputProps
  extends BaseFieldProps,
    Omit<React.InputHTMLAttributes<HTMLInputElement>, 'id'> {
  tabular?: boolean;
}

export function TextInput({
  id,
  label,
  required,
  hint,
  error,
  tabular = false,
  className = '',
  'aria-describedby': ariaDescribedBy,
  ...rest
}: TextInputProps) {
  const autoId = useId();
  const fieldId = id ?? autoId;
  const hintId = `${fieldId}-hint`;
  const errorId = `${fieldId}-error`;
  const describedBy = buildDescribedBy(hintId, errorId, hint, error, ariaDescribedBy);

  return (
    <FormFieldWrapper
      id={fieldId}
      label={label}
      required={required}
      hint={hint}
      error={error}
      className={className}
    >
      <input
        id={fieldId}
        required={required}
        aria-invalid={Boolean(error)}
        aria-describedby={describedBy}
        className={`${INPUT_BASE_CLASS} ${tabular ? 'tabular-nums' : ''} ${
          error ? 'border-cou-red' : 'border-cou-border'
        }`}
        {...rest}
      />
    </FormFieldWrapper>
  );
}

export interface PasswordInputProps
  extends BaseFieldProps,
    Omit<React.InputHTMLAttributes<HTMLInputElement>, 'id' | 'type'> {
  hintClassName?: string;
}

export function PasswordInput({
  id,
  label,
  required,
  hint,
  hintClassName = 'text-cou-text-muted',
  error,
  className = '',
  'aria-describedby': ariaDescribedBy,
  ...rest
}: PasswordInputProps) {
  const autoId = useId();
  const fieldId = id ?? autoId;
  const hintId = `${fieldId}-hint`;
  const errorId = `${fieldId}-error`;
  const describedBy = buildDescribedBy(hintId, errorId, hint, error, ariaDescribedBy);
  const [showPassword, setShowPassword] = useState(false);

  return (
    <div className={className}>
      <label htmlFor={fieldId} className="mb-1.5 block text-sm font-semibold text-cou-text-main">
        {label}{' '}
        {required && (
          <span className="text-cou-red" aria-hidden="true">
            *
          </span>
        )}
      </label>
      <div className="relative">
        <input
          id={fieldId}
          type={showPassword ? 'text' : 'password'}
          required={required}
          aria-invalid={Boolean(error)}
          aria-describedby={describedBy}
          className={`${INPUT_BASE_CLASS} pr-12 ${
            error ? 'border-cou-red' : 'border-cou-border'
          }`}
          {...rest}
        />
        <button
          type="button"
          onClick={() => setShowPassword((prev) => !prev)}
          disabled={rest.disabled}
          aria-label={showPassword ? `Hide ${label.toLowerCase()}` : `Show ${label.toLowerCase()}`}
          className="absolute right-0 top-0 inline-flex min-h-[44px] min-w-[44px] md:min-h-[40px] md:min-w-[40px] items-center justify-center rounded-r-[4px] text-cou-text-muted hover:text-cou-text-main disabled:cursor-not-allowed disabled:opacity-50"
        >
          {showPassword ? (
            <EyeOff className="h-4 w-4" aria-hidden="true" />
          ) : (
            <Eye className="h-4 w-4" aria-hidden="true" />
          )}
        </button>
      </div>
      {hint && (
        <p id={hintId} className={`mt-1 text-xs ${hintClassName}`}>
          {hint}
        </p>
      )}
      {error && (
        <p id={errorId} className="mt-1 text-xs text-cou-red">
          {error}
        </p>
      )}
    </div>
  );
}

export interface TextAreaProps
  extends BaseFieldProps,
    Omit<React.TextareaHTMLAttributes<HTMLTextAreaElement>, 'id'> {}

export function TextArea({
  id,
  label,
  required,
  hint,
  error,
  rows = 3,
  className = '',
  'aria-describedby': ariaDescribedBy,
  ...rest
}: TextAreaProps) {
  const autoId = useId();
  const fieldId = id ?? autoId;
  const hintId = `${fieldId}-hint`;
  const errorId = `${fieldId}-error`;
  const describedBy = buildDescribedBy(hintId, errorId, hint, error, ariaDescribedBy);

  return (
    <FormFieldWrapper
      id={fieldId}
      label={label}
      required={required}
      hint={hint}
      error={error}
      className={className}
    >
      <textarea
        id={fieldId}
        rows={rows}
        required={required}
        aria-invalid={Boolean(error)}
        aria-describedby={describedBy}
        className={`min-h-[88px] w-full rounded-[4px] border bg-white px-3 py-2 text-sm text-cou-text-main placeholder:text-cou-text-muted disabled:cursor-not-allowed disabled:bg-cou-bg-page disabled:text-cou-text-muted read-only:bg-cou-bg-page read-only:text-cou-text-muted ${
          error ? 'border-cou-red' : 'border-cou-border'
        }`}
        {...rest}
      />
    </FormFieldWrapper>
  );
}

export interface SelectOption {
  value: string;
  label: string;
  disabled?: boolean;
}

export interface SelectProps
  extends BaseFieldProps,
    Omit<React.SelectHTMLAttributes<HTMLSelectElement>, 'id'> {
  options: SelectOption[];
  placeholder?: string;
}

export function Select({
  id,
  label,
  required,
  hint,
  error,
  options,
  placeholder,
  className = '',
  'aria-describedby': ariaDescribedBy,
  ...rest
}: SelectProps) {
  const autoId = useId();
  const fieldId = id ?? autoId;
  const hintId = `${fieldId}-hint`;
  const errorId = `${fieldId}-error`;
  const describedBy = buildDescribedBy(hintId, errorId, hint, error, ariaDescribedBy);

  return (
    <FormFieldWrapper
      id={fieldId}
      label={label}
      required={required}
      hint={hint}
      error={error}
      className={className}
    >
      <select
        id={fieldId}
        required={required}
        aria-invalid={Boolean(error)}
        aria-describedby={describedBy}
        className={`${INPUT_BASE_CLASS} ${error ? 'border-cou-red' : 'border-cou-border'}`}
        {...rest}
      >
        {placeholder && (
          <option value="" disabled={required}>
            {placeholder}
          </option>
        )}
        {options.map((opt) => (
          <option key={opt.value} value={opt.value} disabled={opt.disabled}>
            {opt.label}
          </option>
        ))}
      </select>
    </FormFieldWrapper>
  );
}

export interface CheckboxProps
  extends BaseFieldProps,
    Omit<React.InputHTMLAttributes<HTMLInputElement>, 'id' | 'type'> {}

export function Checkbox({
  id,
  label,
  required,
  hint,
  error,
  className = '',
  'aria-describedby': ariaDescribedBy,
  ...rest
}: CheckboxProps) {
  const autoId = useId();
  const fieldId = id ?? autoId;
  const hintId = `${fieldId}-hint`;
  const errorId = `${fieldId}-error`;
  const describedBy = buildDescribedBy(hintId, errorId, hint, error, ariaDescribedBy);

  return (
    <div className={className}>
      <label
        htmlFor={fieldId}
        className={`flex min-h-[44px] md:min-h-[40px] cursor-pointer items-center gap-2.5 text-sm font-medium text-cou-text-main ${
          rest.disabled ? 'cursor-not-allowed opacity-65' : ''
        }`}
      >
        <input
          id={fieldId}
          type="checkbox"
          required={required}
          aria-invalid={Boolean(error)}
          aria-describedby={describedBy}
          className="h-4 w-4 shrink-0 rounded-[2px] border border-cou-border accent-cou-blue disabled:cursor-not-allowed"
          {...rest}
        />
        <span>
          {label}{' '}
          {required && (
            <span className="text-cou-red" aria-hidden="true">
              *
            </span>
          )}
        </span>
      </label>
      {hint && (
        <p id={hintId} className="mt-0.5 text-xs text-cou-text-muted">
          {hint}
        </p>
      )}
      {error && (
        <p id={errorId} className="mt-0.5 text-xs text-cou-red">
          {error}
        </p>
      )}
    </div>
  );
}

export interface RadioOption {
  value: string;
  label: string;
  description?: string;
  disabled?: boolean;
}

export interface RadioGroupProps extends BaseFieldProps {
  name: string;
  options: RadioOption[];
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  direction?: 'vertical' | 'horizontal';
}

export function RadioGroup({
  id,
  name,
  label,
  required,
  hint,
  error,
  options,
  value,
  onChange,
  disabled = false,
  direction = 'vertical',
  className = '',
}: RadioGroupProps) {
  const autoId = useId();
  const groupId = id ?? autoId;
  const hintId = `${groupId}-hint`;
  const errorId = `${groupId}-error`;
  const describedBy = buildDescribedBy(hintId, errorId, hint, error);

  return (
    <fieldset
      aria-invalid={Boolean(error)}
      aria-describedby={describedBy}
      className={className}
    >
      <legend className="mb-1.5 text-sm font-semibold text-cou-text-main">
        {label}{' '}
        {required && (
          <span className="text-cou-red" aria-hidden="true">
            *
          </span>
        )}
      </legend>

      <div
        className={`flex gap-2 ${
          direction === 'horizontal' ? 'flex-wrap items-center gap-4' : 'flex-col'
        }`}
      >
        {options.map((opt) => {
          const isDisabled = disabled || opt.disabled;
          const optId = `${groupId}-${opt.value}`;
          return (
            <label
              key={opt.value}
              htmlFor={optId}
              className={`flex min-h-[44px] md:min-h-[40px] cursor-pointer items-start gap-2.5 rounded-[4px] border px-3 py-2 text-sm transition-colors ${
                value === opt.value
                  ? 'border-cou-blue bg-cou-blue-light/40'
                  : 'border-cou-border bg-white hover:bg-cou-bg-page'
              } ${isDisabled ? 'cursor-not-allowed opacity-60' : ''}`}
            >
              <input
                id={optId}
                type="radio"
                name={name}
                value={opt.value}
                checked={value === opt.value}
                disabled={isDisabled}
                onChange={() => onChange(opt.value)}
                className="mt-0.5 h-4 w-4 shrink-0 accent-cou-blue"
              />
              <span className="min-w-0">
                <span className="block font-medium text-cou-text-main">{opt.label}</span>
                {opt.description && (
                  <span className="block text-xs text-cou-text-muted">{opt.description}</span>
                )}
              </span>
            </label>
          );
        })}
      </div>

      {hint && (
        <p id={hintId} className="mt-1 text-xs text-cou-text-muted">
          {hint}
        </p>
      )}
      {error && (
        <p id={errorId} className="mt-1 text-xs text-cou-red">
          {error}
        </p>
      )}
    </fieldset>
  );
}

export interface DateInputProps
  extends BaseFieldProps,
    Omit<React.InputHTMLAttributes<HTMLInputElement>, 'id' | 'type'> {}

export function DateInput({
  id,
  label,
  required,
  hint,
  error,
  className = '',
  'aria-describedby': ariaDescribedBy,
  ...rest
}: DateInputProps) {
  const autoId = useId();
  const fieldId = id ?? autoId;
  const hintId = `${fieldId}-hint`;
  const errorId = `${fieldId}-error`;
  const describedBy = buildDescribedBy(hintId, errorId, hint, error, ariaDescribedBy);

  return (
    <FormFieldWrapper
      id={fieldId}
      label={label}
      required={required}
      hint={hint}
      error={error}
      className={className}
    >
      <input
        id={fieldId}
        type="date"
        required={required}
        aria-invalid={Boolean(error)}
        aria-describedby={describedBy}
        className={`${INPUT_BASE_CLASS} tabular-nums ${
          error ? 'border-cou-red' : 'border-cou-border'
        }`}
        {...rest}
      />
    </FormFieldWrapper>
  );
}

export interface FileInputProps extends BaseFieldProps {
  accept?: string;
  disabled?: boolean;
  file?: File | null;
  onFileChange?: (file: File | null) => void;
  buttonLabel?: string;
  enableDragDrop?: boolean;
  uploading?: boolean;
  uploadProgress?: number;
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function FileInput({
  id,
  label,
  required,
  hint,
  error,
  accept,
  disabled = false,
  file,
  onFileChange,
  buttonLabel = 'Choose File',
  enableDragDrop = true,
  uploading = false,
  uploadProgress,
  className = '',
}: FileInputProps) {
  const autoId = useId();
  const fieldId = id ?? autoId;
  const hintId = `${fieldId}-hint`;
  const errorId = `${fieldId}-error`;
  const describedBy = buildDescribedBy(hintId, errorId, hint, error);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [internalFile, setInternalFile] = useState<File | null>(null);
  const [dragging, setDragging] = useState(false);

  const selectedFile = file !== undefined ? file : internalFile;
  const isDisabled = disabled || uploading;

  const updateFile = (nextFile: File | null) => {
    if (file === undefined) {
      setInternalFile(nextFile);
    }
    onFileChange?.(nextFile);
  };

  const handleRemove = () => {
    if (inputRef.current) {
      inputRef.current.value = '';
    }
    updateFile(null);
  };

  const handleDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    if (!enableDragDrop || isDisabled) return;
    e.preventDefault();
    setDragging(true);
  };

  const handleDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    if (!enableDragDrop || isDisabled) return;
    if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
    setDragging(false);
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    if (!enableDragDrop || isDisabled) return;
    e.preventDefault();
    setDragging(false);
    const dropped = e.dataTransfer.files?.[0] ?? null;
    if (dropped) {
      updateFile(dropped);
    }
  };

  return (
    <div className={className}>
      <label htmlFor={fieldId} className="mb-1.5 block text-sm font-semibold text-cou-text-main">
        {label}{' '}
        {required && (
          <span className="text-cou-red" aria-hidden="true">
            *
          </span>
        )}
      </label>

      <input
        ref={inputRef}
        id={fieldId}
        type="file"
        accept={accept}
        disabled={isDisabled}
        aria-invalid={Boolean(error)}
        aria-describedby={describedBy}
        onChange={(e) => {
          const picked = e.target.files?.[0] ?? null;
          updateFile(picked);
        }}
        className="sr-only"
      />

      <div
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        className={`flex flex-wrap items-center justify-between gap-2.5 rounded-[4px] border p-2.5 transition-colors ${
          error
            ? 'border-cou-red bg-white'
            : dragging
              ? 'border-cou-blue bg-cou-blue-light/40'
              : 'border-cou-border bg-white'
        } ${isDisabled ? 'bg-cou-bg-page opacity-75' : ''}`}
      >
        {uploading ? (
          <div className="flex w-full items-center justify-between gap-3 py-1 text-xs font-medium text-cou-blue-dark">
            <span>
              {typeof uploadProgress === 'number'
                ? `Uploading & verifying file (${uploadProgress}%)...`
                : 'Processing & checking file...'}
            </span>
            <span className="tabular-nums">
              {typeof uploadProgress === 'number' ? `${uploadProgress}%` : 'Please wait'}
            </span>
          </div>
        ) : selectedFile ? (
          <>
            <div className="flex min-w-0 items-center gap-2 text-sm">
              <FileText className="h-4 w-4 shrink-0 text-cou-blue" aria-hidden="true" />
              <span className="truncate font-medium text-cou-text-main">
                {selectedFile.name}
              </span>
              <span className="shrink-0 text-xs text-cou-text-muted tabular-nums">
                ({formatFileSize(selectedFile.size)})
              </span>
            </div>
            <button
              type="button"
              onClick={handleRemove}
              disabled={isDisabled}
              aria-label={`Remove ${selectedFile.name}`}
              className="inline-flex min-h-[44px] md:min-h-[34px] items-center gap-1 rounded-[4px] border border-cou-border bg-white px-2.5 py-1 text-xs font-semibold text-cou-red hover:bg-cou-red-light disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Remove</span>
            </button>
          </>
        ) : (
          <div className="flex w-full items-center justify-between gap-3">
            <span className="truncate text-xs text-cou-text-muted">
              <span className="md:hidden">Tap to choose a file</span>
              <span className="hidden md:inline">
                {enableDragDrop ? 'Drag and drop file here or choose' : 'No file selected'}
              </span>
            </span>
            <button
              type="button"
              disabled={isDisabled}
              onClick={() => inputRef.current?.click()}
              className="inline-flex min-h-[44px] md:min-h-[36px] items-center gap-1.5 rounded-[4px] border border-cou-border bg-white px-3 py-1.5 text-xs font-semibold text-cou-text-main hover:bg-cou-bg-page disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <Upload className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{buttonLabel}</span>
            </button>
          </div>
        )}
      </div>

      {hint && (
        <p id={hintId} className="mt-1 text-xs text-cou-text-muted">
          {hint}
        </p>
      )}
      {error && (
        <p id={errorId} className="mt-1 text-xs text-cou-red">
          {error}
        </p>
      )}
    </div>
  );
}

export const FormField = Object.assign(FormFieldWrapper, {
  TextInput,
  PasswordInput,
  TextArea,
  Select,
  Checkbox,
  RadioGroup,
  DateInput,
  FileInput,
});
