import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { AlertCircle, AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';
import { formatFirestoreErrorMessage } from '../lib/firestoreErrors';

export type ToastType = 'success' | 'error' | 'warning' | 'info';

export interface ToastInput {
  type?: ToastType;
  title?: string;
  message: string;
  durationMs?: number;
}

interface ToastItem {
  id: string;
  type: ToastType;
  title?: string;
  message: string;
}

interface ToastContextValue {
  showToast: (input: ToastInput) => string;
  success: (message: string, title?: string) => string;
  error: (message: string, title?: string) => string;
  warning: (message: string, title?: string) => string;
  info: (message: string, title?: string) => string;
  dismissToast: (id: string) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

const TOAST_STYLES: Record<
  ToastType,
  { container: string; icon: React.ComponentType<{ className?: string }> }
> = {
  success: {
    container: 'border-[#BBF7D0] bg-cou-green-light text-cou-green-dark',
    icon: CheckCircle2,
  },
  error: {
    container: 'border-[#FECACA] bg-cou-red-light text-cou-red',
    icon: AlertCircle,
  },
  warning: {
    container: 'border-[#FDE68A] bg-cou-amber-light text-[#92400E]',
    icon: AlertTriangle,
  },
  info: {
    container: 'border-[#BAE6FD] bg-cou-blue-light text-cou-blue-dark',
    icon: Info,
  },
};

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const timersRef = useRef<Map<string, number>>(new Map());

  const dismissToast = useCallback((id: string) => {
    const timer = timersRef.current.get(id);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      timersRef.current.delete(id);
    }
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      timers.forEach((timerId) => window.clearTimeout(timerId));
      timers.clear();
    };
  }, []);

  const showToast = useCallback(
    ({ type = 'info', title, message, durationMs = 5000 }: ToastInput) => {
      const id = `toast_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const formattedMessage =
        type === 'error' ? formatFirestoreErrorMessage(new Error(message), message) : message;
      setToasts((prev) => [...prev, { id, type, title, message: formattedMessage }]);

      if (durationMs > 0) {
        const timerId = window.setTimeout(() => {
          dismissToast(id);
        }, durationMs);
        timersRef.current.set(id, timerId);
      }
      return id;
    },
    [dismissToast]
  );

  const success = useCallback(
    (message: string, title?: string) => showToast({ type: 'success', message, title }),
    [showToast]
  );
  const error = useCallback(
    (message: string, title?: string) => showToast({ type: 'error', message, title }),
    [showToast]
  );
  const warning = useCallback(
    (message: string, title?: string) => showToast({ type: 'warning', message, title }),
    [showToast]
  );
  const info = useCallback(
    (message: string, title?: string) => showToast({ type: 'info', message, title }),
    [showToast]
  );

  const politeToasts = toasts.filter((t) => t.type !== 'error');
  const assertiveToasts = toasts.filter((t) => t.type === 'error');

  const renderToast = (item: ToastItem) => {
    const style = TOAST_STYLES[item.type];
    const Icon = style.icon;
    return (
      <div
        key={item.id}
        role={item.type === 'error' ? 'alert' : 'status'}
        className={`pointer-events-auto flex items-start justify-between gap-3 rounded-[4px] border px-3.5 py-3 text-sm shadow-md transition-opacity duration-150 motion-reduce:transition-none ${style.container}`}
      >
        <div className="flex min-w-0 items-start gap-2.5">
          <Icon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <div className="min-w-0">
            {item.title && <p className="font-semibold">{item.title}</p>}
            <p className="text-sm">{item.message}</p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => dismissToast(item.id)}
          aria-label="Close notification"
          className="inline-flex min-h-[44px] min-w-[44px] md:min-h-[28px] md:min-w-[28px] shrink-0 items-center justify-center rounded-[4px] opacity-80 hover:opacity-100"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
    );
  };

  return (
    <ToastContext.Provider
      value={{ showToast, success, error, warning, info, dismissToast }}
    >
      {children}

      <div className="pointer-events-none fixed bottom-3 left-3 right-3 z-50 flex flex-col gap-2 md:bottom-auto md:left-auto md:top-4 md:right-4 md:w-96">
        <div aria-live="assertive" aria-atomic="true" className="flex flex-col gap-2">
          {assertiveToasts.map(renderToast)}
        </div>
        <div aria-live="polite" aria-atomic="true" className="flex flex-col gap-2">
          {politeToasts.map(renderToast)}
        </div>
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    throw new Error('useToast must be used within a ToastProvider');
  }
  return ctx;
}
