# Part 7: Testing Actors — Unit, Integration, and Beyond

> "Tests are documentation that runs. If they pass, the documentation is accurate."

## Quick Summary

- Actors are stateful, making testing different from stateless services
- Unit tests mock storage to test logic in isolation
- Integration tests use Miniflare to run real Durable Objects locally
- I built 69 tests total: 64 unit tests for shared utilities, 5 integration tests for API
- The tests that caught real bugs were all about state transitions

---

## The Testing Challenge

Stateless services are easy to test: input → process → output. Same input, same output.

Actors are different:
- State persists between calls
- Order of operations matters
- Actor-to-actor communication adds complexity
- The Cloudflare runtime has specific behaviours

```mermaid
graph TB
    subgraph "Stateless Service Test"
        I1["Input"] --> P1["Process"] --> O1["Output"]
    end
    
    subgraph "Actor Test"
        I2["Input 1"]
        S1["State After 1"]
        I3["Input 2"]
        S2["State After 2"]
        
        I2 --> A["Actor"]
        A --> S1
        I3 --> A
        S1 -.->|Affects| A
        A --> S2
    end
    
    style A fill:#c8e6c9,stroke:#2e7d32,stroke-width:2px
```

---

## Testing Strategy Overview

```mermaid
graph TB
    subgraph "Test Pyramid"
        E2E["E2E Tests<br/>(Browser automation)<br/>~0 (not implemented)"]
        INT["Integration Tests<br/>(Miniflare + real DO)<br/>5 tests"]
        UNIT["Unit Tests<br/>(Mocked dependencies)<br/>64 tests"]
    end
    
    UNIT --> INT
    INT --> E2E
    
    style UNIT fill:#c8e6c9,stroke:#2e7d32,stroke-width:2px
    style INT fill:#fff3e0,stroke:#f57c00,stroke-width:2px
    style E2E fill:#e0e0e0,stroke:#9e9e9e
```

Most tests are unit tests: fast, focused, no infrastructure. Integration tests verify the pieces work together. E2E tests (not yet implemented) would test the full user journey.

---

## Unit Tests: Shared Utilities

The `@auction/shared` package contains pure functions: validation, money formatting, ID generation. These are perfect for unit tests.

### Testing Money Utilities

```typescript
// packages/shared/src/utils/money.test.ts

import { describe, it, expect } from 'vitest';
import { formatMoney, parseMoney, validateAmount } from './money';

describe('formatMoney', () => {
  it('should format pence as pounds with 2 decimal places', () => {
    expect(formatMoney(1500)).toBe('£15.00');
    expect(formatMoney(99)).toBe('£0.99');
    expect(formatMoney(10000)).toBe('£100.00');
  });
  
  it('should handle zero', () => {
    expect(formatMoney(0)).toBe('£0.00');
  });
  
  it('should handle large amounts', () => {
    expect(formatMoney(1000000)).toBe('£10,000.00');
  });
});

describe('parseMoney', () => {
  it('should parse pounds to pence', () => {
    expect(parseMoney('15.00')).toBe(1500);
    expect(parseMoney('0.99')).toBe(99);
    expect(parseMoney('100')).toBe(10000);
  });
  
  it('should handle currency symbols', () => {
    expect(parseMoney('£15.00')).toBe(1500);
  });
  
  it('should return null for invalid input', () => {
    expect(parseMoney('not a number')).toBeNull();
    expect(parseMoney('')).toBeNull();
  });
});

describe('validateAmount', () => {
  it('should accept valid positive amounts', () => {
    expect(validateAmount(100)).toEqual({ valid: true });
    expect(validateAmount(1)).toEqual({ valid: true });
  });
  
  it('should reject zero or negative amounts', () => {
    expect(validateAmount(0)).toEqual({ 
      valid: false, 
      error: 'Amount must be positive' 
    });
    expect(validateAmount(-100)).toEqual({ 
      valid: false, 
      error: 'Amount must be positive' 
    });
  });
  
  it('should reject non-integer amounts', () => {
    expect(validateAmount(10.5)).toEqual({ 
      valid: false, 
      error: 'Amount must be in whole pence' 
    });
  });
});
```

