import { describe, it, expect } from 'vitest';
import {
  isValidEmail,
  isValidPassword,
  validateRegisterInput,
  validateLoginInput,
  validateCreateAuctionInput,
  validatePlaceBidInput,
  validateDepositInput,
} from './validation';

describe('Validation Utilities', () => {
  describe('isValidEmail', () => {
    it('validates correct email formats', () => {
      expect(isValidEmail('test@example.com')).toBe(true);
      expect(isValidEmail('user.name@domain.co.uk')).toBe(true);
      expect(isValidEmail('user+tag@example.org')).toBe(true);
    });

    it('rejects invalid email formats', () => {
      expect(isValidEmail('')).toBe(false);
      expect(isValidEmail('invalid')).toBe(false);
      expect(isValidEmail('no@domain')).toBe(false);
      expect(isValidEmail('@nodomain.com')).toBe(false);
      expect(isValidEmail('spaces in@email.com')).toBe(false);
    });
  });

  describe('isValidPassword', () => {
    it('validates passwords with 8+ characters', () => {
      expect(isValidPassword('12345678')).toBe(true);
      expect(isValidPassword('password123')).toBe(true);
      expect(isValidPassword('verylongpassword')).toBe(true);
    });

    it('rejects passwords with fewer than 8 characters', () => {
      expect(isValidPassword('')).toBe(false);
      expect(isValidPassword('short')).toBe(false);
      expect(isValidPassword('1234567')).toBe(false);
    });
  });

  describe('validateRegisterInput', () => {
    const validInput = {
      email: 'test@example.com',
      password: 'password123',
      displayName: 'Test User',
    };

    it('passes valid input', () => {
      const result = validateRegisterInput(validInput);
      expect(result.valid).toBe(true);
      expect(result.errors).toHaveLength(0);
    });

    it('fails on invalid email', () => {
      const result = validateRegisterInput({ ...validInput, email: 'invalid' });
      expect(result.valid).toBe(false);
      expect(result.errors).toContain('Valid email is required');
    });

    it('fails on short password', () => {
      const result = validateRegisterInput({ ...validInput, password: 'short' });
      expect(result.valid).toBe(false);
      expect(result.errors).toContain('Password must be at least 8 characters');
    });

    it('fails on short display name', () => {
      const result = validateRegisterInput({ ...validInput, displayName: 'A' });
      expect(result.valid).toBe(false);
      expect(result.errors).toContain('Display name must be at least 2 characters');
    });

    it('collects multiple errors', () => {
      const result = validateRegisterInput({
        email: '',
        password: '',
        displayName: '',
      });
      expect(result.valid).toBe(false);
      expect(result.errors.length).toBeGreaterThan(1);
    });
  });

  describe('validateLoginInput', () => {
    it('passes valid input', () => {
      const result = validateLoginInput({
        email: 'test@example.com',
        password: 'password123',
      });
      expect(result.valid).toBe(true);
    });

    it('fails on invalid email', () => {
      const result = validateLoginInput({
        email: 'invalid',
        password: 'password123',
      });
      expect(result.valid).toBe(false);
      expect(result.errors).toContain('Valid email is required');
    });

    it('fails on missing password', () => {
      const result = validateLoginInput({
        email: 'test@example.com',
        password: '',
      });
      expect(result.valid).toBe(false);
      expect(result.errors).toContain('Password is required');
    });
  });

  describe('validateCreateAuctionInput', () => {
    const futureDate = new Date(Date.now() + 3600000); // 1 hour from now
    const endDate = new Date(Date.now() + 7200000);    // 2 hours from now

    const validInput = {
      title: 'Test Auction',
      description: 'This is a test auction description',
      startingPrice: 1000, // £10.00
      startTime: futureDate,
      endTime: endDate,
      category: 'electronics' as const,
    };

    it('passes valid input', () => {
      const result = validateCreateAuctionInput(validInput);
      expect(result.valid).toBe(true);
    });

    it('fails on short title', () => {
      const result = validateCreateAuctionInput({ ...validInput, title: 'AB' });
      expect(result.valid).toBe(false);
      expect(result.errors).toContain('Title must be at least 3 characters');
    });

    it('fails on short description', () => {
      const result = validateCreateAuctionInput({ ...validInput, description: 'Short' });
      expect(result.valid).toBe(false);
      expect(result.errors).toContain('Description must be at least 10 characters');
    });

    it('fails on low starting price', () => {
      const result = validateCreateAuctionInput({ ...validInput, startingPrice: 50 });
      expect(result.valid).toBe(false);
      expect(result.errors).toContain('Starting price must be at least £1.00');
    });

    it('fails when reserve price is lower than starting price', () => {
      const result = validateCreateAuctionInput({
        ...validInput,
        reservePrice: 500, // Lower than startingPrice of 1000
      });
      expect(result.valid).toBe(false);
      expect(result.errors).toContain('Reserve price must be higher than starting price');
    });

    it('fails on past start time', () => {
      const pastDate = new Date(Date.now() - 3600000);
      const result = validateCreateAuctionInput({
        ...validInput,
        startTime: pastDate,
      });
      expect(result.valid).toBe(false);
      expect(result.errors).toContain('Start time must be in the future');
    });

    it('fails when end time is before start time', () => {
      const result = validateCreateAuctionInput({
        ...validInput,
        endTime: validInput.startTime, // Same as start
      });
      expect(result.valid).toBe(false);
      expect(result.errors).toContain('End time must be after start time');
    });
  });

  describe('validatePlaceBidInput', () => {
    it('passes valid input with higher bid', () => {
      const result = validatePlaceBidInput({
        auctionId: 'auction-123',
        amount: 5000,
      }, 4800); // Current bid £48, new bid £50 (£2 increment)
      expect(result.valid).toBe(true);
    });

    it('fails on missing auction ID', () => {
      const result = validatePlaceBidInput({
        auctionId: '',
        amount: 5000,
      }, 1000);
      expect(result.valid).toBe(false);
      expect(result.errors).toContain('Auction ID is required');
    });

    it('fails on invalid amount', () => {
      const result = validatePlaceBidInput({
        auctionId: 'auction-123',
        amount: 0,
      }, 1000);
      expect(result.valid).toBe(false);
      expect(result.errors).toContain('Bid amount must be positive');
    });

    it('fails when bid is not higher than current', () => {
      const result = validatePlaceBidInput({
        auctionId: 'auction-123',
        amount: 1000,
      }, 1000);
      expect(result.valid).toBe(false);
    });

    it('fails when increment is less than £1', () => {
      const result = validatePlaceBidInput({
        auctionId: 'auction-123',
        amount: 1050, // Only £0.50 more than current
      }, 1000);
      expect(result.valid).toBe(false);
      expect(result.errors).toContain('Minimum bid increment is £1.00');
    });
  });

  describe('validateDepositInput', () => {
    it('passes valid input', () => {
      const result = validateDepositInput({
        amount: 5000,
        paymentNonce: 'nonce-123',
      });
      expect(result.valid).toBe(true);
    });

    it('fails on amount below minimum', () => {
      const result = validateDepositInput({
        amount: 50, // Less than £1.00 (100 pence)
        paymentNonce: 'nonce-123',
      });
      expect(result.valid).toBe(false);
      expect(result.errors).toContain('Minimum deposit is £1.00');
    });

    it('fails on amount above maximum', () => {
      const result = validateDepositInput({
        amount: 1000001, // More than £10,000 (1,000,000 pence)
        paymentNonce: 'nonce-123',
      });
      expect(result.valid).toBe(false);
      expect(result.errors).toContain('Maximum deposit is £10,000.00');
    });

    it('fails on missing payment nonce', () => {
      const result = validateDepositInput({
        amount: 5000,
        paymentNonce: '',
      });
      expect(result.valid).toBe(false);
      expect(result.errors).toContain('Payment nonce is required');
    });
  });
});
