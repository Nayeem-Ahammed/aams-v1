import type {
  ApplicationStatus,
  CycleStatus,
  DocumentVerificationStatus,
  PaymentStatus,
} from '../data/types';

type SupportedStatus =
  | ApplicationStatus
  | CycleStatus
  | PaymentStatus
  | DocumentVerificationStatus
  | string;

const STATUS_META: Record<string, { label: string; toneClass: string }> = {
  // ApplicationStatus
  DRAFT: {
    label: 'Draft',
    toneClass: 'border-cou-border bg-cou-bg-page text-cou-text-muted',
  },
  SUBMITTED: {
    label: 'Submitted',
    toneClass: 'border-[#BAE6FD] bg-cou-blue-light text-cou-blue-dark',
  },
  DOC_EXCEPTION: {
    label: 'Document Exception',
    toneClass: 'border-[#FDE68A] bg-cou-amber-light text-cou-amber',
  },
  DOCUMENTS_REJECTED: {
    label: 'Documents Rejected',
    toneClass: 'border-[#FECACA] bg-cou-red-light text-cou-red',
  },
  DOCUMENTS_VERIFIED: {
    label: 'Documents Verified',
    toneClass: 'border-[#BBF7D0] bg-cou-green-light text-cou-green-dark',
  },
  PAYMENT_PENDING: {
    label: 'Payment Pending',
    toneClass: 'border-[#FDE68A] bg-cou-amber-light text-cou-amber',
  },
  PAYMENT_FAILED: {
    label: 'Payment Failed',
    toneClass: 'border-[#FECACA] bg-cou-red-light text-cou-red',
  },
  CONFIRMED: {
    label: 'Confirmed',
    toneClass: 'border-[#BBF7D0] bg-cou-green-light text-cou-green-dark',
  },
  ADMIT_CARD_ISSUED: {
    label: 'Admit Card Issued',
    toneClass: 'border-[#BBF7D0] bg-cou-green-light text-cou-green-dark',
  },
  SEAT_ASSIGNED: {
    label: 'Seat Assigned',
    toneClass: 'border-[#BBF7D0] bg-cou-green-light text-cou-green-dark',
  },
  RESULT_PUBLISHED: {
    label: 'Result Published',
    toneClass: 'border-[#BAE6FD] bg-cou-blue-light text-cou-blue-dark',
  },
  // CycleStatus
  UPCOMING: {
    label: 'Upcoming',
    toneClass: 'border-cou-border bg-cou-bg-page text-cou-text-muted',
  },
  OPEN: {
    label: 'Open',
    toneClass: 'border-[#BBF7D0] bg-cou-green-light text-cou-green-dark',
  },
  CLOSED: {
    label: 'Closed',
    toneClass: 'border-cou-border bg-cou-bg-page text-cou-text-muted',
  },
  // PaymentStatus
  PENDING: {
    label: 'Pending',
    toneClass: 'border-[#FDE68A] bg-cou-amber-light text-cou-amber',
  },
  PAID: {
    label: 'Paid',
    toneClass: 'border-[#BBF7D0] bg-cou-green-light text-cou-green-dark',
  },
  FAILED: {
    label: 'Failed',
    toneClass: 'border-[#FECACA] bg-cou-red-light text-cou-red',
  },
  // DocumentVerificationStatus
  MISSING: {
    label: 'Missing',
    toneClass: 'border-cou-border bg-cou-bg-page text-cou-text-muted',
  },
  VERIFIED: {
    label: 'Verified',
    toneClass: 'border-[#BBF7D0] bg-cou-green-light text-cou-green-dark',
  },
  EXCEPTION: {
    label: 'Exception',
    toneClass: 'border-[#FDE68A] bg-cou-amber-light text-cou-amber',
  },
  REJECTED: {
    label: 'Rejected',
    toneClass: 'border-[#FECACA] bg-cou-red-light text-cou-red',
  },
  // EligibilityStatus
  ELIGIBLE: {
    label: 'Eligible',
    toneClass: 'border-[#BBF7D0] bg-cou-green-light text-cou-green-dark',
  },
  INELIGIBLE: {
    label: 'Ineligible',
    toneClass: 'border-[#FECACA] bg-cou-red-light text-cou-red',
  },
  // Seat Allocation & Room Statuses
  NOT_ALLOCATED: {
    label: 'Not allocated',
    toneClass: 'border-cou-border bg-cou-bg-page text-cou-text-muted',
  },
  ALLOCATED: {
    label: 'Allocated',
    toneClass: 'border-[#FDE68A] bg-cou-amber-light text-cou-amber',
  },
  PUBLISHED: {
    label: 'Published',
    toneClass: 'border-[#BBF7D0] bg-cou-green-light text-cou-green-dark',
  },
  ACTIVE: {
    label: 'Active',
    toneClass: 'border-[#BBF7D0] bg-cou-green-light text-cou-green-dark',
  },
  INACTIVE: {
    label: 'Inactive',
    toneClass: 'border-cou-border bg-cou-bg-page text-cou-text-muted',
  },
  // Result, Marks & Notice Statuses (M5)
  PASS: {
    label: 'Pass',
    toneClass: 'border-[#BBF7D0] bg-cou-green-light text-cou-green-dark',
  },
  FAIL: {
    label: 'Fail',
    toneClass: 'border-[#FECACA] bg-cou-red-light text-cou-red',
  },
  ABSENT: {
    label: 'Absent',
    toneClass: 'border-cou-border bg-cou-bg-page text-cou-text-muted',
  },
  ENTERED: {
    label: 'Entered',
    toneClass: 'border-[#BBF7D0] bg-cou-green-light text-cou-green-dark',
  },
  OUTDATED: {
    label: 'Outdated',
    toneClass: 'border-[#FDE68A] bg-cou-amber-light text-cou-amber',
  },
  UNPUBLISHED: {
    label: 'Unpublished',
    toneClass: 'border-cou-border bg-cou-bg-page text-cou-text-muted',
  },
  ARCHIVED: {
    label: 'Archived',
    toneClass: 'border-cou-border bg-cou-bg-page text-cou-text-muted',
  },
  MANUAL_REVIEW_REQUIRED: {
    label: 'Tie - Manual Review Required',
    toneClass: 'border-[#FDE68A] bg-cou-amber-light text-cou-amber',
  },
  RESOLVED_BY_ADMIN: {
    label: 'Tie Resolved',
    toneClass: 'border-[#BAE6FD] bg-cou-blue-light text-cou-blue-dark',
  },
  VALID: {
    label: 'Valid',
    toneClass: 'border-[#BBF7D0] bg-cou-green-light text-cou-green-dark',
  },
  INVALID: {
    label: 'Invalid',
    toneClass: 'border-[#FECACA] bg-cou-red-light text-cou-red',
  },
  DUPLICATE: {
    label: 'Duplicate',
    toneClass: 'border-[#FDE68A] bg-cou-amber-light text-cou-amber',
  },
};

export function getStatusLabel(status: SupportedStatus): string {
  return STATUS_META[status]?.label ?? status.replace(/_/g, ' ');
}

export function StatusBadge({
  status,
  className = '',
}: {
  status: SupportedStatus;
  className?: string;
}) {
  const meta = STATUS_META[status] ?? {
    label: getStatusLabel(status),
    toneClass: 'border-cou-border bg-cou-bg-page text-cou-text-muted',
  };

  return (
    <span
      className={`inline-flex items-center rounded-[4px] border px-2 py-0.5 text-xs font-semibold whitespace-nowrap ${meta.toneClass} ${className}`}
    >
      {meta.label}
    </span>
  );
}