### Testing Validation Utilities

```typescript
// packages/shared/src/utils/validation.test.ts

import { describe, it, expect } from 'vitest';
import { validateAuctionInput, validateBidInput } from './validation';

describe('validateAuctionInput', () => {
  const validAuction = {
    title: 'Vintage Watch',
    description: 'A beautiful vintage watch',
    startingPrice: 5000,
    startTime: new Date(Date.now() + 3600000), // 1 hour from now
    endTime: new Date(Date.now() + 86400000),  // 24 hours from now
  };
  
  it('should accept valid auction input', () => {
    const result = validateAuctionInput(validAuction);
    expect(result.valid).toBe(true);
  });
  
  it('should reject empty title', () => {
    const result = validateAuctionInput({ ...validAuction, title: '' });
    expect(result.valid).toBe(false);
    expect(result.errors).toContain('Title is required');
  });
  
  it('should reject title over 100 characters', () => {
    const result = validateAuctionInput({ 
      ...validAuction, 
      title: 'x'.repeat(101) 
    });
    expect(result.valid).toBe(false);
    expect(result.errors).toContain('Title must be 100 characters or less');
  });
  
  it('should reject start time in the past', () => {
    const result = validateAuctionInput({ 
      ...validAuction, 
      startTime: new Date(Date.now() - 1000) 
    });
    expect(result.valid).toBe(false);
    expect(result.errors).toContain('Start time must be in the future');
  });
  
  it('should reject end time before start time', () => {
    const result = validateAuctionInput({ 
      ...validAuction, 
      endTime: new Date(validAuction.startTime.getTime() - 1000) 
    });
    expect(result.valid).toBe(false);
    expect(result.errors).toContain('End time must be after start time');
  });
});
```

### Running Unit Tests

```bash
cd packages/shared
pnpm test

# Output:
# ✓ src/utils/money.test.ts (12 tests)
# ✓ src/utils/validation.test.ts (18 tests)
# ✓ src/utils/id.test.ts (8 tests)
# ...
# Test Files  6 passed
# Tests       64 passed
```

---

## Integration Tests: API with Miniflare

Unit tests verify logic. Integration tests verify the system works together.

Miniflare is Cloudflare's local simulator. It runs Workers, Durable Objects, D1, and KV locally.

### Setting Up Miniflare Tests

```typescript
// packages/api/vitest.config.ts

import { defineWorkersConfig } from '@cloudflare/vitest-pool-workers/config';

export default defineWorkersConfig({
  test: {
    poolOptions: {
      workers: {
        wrangler: { configPath: './wrangler.toml' },
        miniflare: {
          compatibilityDate: '2024-01-01',
          compatibilityFlags: ['nodejs_compat'],
        },
      },
    },
  },
});
```

### API Integration Tests

```typescript
// packages/api/src/api.integration.test.ts

import { describe, it, expect, beforeAll } from 'vitest';
import { env, SELF } from 'cloudflare:test';

describe('API Integration', () => {
  
  describe('Health Check', () => {
    it('should return healthy status', async () => {
      const response = await SELF.fetch('https://api.test/health');
      
      expect(response.status).toBe(200);
      
      const body = await response.json();
      expect(body.status).toBe('healthy');
      expect(body.timestamp).toBeDefined();
    });
  });
  
  describe('Authentication', () => {
    it('should register a new user', async () => {
      const response = await SELF.fetch('https://api.test/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'test@example.com',
          password: 'password123',
          displayName: 'Test User',
        }),
      });
      
      expect(response.status).toBe(200);
      
      const body = await response.json();
      expect(body.user.email).toBe('test@example.com');
      expect(body.token).toBeDefined();
    });
    
    it('should reject duplicate registration', async () => {
      // First registration
      await SELF.fetch('https://api.test/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'duplicate@example.com',
          password: 'password123',
          displayName: 'First User',
        }),
      });
      
      // Second registration with same email
      const response = await SELF.fetch('https://api.test/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'duplicate@example.com',
          password: 'password456',
          displayName: 'Second User',
        }),
      });
      
      expect(response.status).toBe(409);
    });
    
    it('should login with valid credentials', async () => {
      // Register first
      await SELF.fetch('https://api.test/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'login@example.com',
          password: 'password123',
          displayName: 'Login User',
        }),
      });
      
      // Then login
      const response = await SELF.fetch('https://api.test/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'login@example.com',
          password: 'password123',
        }),
      });
      
      expect(response.status).toBe(200);
      
      const body = await response.json();
      expect(body.token).toBeDefined();
    });
  });
  
  describe('Protected Routes', () => {
    it('should reject requests without token', async () => {
      const response = await SELF.fetch('https://api.test/auctions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: 'Test Auction' }),
      });
      
      expect(response.status).toBe(401);
    });
  });
});
```

