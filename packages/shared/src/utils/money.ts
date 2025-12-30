/**
 * Money utilities - all amounts are stored as integers (cents/pence)
 */

/**
 * Convert pounds to pence
 */
export function toPence(pounds: number): number {
  return Math.round(pounds * 100);
}

/**
 * Convert pence to pounds
 */
export function toPounds(pence: number): number {
  return pence / 100;
}

/**
 * Format pence as currency string (£X.XX)
 */
export function formatCurrency(pence: number): string {
  return new Intl.NumberFormat('en-GB', {
    style: 'currency',
    currency: 'GBP',
  }).format(toPounds(pence));
}

/**
 * Format pence as compact currency (£1.2K, £5M)
 */
export function formatCurrencyCompact(pence: number): string {
  return new Intl.NumberFormat('en-GB', {
    style: 'currency',
    currency: 'GBP',
    notation: 'compact',
  }).format(toPounds(pence));
}

/**
 * Parse currency string to pence
 */
export function parseCurrency(value: string): number {
  // Remove currency symbol and whitespace
  const cleaned = value.replace(/[£$€,\s]/g, '');
  const parsed = parseFloat(cleaned);
  
  if (isNaN(parsed)) {
    throw new Error(`Invalid currency value: ${value}`);
  }
  
  return toPence(parsed);
}

/**
 * Calculate minimum next bid (current + minimum increment)
 */
export function calculateMinimumBid(currentBid: number, minimumIncrement: number = 100): number {
  return currentBid + minimumIncrement;
}

/**
 * Calculate platform fee (percentage of sale price)
 */
export function calculatePlatformFee(salePrice: number, feePercentage: number = 0): number {
  return Math.round(salePrice * (feePercentage / 100));
}

/**
 * Calculate seller payout after fees
 */
export function calculateSellerPayout(salePrice: number, feePercentage: number = 0): number {
  return salePrice - calculatePlatformFee(salePrice, feePercentage);
}
