import type { AdmissionCycle, ApplicationStatus, Payment } from './types';

export const PAYMENT_CURRENCY = 'BDT' as const;

export const INVOICE_NO_PREFIX = 'INV';
export const GATEWAY_TXN_PREFIX = 'TXN';
export const MANUAL_TXN_PREFIX = 'MAN';
export const MANUAL_PAYMENT_METHOD = 'MANUAL';

export const MIN_ADMIN_PAYMENT_REASON_LENGTH = 10;
export const PAYMENT_PROCESSING_DELAY_MS = 2000;

export const SIMULATED_PAYMENT_METHODS = [
  'Mobile Banking (simulated)',
  'Card (simulated)',
  'Bank (simulated)',
] as const;

export type SimulatedPaymentMethod = (typeof SIMULATED_PAYMENT_METHODS)[number];

export const PAYMENT_ALLOWED_STATUSES: ReadonlyArray<ApplicationStatus> = [
  'DOCUMENTS_VERIFIED',
  'PAYMENT_PENDING',
  'PAYMENT_FAILED',
];

export const PAYMENT_LOCKED_STATUSES: ReadonlyArray<ApplicationStatus> = [
  'CONFIRMED',
  'ADMIT_CARD_ISSUED',
  'SEAT_ASSIGNED',
  'RESULT_PUBLISHED',
];

export function formatCurrencyBDT(amount: number): string {
  const safeAmount = Number.isFinite(amount) ? amount : 0;
  return `${PAYMENT_CURRENCY} ${safeAmount.toLocaleString('en-US')}`;
}

export function generateInvoiceNo(
  existingPayments: Payment[],
  cycle?: AdmissionCycle | null
): string {
  const yearMatch =
    cycle?.applicationStart.match(/^(\d{4})/) ?? cycle?.academicYear.match(/^(\d{4})/);
  const year = yearMatch ? yearMatch[1] : String(new Date().getFullYear());
  const prefix = `${INVOICE_NO_PREFIX}-${year}-`;

  let maxSeq = 0;
  const used = new Set<string>();

  for (const payment of existingPayments) {
    if (!payment.invoiceNo) continue;
    used.add(payment.invoiceNo);
    if (payment.invoiceNo.startsWith(prefix)) {
      const parsed = Number.parseInt(payment.invoiceNo.slice(prefix.length), 10);
      if (!Number.isNaN(parsed) && parsed > maxSeq) {
        maxSeq = parsed;
      }
    }
  }

  let seq = maxSeq + 1;
  let candidate = `${prefix}${String(seq).padStart(6, '0')}`;
  while (used.has(candidate)) {
    seq += 1;
    candidate = `${prefix}${String(seq).padStart(6, '0')}`;
  }
  return candidate;
}

export function generateGatewayTransactionId(): string {
  const rand = Math.random().toString(36).slice(2, 8).toUpperCase();
  return `${GATEWAY_TXN_PREFIX}-${Date.now()}-${rand}`;
}

export function generateManualTransactionId(): string {
  const rand = Math.random().toString(36).slice(2, 8).toUpperCase();
  return `${MANUAL_TXN_PREFIX}-${Date.now()}-${rand}`;
}

export function isSimulatedPaymentMethod(method: string): boolean {
  return (SIMULATED_PAYMENT_METHODS as ReadonlyArray<string>).includes(method);
}