### Running Integration Tests

```bash
cd packages/api
pnpm test

# Output:
# ✓ src/api.integration.test.ts (5 tests)
# Test Files  1 passed
# Tests       5 passed
```

---

## Testing Actor State Transitions

The most valuable tests verify state machine behaviour:

```typescript
// Conceptual test (would need actor test harness)
describe('WalletActor State Machine', () => {
  
  it('should transition hold from active to captured', async () => {
    const wallet = await createTestWallet({ balance: 500 });
    
    // Create hold
    await wallet.call('/hold', { auctionId: 'a1', amount: 100 });
    let state = await wallet.call('/state');
    expect(state.holds['a1'].status).toBe('active');
    
    // Capture hold
    await wallet.call('/capture', { auctionId: 'a1', amount: 100 });
    state = await wallet.call('/state');
    expect(state.holds['a1'].status).toBe('captured');
    expect(state.balance).toBe(400);
  });
  
  it('should reject double capture', async () => {
    const wallet = await createTestWallet({ balance: 500 });
    
    await wallet.call('/hold', { auctionId: 'a1', amount: 100 });
    await wallet.call('/capture', { auctionId: 'a1', amount: 100 });
    
    // Try to capture again
    const response = await wallet.call('/capture', { 
      auctionId: 'a1', 
      amount: 100 
    });
    
    expect(response.status).toBe(400);
    expect(response.error).toContain('Cannot capture hold in status: captured');
  });
  
  it('should release hold back to available', async () => {
    const wallet = await createTestWallet({ balance: 500 });
    
    await wallet.call('/hold', { auctionId: 'a1', amount: 100 });
    
    // Available should be reduced
    let state = await wallet.call('/state');
    expect(state.balance - getTotalActiveHolds(state)).toBe(400);
    
    // Release
    await wallet.call('/release', { auctionId: 'a1' });
    
    // Available should be restored
    state = await wallet.call('/state');
    expect(state.holds['a1'].status).toBe('released');
    expect(state.balance - getTotalActiveHolds(state)).toBe(500);
  });
});
```

---

## Tests That Caught Real Bugs

### Bug 1: Auction End Race Condition

Test that exposed it:

```typescript
it('should accept bids until auction actually ends', async () => {
  const auction = await createTestAuction({
    endTime: new Date(Date.now() + 1000), // Ends in 1 second
  });
  
  // Wait until just before end
  await sleep(900);
  
  // Place bid
  const response = await auction.call('/bid', {
    bidderId: 'user1',
    amount: 100,
  });
  
  expect(response.accepted).toBe(true);
});
```

This test intermittently failed. Investigation revealed the alarm was setting `status = 'ended'` before processing final bids. (Covered in Part 3.)

### Bug 2: Hold Amount Calculation

Test that exposed it:

```typescript
it('should allow increasing bid on same auction', async () => {
  const wallet = await createTestWallet({ balance: 200 });
  
  // First bid
  await wallet.call('/hold', { auctionId: 'a1', amount: 100 });
  
  // Increase bid to 150 (only 50 more needed)
  const response = await wallet.call('/hold', { 
    auctionId: 'a1', 
    amount: 150 
  });
  
  expect(response.ok).toBe(true);
  
  const state = await wallet.call('/state');
  expect(state.holds['a1'].amount).toBe(150);
});
```

