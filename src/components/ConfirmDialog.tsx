import React, { useEffect, useState } from 'react';
import { Button } from './Button';
import { TextArea } from './FormField';
import { Modal } from './Modal';

interface ConfirmDialogProps {
  open: boolean;
  onClose: () => void;
  onConfirm: (reason?: string) => void | Promise<void>;
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  variant?: 'primary' | 'danger';
  requireReason?: boolean;
  showReason?: boolean;
  minReasonLength?: number;
  reasonLabel?: string;
  reasonPlaceholder?: string;
  loading?: boolean;
  children?: React.ReactNode;
}

export function ConfirmDialog({
  open,
  onClose,
  onConfirm,
  title,
  message,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  variant = 'primary',
  requireReason = false,
  showReason = false,
  minReasonLength = 1,
  reasonLabel = 'Reason',
  reasonPlaceholder = 'Enter a brief reason for this action...',
  loading = false,
  children,
}: ConfirmDialogProps) {
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState<string | undefined>(undefined);
  const displayReasonField = requireReason || showReason;

  useEffect(() => {
    if (!open) {
      setReason('');
      setReasonError(undefined);
    }
  }, [open]);

  const handleConfirm = async () => {
    const trimmed = reason.trim();
    if (requireReason) {
      if (!trimmed) {
        setReasonError('A reason is required to proceed.');
        return;
      }
      if (trimmed.length < minReasonLength) {
        setReasonError(`Please enter at least ${minReasonLength} characters.`);
        return;
      }
      await onConfirm(trimmed);
      return;
    }
    await onConfirm(displayReasonField ? trimmed : undefined);
  };

  return (
    <Modal
      open={open}
      onClose={loading ? () => {} : onClose}
      closeOnBackdrop={!loading}
      closeOnEscape={!loading}
      title={title}
      size="sm"
      footer={
        <>
          <Button
            type="button"
            variant="secondary"
            disabled={loading}
            onClick={onClose}
            className="w-full sm:w-auto"
          >
            {cancelLabel}
          </Button>
          <Button
            type="button"
            variant={variant === 'danger' ? 'danger' : 'primary'}
            loading={loading}
            onClick={() => void handleConfirm()}
            className="w-full sm:w-auto"
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <p className="text-sm leading-relaxed text-cou-text-muted">{message}</p>

        {children}

        {displayReasonField && (
          <TextArea
            label={reasonLabel}
            required={requireReason}
            value={reason}
            onChange={(e) => {
              setReason(e.target.value);
              if (reasonError) setReasonError(undefined);
            }}
            error={reasonError}
            placeholder={reasonPlaceholder}
            disabled={loading}
          />
        )}
      </div>
    </Modal>
  );
}
