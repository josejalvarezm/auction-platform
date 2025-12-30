/**
 * Saga Status - represents the payment saga lifecycle
 */
export type SagaStatus =
  | 'started'
  | 'capturing_funds'
  | 'transferring_to_seller'
  | 'updating_auction'
  | 'notifying_parties'
  | 'completed'
  | 'failed'
  | 'compensating'; // Rolling back

/**
 * Saga Step Status
 */
export type SagaStepStatus = 'pending' | 'in_progress' | 'completed' | 'failed' | 'compensated';

/**
 * Saga Step - individual step in the payment saga
 */
export interface SagaStep {
  name: string;
  status: SagaStepStatus;
  startedAt: Date | null;
  completedAt: Date | null;
  error: string | null;
}

/**
 * Payment Saga State - full state managed by PaymentSagaActor
 */
export interface SagaState {
  id: string;
  auctionId: string;
  status: SagaStatus;
  winnerId: string;
  winnerName: string;
  sellerId: string;
  sellerName: string;
  amount: number; // In cents
  steps: SagaStep[];
  createdAt: Date;
  completedAt: Date | null;
  error: string | null;
}

/**
 * Payment Provider - transaction result
 */
export interface PaymentResult {
  success: boolean;
  transactionId?: string;
  error?: string;
}

/**
 * Refund Result
 */
export interface RefundResult {
  success: boolean;
  refundId?: string;
  error?: string;
}

/**
 * Braintree Client Token Response
 */
export interface ClientTokenResponse {
  clientToken: string;
}

/**
 * Payment Provider Interface
 */
export interface IPaymentProvider {
  generateClientToken(customerId?: string): Promise<string>;
  createTransaction(amount: number, paymentNonce: string): Promise<PaymentResult>;
  refund(transactionId: string, amount?: number): Promise<RefundResult>;
}
