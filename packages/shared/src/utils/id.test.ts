import { describe, it, expect } from 'vitest';
import { generateId, isValidUuid, generateShortId, createDeterministicId } from './id';

describe('ID Utilities', () => {
  describe('generateId', () => {
    it('generates a string ID', () => {
      const id = generateId();
      expect(typeof id).toBe('string');
    });

    it('generates unique IDs', () => {
      const ids = new Set(Array.from({ length: 100 }, () => generateId()));
      expect(ids.size).toBe(100);
    });

    it('generates valid UUID v4 format', () => {
      const id = generateId();
      expect(isValidUuid(id)).toBe(true);
    });

    it('generates IDs of consistent length (36 chars)', () => {
      const ids = Array.from({ length: 10 }, () => generateId());
      ids.forEach((id) => expect(id.length).toBe(36));
    });
  });

  describe('isValidUuid', () => {
    it('validates correct UUID v4', () => {
      expect(isValidUuid('550e8400-e29b-41d4-a716-446655440000')).toBe(true);
      expect(isValidUuid(generateId())).toBe(true);
    });

    it('rejects invalid UUIDs', () => {
      expect(isValidUuid('')).toBe(false);
      expect(isValidUuid('invalid')).toBe(false);
      expect(isValidUuid('550e8400-e29b-11d4-a716-446655440000')).toBe(false); // v1 not v4
      expect(isValidUuid('not-a-uuid-at-all')).toBe(false);
    });
  });

  describe('generateShortId', () => {
    it('generates ID of default length 8', () => {
      const id = generateShortId();
      expect(id.length).toBe(8);
    });

    it('generates ID of custom length', () => {
      expect(generateShortId(4).length).toBe(4);
      expect(generateShortId(16).length).toBe(16);
    });

    it('generates unique short IDs', () => {
      const ids = new Set(Array.from({ length: 100 }, () => generateShortId()));
      expect(ids.size).toBe(100);
    });

    it('only contains alphanumeric characters', () => {
      const id = generateShortId(100);
      expect(/^[A-Za-z0-9]+$/.test(id)).toBe(true);
    });
  });

  describe('createDeterministicId', () => {
    it('creates consistent ID for same input', () => {
      const id1 = createDeterministicId('test-input');
      const id2 = createDeterministicId('test-input');
      expect(id1).toBe(id2);
    });

    it('creates different IDs for different inputs', () => {
      const id1 = createDeterministicId('input-1');
      const id2 = createDeterministicId('input-2');
      expect(id1).not.toBe(id2);
    });

    it('includes original input in output', () => {
      const input = 'user-123';
      const id = createDeterministicId(input);
      expect(id.startsWith(input)).toBe(true);
    });
  });
});
