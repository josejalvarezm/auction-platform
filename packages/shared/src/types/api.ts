/**
 * API Response wrapper
 */
export interface ApiResponse<T> {
  success: boolean;
  data?: T;
  error?: ApiError;
}

/**
 * API Error
 */
export interface ApiError {
  code: string;
  message: string;
  details?: Record<string, unknown>;
}

/**
 * Pagination Input
 */
export interface PaginationInput {
  page?: number;
  limit?: number;
}

/**
 * Paginated Response
 */
export interface PaginatedResponse<T> {
  items: T[];
  total: number;
  page: number;
  limit: number;
  hasMore: boolean;
}

/**
 * Error Codes
 */
export const ErrorCodes = {
  // Auth errors
  INVALID_CREDENTIALS: 'INVALID_CREDENTIALS',
  TOKEN_EXPIRED: 'TOKEN_EXPIRED',
  UNAUTHORIZED: 'UNAUTHORIZED',

  // Auction errors
  AUCTION_NOT_FOUND: 'AUCTION_NOT_FOUND',
  AUCTION_NOT_ACTIVE: 'AUCTION_NOT_ACTIVE',
  BID_TOO_LOW: 'BID_TOO_LOW',
  CANNOT_BID_OWN_AUCTION: 'CANNOT_BID_OWN_AUCTION',
  AUCTION_ENDED: 'AUCTION_ENDED',

  // Wallet errors
  INSUFFICIENT_BALANCE: 'INSUFFICIENT_BALANCE',
  HOLD_NOT_FOUND: 'HOLD_NOT_FOUND',
  DEPOSIT_FAILED: 'DEPOSIT_FAILED',

  // General errors
  VALIDATION_ERROR: 'VALIDATION_ERROR',
  INTERNAL_ERROR: 'INTERNAL_ERROR',
  NOT_FOUND: 'NOT_FOUND',
} as const;

export type ErrorCode = (typeof ErrorCodes)[keyof typeof ErrorCodes];