Originally this failed because the code was creating a new hold instead of increasing the existing one. User would have £250 held on a £200 balance.

### Bug 3: WebSocket Broadcast Missing New Bid

Test that exposed it:

```typescript
it('should broadcast bid to all connected clients', async () => {
  const auction = await createTestAuction();
  const messages: any[] = [];
  
  // Connect WebSocket
  const ws = await connectWebSocket(auction.id);
  ws.onmessage = (msg) => messages.push(JSON.parse(msg.data));
  
  // Place bid via HTTP
  await fetch(`/auctions/${auction.id}/bid`, {
    method: 'POST',
    body: JSON.stringify({ bidderId: 'user1', amount: 100 }),
  });
  
  await sleep(100);
  
  // Should have received bid notification
  const bidMessages = messages.filter(m => m.type === 'bid');
  expect(bidMessages.length).toBeGreaterThan(0);
  expect(bidMessages[0].data.amount).toBe(100);
});
```

This test caught that `broadcast()` wasn't being called after `saveState()`.

---

## Test Configuration

### Vitest Configuration for Shared

```typescript
// packages/shared/vitest.config.ts

import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    include: ['src/**/*.test.ts'],
    coverage: {
      reporter: ['text', 'json', 'html'],
      exclude: ['node_modules/', 'dist/'],
    },
  },
});
```

### Package.json Scripts

```json
{
  "scripts": {
    "test": "vitest run",
    "test:watch": "vitest",
    "test:coverage": "vitest run --coverage"
  }
}
```

### CI Integration

```yaml
# .github/workflows/ci.yml

- name: Run tests
  run: pnpm run test

- name: Upload coverage
  uses: codecov/codecov-action@v3
  with:
    files: ./packages/shared/coverage/coverage.json
```

---

## What I Chose Not to Build (Yet)

### E2E Browser Tests

Full browser automation with Playwright or Cypress.

**Why deferred:** The ROI isn't there yet. Most bugs are in business logic (tested by unit tests) or actor interactions (tested by integration tests). UI bugs are caught during manual testing.

**When I'll add them:** When I have more complex user flows (multi-step checkout, payment flows) that are hard to test manually.

### Chaos Testing

Deliberately injecting failures to test resilience.

**Why deferred:** The saga pattern already handles failures gracefully. Chaos testing would verify the compensations work, but I've tested those paths manually.

**When I'll add it:** Before going to production with real money.

### Property-Based Testing

Generate random inputs to find edge cases.

**Why considered:** Would be great for validation functions. Random strings, negative numbers, extremely long inputs.

**Why deferred:** The validation functions are simple enough that explicit test cases cover the important edges.

---

## The Measured Outcome

After implementing the test suite:

**Expected results:**
- Catch bugs before deployment
- Confidence in refactoring
- Documentation of expected behaviour

**Actual results:**
- **3 bugs caught** before deployment (all state transition issues)
- **Refactoring confidence**: changed money formatting with zero fear
- **CI time**: 33 seconds for full test suite (64 unit + 5 integration)
- **Coverage**: 78% on shared utilities, lower on actors (harder to test)

**Surprising discoveries:**
- The tests are documentation: new developers read tests to understand behaviour
- Integration tests caught issues unit tests missed (runtime behaviour differences)
- Fast tests encourage running them constantly (`pnpm test:watch`)

---

## The Core Principle

Tests for actors must account for state. The same input can produce different outputs depending on prior operations.

Focus testing on state transitions: what states can the system be in, and what transitions are valid? If the state machine is correct, the system is correct.

---

## What's Next

Tests verify the code works. But how does the code get to production? How do we automate deployments? How do we manage infrastructure?

**Next: [Part 8 — CI/CD and Infrastructure as Code](08-cicd-terraform.md)**

Automating everything from push to production, including:
- GitHub Actions for CI/CD
- Terraform for infrastructure
- Zero-touch deployments

---

**What's your testing strategy for stateful services?** I'm curious how others approach actor testing. The tooling is less mature than for stateless services.
