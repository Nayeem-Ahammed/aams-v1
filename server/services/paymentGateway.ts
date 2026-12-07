// SIMULATED payment gateway. State this clearly in the final report.
import crypto from 'node:crypto';
import { generateGatewayTransactionId } from '../../src/data/paymentRules.ts';
import type { AppEnv } from '../config/env.ts';

export type ServerGatewayOutcome = 'SUCCESS' | 'FAILURE';

export interface ServerGatewayInitiateRequest {
  invoiceNo: string;
  amount: number;
  currency: 'BDT';
  method: string;
  outcome?: ServerGatewayOutcome;
}

export interface ServerGatewayInitiateResponse {
  gatewaySessionId: string;
  invoiceNo: string;
  transactionId: string;
  amount: number;
  currency: 'BDT';
  method: string;
  outcome: ServerGatewayOutcome;
}

export interface ServerGatewayVerifyRequest {
  gatewaySessionId: string;
  transactionId: string;
  outcome: ServerGatewayOutcome;
}

export interface ServerGatewayVerifyResponse {
  verified: boolean;
  status: 'PAID' | 'FAILED';
  transactionId: string;
  failureReason?: string;
}

export interface ServerPaymentGatewayAdapter {
  initiate(
    request: ServerGatewayInitiateRequest,
    appEnv: AppEnv
  ): Promise<ServerGatewayInitiateResponse>;
  verify(
    request: ServerGatewayVerifyRequest,
    appEnv: AppEnv
  ): Promise<ServerGatewayVerifyResponse>;
}

export function resolveEffectiveGatewayOutcome(
  requestedOutcome: ServerGatewayOutcome | undefined,
  appEnv: AppEnv
): ServerGatewayOutcome {
  // In production, client-supplied simulator outcome is ignored and gateway always approves.
  if (appEnv.NODE_ENV === 'production') {
    return 'SUCCESS';
  }
  return requestedOutcome === 'FAILURE' ? 'FAILURE' : 'SUCCESS';
}

export const serverPaymentGateway: ServerPaymentGatewayAdapter = {
  async initiate(
    request: ServerGatewayInitiateRequest,
    appEnv: AppEnv
  ): Promise<ServerGatewayInitiateResponse> {
    const effectiveOutcome = resolveEffectiveGatewayOutcome(request.outcome, appEnv);
    return {
      gatewaySessionId: `gw_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`,
      invoiceNo: request.invoiceNo,
      transactionId: generateGatewayTransactionId(),
      amount: request.amount,
      currency: request.currency,
      method: request.method,
      outcome: effectiveOutcome,
    };
  },

  async verify(
    request: ServerGatewayVerifyRequest,
    appEnv: AppEnv
  ): Promise<ServerGatewayVerifyResponse> {
    const effectiveOutcome = resolveEffectiveGatewayOutcome(request.outcome, appEnv);
    if (effectiveOutcome === 'SUCCESS') {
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
