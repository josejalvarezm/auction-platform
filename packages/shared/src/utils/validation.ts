import type { CreateAuctionInput, PlaceBidInput } from '../types/auction';
import type { RegisterInput, LoginInput } from '../types/user';
import type { DepositInput } from '../types/wallet';

/**
 * Validation Result
 */
export interface ValidationResult {
  valid: boolean;
  errors: string[];
}

/**
 * Email validation regex
 */
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Validate email format
 */
export function isValidEmail(email: string): boolean {
  return EMAIL_REGEX.test(email);
}

/**
 * Validate password strength
 * - Minimum 8 characters
 */
export function isValidPassword(password: string): boolean {
  return password.length >= 8;
}

/**
 * Validate Register Input
 */
export function validateRegisterInput(input: RegisterInput): ValidationResult {
  const errors: string[] = [];

  if (!input.email || !isValidEmail(input.email)) {
    errors.push('Valid email is required');
  }

  if (!input.password || !isValidPassword(input.password)) {
    errors.push('Password must be at least 8 characters');
  }

  if (!input.displayName || input.displayName.trim().length < 2) {
    errors.push('Display name must be at least 2 characters');
  }

  return { valid: errors.length === 0, errors };
}

/**
 * Validate Login Input
 */
export function validateLoginInput(input: LoginInput): ValidationResult {
  const errors: string[] = [];

  if (!input.email || !isValidEmail(input.email)) {
    errors.push('Valid email is required');
  }

  if (!input.password) {
    errors.push('Password is required');
  }

  return { valid: errors.length === 0, errors };
}

/**
 * Validate Create Auction Input
 */
export function validateCreateAuctionInput(input: CreateAuctionInput): ValidationResult {
  const errors: string[] = [];

  if (!input.title || input.title.trim().length < 3) {
    errors.push('Title must be at least 3 characters');
  }

  if (!input.description || input.description.trim().length < 10) {
    errors.push('Description must be at least 10 characters');
  }

  if (!input.startingPrice || input.startingPrice < 100) {
    errors.push('Starting price must be at least £1.00');
  }

  if (input.reservePrice !== undefined && input.reservePrice < input.startingPrice) {
    errors.push('Reserve price must be higher than starting price');
  }

  const now = new Date();
  if (!input.startTime || new Date(input.startTime) < now) {
    errors.push('Start time must be in the future');
  }

  if (!input.endTime || new Date(input.endTime) <= new Date(input.startTime)) {
    errors.push('End time must be after start time');
  }

  // Minimum auction duration: 1 hour
  const durationMs = new Date(input.endTime).getTime() - new Date(input.startTime).getTime();
  if (durationMs < 60 * 60 * 1000) {
    errors.push('Auction must last at least 1 hour');
  }

  return { valid: errors.length === 0, errors };
}

/**
 * Validate Place Bid Input
 */
export function validatePlaceBidInput(input: PlaceBidInput, currentBidAmount: number): ValidationResult {
  const errors: string[] = [];

  if (!input.auctionId) {
    errors.push('Auction ID is required');
  }

  if (!input.amount || input.amount <= 0) {
    errors.push('Bid amount must be positive');
  }

  if (input.amount <= currentBidAmount) {
    errors.push(`Bid must be higher than current bid of ${formatMoney(currentBidAmount)}`);
  }

  // Minimum bid increment: £1.00
  const minIncrement = 100;
  if (input.amount - currentBidAmount < minIncrement) {
    errors.push('Minimum bid increment is £1.00');
  }

  return { valid: errors.length === 0, errors };
}

/**
 * Validate Deposit Input
 */
export function validateDepositInput(input: DepositInput): ValidationResult {
  const errors: string[] = [];

  if (!input.amount || input.amount < 100) {
    errors.push('Minimum deposit is £1.00');
  }

  if (input.amount > 1000000) {
    errors.push('Maximum deposit is £10,000.00');
  }

  if (!input.paymentNonce) {
    errors.push('Payment nonce is required');
  }

  return { valid: errors.length === 0, errors };
}

/**
 * Format money for error messages
 */
function formatMoney(cents: number): string {
  return `£${(cents / 100).toFixed(2)}`;
}
