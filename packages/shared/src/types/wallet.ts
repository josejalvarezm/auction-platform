/**
 * Hold Status - represents the state of a fund hold
 */
export type HoldStatus = 'active' | 'released' | 'captured';

/**
 * Transaction Type - all possible wallet transaction types
 */
export type TransactionType =
  | 'deposit'
  | 'withdrawal'
  | 'hold'
  | 'release'
  | 'capture'
  | 'transfer_in'
  | 'transfer_out';

/**
 * Hold - funds reserved for an active bid
 */
export interface Hold {
  id: string;
  auctionId: string;
  amount: number; // In cents
  createdAt: Date;
  status: HoldStatus;
}

/**
 * Transaction - wallet transaction record
 */
export interface Transaction {
  id: string;
  type: TransactionType;
  amount: number; // In cents
  reference: string;
  description: string;
  timestamp: Date;
}

/**
 * Wallet State - full state managed by WalletActor
 */
export interface WalletState {
  userId: string;
  balance: number; // Total balance in cents
  holds: Record<string, Hold>; // auctionId → Hold
  transactions: Transaction[];
}

/**
 * Wallet Summary - for display
 */
export interface WalletSummary {
  balance: number;
  availableBalance: number;
  totalHeld: number;
  holdCount: number;
}

/**
 * Deposit Input
 */
export interface DepositInput {
  amount: number;
  paymentNonce: string;
}

/**
 * Deposit Result
 */
export interface DepositResult {
  success: boolean;
  transactionId?: string;
  newBalance?: number;
  error?: string;
}

/**
 * Hold Funds Input
 */
export interface HoldFundsInput {
  auctionId: string;
  amount: number;
}

/**
 * Hold Result
 */
export interface HoldResult {
  success: boolean;
  holdId?: string;
  error?: string;
}
