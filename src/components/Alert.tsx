import React from 'react';
import { AlertCircle, AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';

import { formatFirestoreErrorMessage } from '../lib/firestoreErrors';

export type AlertVariant = 'info' | 'success' | 'warning' | 'error';

interface AlertProps {
  variant?: AlertVariant;
  title?: string;
  message?: string;
  children?: React.ReactNode;
  onDismiss?: () => void;
  className?: string;
}

const ALERT_STYLES: Record<
  AlertVariant,
  { container: string; icon: React.ComponentType<{ className?: string }> }
> = {
  info: {
    container: 'border-[#BAE6FD] bg-cou-blue-light text-cou-blue-dark',
    icon: Info,
  },
  success: {
    container: 'border-[#BBF7D0] bg-cou-green-light text-cou-green-dark',
    icon: CheckCircle2,
  },
  warning: {
    container: 'border-[#FDE68A] bg-cou-amber-light text-[#92400E]',
    icon: AlertTriangle,
  },
  error: {
    container: 'border-[#FECACA] bg-cou-red-light text-cou-red',
    icon: AlertCircle,
  },
};

export function Alert({
  variant = 'info',
  title,
  message,
  children,
  onDismiss,
  className = '',
}: AlertProps) {
  const style = ALERT_STYLES[variant];
  const Icon = style.icon;
  const displayMessage =
    message && variant === 'error'
      ? formatFirestoreErrorMessage(new Error(message), message)
      : message;

  return (
    <div
      role={variant === 'error' ? 'alert' : 'status'}
      className={`flex items-start justify-between gap-3 rounded-[4px] border px-3.5 py-2.5 text-sm ${style.container} ${className}`}
    >
      <div className="flex min-w-0 items-start gap-2.5">
        <Icon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <div className="min-w-0 space-y-0.5">
          {title && <p className="font-semibold">{title}</p>}
          {displayMessage && <p>{displayMessage}</p>}
          {children}
        </div>
      </div>

      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss alert"
          className="inline-flex min-h-[44px] min-w-[44px] md:min-h-[28px] md:min-w-[28px] shrink-0 items-center justify-center rounded-[4px] opacity-80 hover:opacity-100"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      )}
    </div>
  );
}
