import { AlertCircle } from 'lucide-react';
import { formatFirestoreErrorMessage } from '../lib/firestoreErrors';
import { Button } from './Button';

export function ErrorState({
  message,
  onRetry,
}: {
  message: string;
  onRetry?: () => void;
}) {
  const displayMessage = formatFirestoreErrorMessage(new Error(message), message);
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center justify-between gap-3 rounded-[4px] border border-[#FECACA] bg-cou-red-light px-4 py-3 text-sm text-cou-red"
    >
      <div className="flex items-center gap-2">
        <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span className="font-medium">{displayMessage}</span>
      </div>
      {onRetry && (
        <Button variant="secondary" onClick={onRetry} className="min-h-[34px] px-3 py-1 text-xs">
          Retry
        </Button>
      )}
    </div>
  );
}
