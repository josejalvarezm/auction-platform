import { describe, it, expect } from 'vitest';
import {
  toPence,
  toPounds,
  formatCurrency,
  formatCurrencyCompact,
  parseCurrency,
  calculateMinimumBid,
  calculatePlatformFee,
  calculateSellerPayout,
} from './money';

describe('Money Utilities', () => {
  describe('toPence', () => {
    it('converts whole pounds to pence', () => {
      expect(toPence(1)).toBe(100);
      expect(toPence(10)).toBe(1000);
      expect(toPence(100)).toBe(10000);
    });

    it('converts decimal pounds to pence', () => {
      expect(toPence(1.5)).toBe(150);
      expect(toPence(1.99)).toBe(199);
      expect(toPence(0.01)).toBe(1);
    });

    it('rounds to nearest pence', () => {
      expect(toPence(1.999)).toBe(200);
      expect(toPence(1.994)).toBe(199);
    });

    it('handles zero', () => {
      expect(toPence(0)).toBe(0);
    });
  });

  describe('toPounds', () => {
    it('converts pence to pounds', () => {
      expect(toPounds(100)).toBe(1);
      expect(toPounds(150)).toBe(1.5);
      expect(toPounds(199)).toBe(1.99);
    });

    it('handles zero', () => {
      expect(toPounds(0)).toBe(0);
    });
  });

  describe('formatCurrency', () => {
    it('formats pence as GBP currency string', () => {
      expect(formatCurrency(100)).toBe('£1.00');
      expect(formatCurrency(1999)).toBe('£19.99');
      expect(formatCurrency(10000)).toBe('£100.00');
    });

    it('formats zero', () => {
      expect(formatCurrency(0)).toBe('£0.00');
    });

    it('formats large amounts with comma separators', () => {
      expect(formatCurrency(100000)).toBe('£1,000.00');
      expect(formatCurrency(1000000)).toBe('£10,000.00');
    });
  });

  describe('formatCurrencyCompact', () => {
    it('formats small amounts normally', () => {
      expect(formatCurrencyCompact(100)).toBe('£1');
      expect(formatCurrencyCompact(99900)).toBe('£999');
    });

    it('formats thousands with K suffix', () => {
      expect(formatCurrencyCompact(100000)).toBe('£1K');
      expect(formatCurrencyCompact(150000)).toBe('£1.5K');
    });

    it('formats millions with M suffix', () => {
      expect(formatCurrencyCompact(100000000)).toBe('£1M');
    });
  });

  describe('parseCurrency', () => {
    it('parses currency string to pence', () => {
      expect(parseCurrency('£1.00')).toBe(100);
      expect(parseCurrency('£19.99')).toBe(1999);
      expect(parseCurrency('1.50')).toBe(150);
    });

    it('handles strings without symbols', () => {
      expect(parseCurrency('10')).toBe(1000);
      expect(parseCurrency('10.50')).toBe(1050);
    });

    it('handles strings with commas', () => {
      expect(parseCurrency('£1,000.00')).toBe(100000);
    });

    it('throws on invalid input', () => {
      expect(() => parseCurrency('invalid')).toThrow('Invalid currency value');
      expect(() => parseCurrency('')).toThrow('Invalid currency value');
    });
  });

  describe('calculateMinimumBid', () => {
    it('adds default increment of £1 (100 pence)', () => {
      expect(calculateMinimumBid(1000)).toBe(1100);
      expect(calculateMinimumBid(5000)).toBe(5100);
    });

    it('uses custom increment', () => {
      expect(calculateMinimumBid(1000, 500)).toBe(1500);
      expect(calculateMinimumBid(1000, 50)).toBe(1050);
    });
  });

  describe('calculatePlatformFee', () => {
    it('calculates percentage fee', () => {
      expect(calculatePlatformFee(10000, 10)).toBe(1000); // 10% of £100
      expect(calculatePlatformFee(10000, 5)).toBe(500);   // 5% of £100
    });

    it('returns 0 for 0% fee', () => {
      expect(calculatePlatformFee(10000, 0)).toBe(0);
    });

    it('rounds to nearest pence', () => {
      expect(calculatePlatformFee(1000, 3)).toBe(30); // 3% of £10 = 30p
    });
  });

  describe('calculateSellerPayout', () => {
    it('calculates payout after fee deduction', () => {
      expect(calculateSellerPayout(10000, 10)).toBe(9000); // £100 - 10% = £90
      expect(calculateSellerPayout(10000, 5)).toBe(9500);  // £100 - 5% = £95
    });

    it('returns full amount for 0% fee', () => {
      expect(calculateSellerPayout(10000, 0)).toBe(10000);
    });
  });
});
