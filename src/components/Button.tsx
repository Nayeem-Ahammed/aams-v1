import React from 'react';
import { Loader2 } from 'lucide-react';

export type ButtonVariant =
  | 'primary'
  | 'primary-blue'
  | 'unit'
  | 'unit-outline'
  | 'apply'
  | 'apply-green'
  | 'secondary'
  | 'danger'
  | 'ghost';

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  active?: boolean;
  loading?: boolean;
}

export function Button({
  variant = 'primary',
  active = false,
  loading = false,
  disabled = false,
  className = '',
  children,
  ...rest
}: ButtonProps) {
  const base =
    'inline-flex min-h-[44px] md:min-h-[40px] items-center justify-center gap-2 rounded-[4px] px-4 py-2 text-sm font-semibold whitespace-nowrap shrink-0 transition-colors disabled:cursor-not-allowed disabled:opacity-55';

  const variantClasses: Record<ButtonVariant, string> = {
    primary: 'bg-cou-blue text-white hover:bg-cou-blue-dark',
    'primary-blue': 'bg-cou-blue text-white hover:bg-cou-blue-dark',
    unit: `cou-unit-btn ${active ? 'active' : ''}`,
    'unit-outline': `cou-unit-btn ${active ? 'active' : ''}`,
    apply: 'cou-apply-btn',
    'apply-green': 'cou-apply-btn',
    secondary: 'border border-cou-border bg-white text-cou-text-main hover:bg-cou-bg-page',
    danger: 'bg-cou-red text-white hover:bg-[#B91C1C]',
    ghost: 'bg-transparent text-cou-text-main hover:bg-cou-bg-page',
  };

  const isDisabled = disabled || loading;

  return (
    <button
      disabled={isDisabled}
      aria-busy={loading || undefined}
      className={`${base} ${variantClasses[variant]} ${className}`}
      {...rest}
    >
      {loading && (
        <Loader2
          className="h-4 w-4 shrink-0 animate-spin motion-reduce:animate-none"
          aria-hidden="true"
        />
      )}
      {children}
    </button>
  );
}
