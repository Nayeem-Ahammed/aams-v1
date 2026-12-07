// SIMULATED payment gateway. State this clearly in the final report.
// Replace this adapter with real payment gateway SDK integration (e.g., SSLCommerz / bKash / Nagad) in Phase 2.

import { generateGatewayTransactionId } from '../data/paymentRules';

export type SimulatedGatewayOutcome = 'SUCCESS' | 'FAILURE';

export interface GatewayInitiateRequest {
  invoiceNo: string;
  amount: number;
  currency: 'BDT';
  method: string;
  outcome: SimulatedGatewayOutcome;
}

export interface GatewayInitiateResponse {
  gatewaySessionId: string;
  invoiceNo: string;
  transactionId: string;
  amount: number;
  currency: 'BDT';
  method: string;
  outcome: SimulatedGatewayOutcome;
}

export interface GatewayVerifyRequest {
  gatewaySessionId: string;
  transactionId: string;
  outcome: SimulatedGatewayOutcome;
}

export interface GatewayVerifyResponse {
  verified: boolean;
  status: 'PAID' | 'FAILED';
  transactionId: string;
  failureReason?: string;
}

export interface PaymentGatewayAdapter {
  initiate(request: GatewayInitiateRequest): Promise<GatewayInitiateResponse>;
  verify(request: GatewayVerifyRequest): Promise<GatewayVerifyResponse>;
}

export const simulatedPaymentGateway: PaymentGatewayAdapter = {
  async initiate(request: GatewayInitiateRequest): Promise<GatewayInitiateResponse> {
    return {
      gatewaySessionId: `gw_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      invoiceNo: request.invoiceNo,
      transactionId: generateGatewayTransactionId(),
      amount: request.amount,
      currency: request.currency,
      method: request.method,
      outcome: request.outcome,
    };
  },

  async verify(request: GatewayVerifyRequest): Promise<GatewayVerifyResponse> {
    if (request.outcome === 'SUCCESS') {
      return {
        verified: true,
        status: 'PAID',
        transactionId: request.transactionId,
      };
    }
    return {
      verified: false,
      status: 'FAILED',
      transactionId: request.transactionId,
      failureReason:
        'Simulated gateway declined the payment. Please retry or select another payment method.',
    };
  },
};
