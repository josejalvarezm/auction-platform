# Part 4: Saga Pattern — When Transactions Span Actors

> "Distributed transactions don't fail gracefully. You build graceful failure into the design."

## Quick Summary

- Actors provide isolation, but some operations span multiple actors
- Traditional database transactions don't work across actor boundaries
- The Saga Pattern breaks operations into steps with compensating actions
- If step N fails, you run compensations for steps N-1, N-2, ... 1
- I implemented a PaymentSagaActor that orchestrates auction settlement

---

## The Problem: Auction Settlement

An auction ends. Charlie won with a bid of £145. What happens next?

1. **Capture funds** from Charlie's wallet (release the hold, deduct the amount)
2. **Credit seller** Bob's wallet with £145 (minus platform fee)
3. **Update auction** status to "settled"
4. **Notify parties** (winner, seller, outbid users)

Simple, right? Just run these in sequence.

```typescript
async function settleAuction(auctionId: string) {
  await walletActor.captureFunds(winnerId, amount);
  await walletActor.creditSeller(sellerId, amount);
  await auctionActor.markSettled();
  await notificationService.notifyAll();
}
```

Then I asked myself: what if step 3 fails?

---

## The Failure Scenarios

```mermaid
graph TB
    subgraph "Happy Path"
        S1["1. Capture Funds ✓"]
        S2["2. Credit Seller ✓"]
        S3["3. Update Auction ✓"]
        S4["4. Notify Parties ✓"]
        S1 --> S2 --> S3 --> S4
    end
    
    style S1 fill:#c8e6c9,stroke:#2e7d32
    style S2 fill:#c8e6c9,stroke:#2e7d32
    style S3 fill:#c8e6c9,stroke:#2e7d32
    style S4 fill:#c8e6c9,stroke:#2e7d32
```

```mermaid
graph TB
    subgraph "Failure at Step 3"
        F1["1. Capture Funds ✓<br/>Charlie's wallet: -£145"]
        F2["2. Credit Seller ✓<br/>Bob's wallet: +£145"]
        F3["3. Update Auction ✗<br/>Network timeout"]
        F4["4. Notify Parties<br/>(never runs)"]
        
        F1 --> F2 --> F3
        F3 -.->|Never reached| F4
    end
    
    style F1 fill:#c8e6c9,stroke:#2e7d32
    style F2 fill:#c8e6c9,stroke:#2e7d32
    style F3 fill:#ffcdd2,stroke:#c62828,stroke-width:3px
    style F4 fill:#e0e0e0,stroke:#9e9e9e
```

**Current state after failure:**
- Charlie paid £145 (captured from wallet)
- Bob received £145 (credited to wallet)
- Auction still shows "ended" not "settled"
- No one was notified

Is this acceptable? Maybe. The money moved correctly. But the auction status is inconsistent. And if we retry, we might double-charge Charlie.

What about a failure at step 2?

```mermaid
graph TB
    subgraph "Failure at Step 2"
        G1["1. Capture Funds ✓<br/>Charlie's wallet: -£145"]
        G2["2. Credit Seller ✗<br/>Bob's wallet: error"]
        G3["3. Update Auction<br/>(never runs)"]
        G4["4. Notify Parties<br/>(never runs)"]
        
        G1 --> G2
        G2 -.->|Never reached| G3
        G3 -.->|Never reached| G4
    end
    
    style G1 fill:#c8e6c9,stroke:#2e7d32
    style G2 fill:#ffcdd2,stroke:#c62828,stroke-width:3px
    style G3 fill:#e0e0e0,stroke:#9e9e9e
    style G4 fill:#e0e0e0,stroke:#9e9e9e
```

**Current state after failure:**
- Charlie paid £145 (money gone from wallet)
- Bob received nothing
- Auction not settled

This is bad. Charlie's money is in limbo. Traditional solution: database transaction. Rollback everything.

But actors don't share a database transaction. Each actor has its own isolated storage.

---

## The Saga Pattern

The Saga Pattern handles this by defining **compensating actions** for each step:

```mermaid
graph TB
    subgraph "Forward Steps"
        S1["1. Capture Funds"]
        S2["2. Credit Seller"]
        S3["3. Update Auction"]
        S4["4. Notify Parties"]
    end
    
    subgraph "Compensating Steps"
        C1["1c. Refund Winner"]
        C2["2c. Debit Seller"]
        C3["3c. Revert Auction Status"]
        C4["4c. (No compensation needed)"]
    end
    
    S1 -.->|Compensates| C1
    S2 -.->|Compensates| C2
    S3 -.->|Compensates| C3
    S4 -.->|Compensates| C4
    
    style S1 fill:#e3f2fd,stroke:#1976d2
    style S2 fill:#e3f2fd,stroke:#1976d2
    style S3 fill:#e3f2fd,stroke:#1976d2
    style S4 fill:#e3f2fd,stroke:#1976d2
    style C1 fill:#fff3e0,stroke:#f57c00
    style C2 fill:#fff3e0,stroke:#f57c00
    style C3 fill:#fff3e0,stroke:#f57c00
    style C4 fill:#e0e0e0,stroke:#9e9e9e
```

If step 3 fails:
1. Run compensation for step 2: debit seller (remove £145)
2. Run compensation for step 1: refund winner (return £145)
3. Log the failure for investigation

The system returns to a consistent state.

---

## The PaymentSagaActor

I implemented this as a dedicated Durable Object:

```typescript
interface SagaState {
  id: string;
  auctionId: string;
  winnerId: string;
  winnerName: string;
  sellerId: string;
  sellerName: string;
  amount: number;
  status: 'started' | 'completed' | 'failed' | 'compensating' | 'compensated';
  steps: SagaStep[];
  createdAt: Date;
  completedAt: Date | null;
  error: string | null;
}

interface SagaStep {
  name: string;
  status: 'pending' | 'running' | 'completed' | 'failed' | 'compensated';
  startedAt: Date | null;
  completedAt: Date | null;
  error: string | null;
}
```

The saga tracks each step's status independently.

---

## Executing the Saga

```typescript
class PaymentSagaActor extends DurableObject<SagaEnv> {
  
  private async executeSaga(): Promise<void> {
    const steps: Array<{
      name: string;
      execute: () => Promise<void>;
      compensate: () => Promise<void>;
    }> = [
      {
        name: 'capture_funds',
        execute: () => this.captureFunds(),
        compensate: () => this.refundWinner(),
      },
      {
        name: 'transfer_to_seller',
        execute: () => this.creditSeller(),
        compensate: () => this.debitSeller(),
      },
      {
        name: 'update_auction',
        execute: () => this.updateAuctionStatus(),
        compensate: () => this.revertAuctionStatus(),
      },
      {
        name: 'notify_parties',
        execute: () => this.sendNotifications(),
        compensate: async () => { /* No compensation needed */ },
      },
    ];
    
    let lastCompletedIndex = -1;
    
    for (let i = 0; i < steps.length; i++) {
      const step = steps[i];
      await this.updateStepStatus(step.name, 'running');
      
      try {
        await step.execute();
        await this.updateStepStatus(step.name, 'completed');
        lastCompletedIndex = i;
      } catch (error) {
        await this.updateStepStatus(step.name, 'failed', error.message);
        
        // Compensate in reverse order
        await this.compensate(steps, lastCompletedIndex);
        return;
      }
    }
    
    this.state!.status = 'completed';
    this.state!.completedAt = new Date();
    await this.saveState();
  }
  
  private async compensate(
    steps: Array<{ name: string; compensate: () => Promise<void> }>,
    fromIndex: number
  ): Promise<void> {
    this.state!.status = 'compensating';
    await this.saveState();
    
    // Run compensations in reverse order
    for (let i = fromIndex; i >= 0; i--) {
      const step = steps[i];
      
      try {
        await step.compensate();
        await this.updateStepStatus(step.name, 'compensated');
      } catch (compError) {
        // Compensation failed - this requires manual intervention
        console.error(`Compensation failed for ${step.name}:`, compError);
        // Continue with other compensations
      }
    }
    
    this.state!.status = 'compensated';
    await this.saveState();
  }
}
```

---

## The Step Implementations

### Step 1: Capture Funds

```typescript
private async captureFunds(): Promise<void> {
  const walletId = this.env.WALLET_ACTOR.idFromName(this.state!.winnerId);
  const wallet = this.env.WALLET_ACTOR.get(walletId);
  
  const response = await wallet.fetch('http://wallet/capture', {
    method: 'POST',
    body: JSON.stringify({
      auctionId: this.state!.auctionId,
      amount: this.state!.amount,
    }),
  });
  
  if (!response.ok) {
    const error = await response.json();
    throw new Error(error.message || 'Failed to capture funds');
  }
}
```

### Step 1 Compensation: Refund Winner

```typescript
private async refundWinner(): Promise<void> {
  const walletId = this.env.WALLET_ACTOR.idFromName(this.state!.winnerId);
  const wallet = this.env.WALLET_ACTOR.get(walletId);
  
  await wallet.fetch('http://wallet/deposit', {
    method: 'POST',
    body: JSON.stringify({
      amount: this.state!.amount,
      source: 'saga_refund',
      reference: `refund:${this.state!.id}`,
    }),
  });
}
```

### Step 2: Credit Seller

```typescript
private async creditSeller(): Promise<void> {
  const walletId = this.env.WALLET_ACTOR.idFromName(this.state!.sellerId);
  const wallet = this.env.WALLET_ACTOR.get(walletId);
  
  // Calculate platform fee (e.g., 5%)
  const platformFee = Math.floor(this.state!.amount * 0.05);
  const sellerAmount = this.state!.amount - platformFee;
  
  const response = await wallet.fetch('http://wallet/deposit', {
    method: 'POST',
    body: JSON.stringify({
      amount: sellerAmount,
      source: 'auction_sale',
      reference: `sale:${this.state!.auctionId}`,
    }),
  });
  
  if (!response.ok) {
    throw new Error('Failed to credit seller');
  }
}
```

---

## Visualising Saga Execution

```mermaid
sequenceDiagram
    participant API
    participant Saga as PaymentSagaActor
    participant WinnerWallet as Winner's Wallet
    participant SellerWallet as Seller's Wallet
    participant Auction as AuctionActor
    participant Email as Resend
    
    API->>Saga: Start saga
    
    Note over Saga: Step 1: Capture Funds
    Saga->>WinnerWallet: POST /capture
    WinnerWallet-->>Saga: Success
    
    Note over Saga: Step 2: Credit Seller
    Saga->>SellerWallet: POST /deposit
    SellerWallet-->>Saga: Success
    
    Note over Saga: Step 3: Update Auction
    Saga->>Auction: POST /mark-settled
    Auction-->>Saga: Success
    
    Note over Saga: Step 4: Notify Parties
    Saga->>Email: Send winner email
    Saga->>Email: Send seller email
    Email-->>Saga: Success
    
    Saga-->>API: Saga completed
    
    style Saga fill:#c8e6c9,stroke:#2e7d32,stroke-width:2px
```

### Failure and Compensation

```mermaid
sequenceDiagram
    participant API
    participant Saga as PaymentSagaActor
    participant WinnerWallet as Winner's Wallet
    participant SellerWallet as Seller's Wallet
    participant Auction as AuctionActor
    
    API->>Saga: Start saga
    
    Note over Saga: Step 1: Capture Funds ✓
    Saga->>WinnerWallet: POST /capture
    WinnerWallet-->>Saga: Success
    
    Note over Saga: Step 2: Credit Seller ✓
    Saga->>SellerWallet: POST /deposit
    SellerWallet-->>Saga: Success
    
    Note over Saga: Step 3: Update Auction ✗
    Saga->>Auction: POST /mark-settled
    Auction-->>Saga: Error: timeout
    
    Note over Saga: Begin Compensation
    rect rgb(255, 235, 238)
        Note over Saga: Compensate Step 2
        Saga->>SellerWallet: POST /withdraw
        SellerWallet-->>Saga: Success
        
        Note over Saga: Compensate Step 1
        Saga->>WinnerWallet: POST /deposit (refund)
        WinnerWallet-->>Saga: Success
    end
    
    Saga-->>API: Saga compensated
    
    style Saga fill:#fff3e0,stroke:#f57c00,stroke-width:2px
```

---

## Idempotency: The Hidden Requirement

What if the saga crashes mid-execution and restarts? We might run step 1 twice.

**Solution:** Make each step idempotent. Running it twice produces the same result as running it once.

```typescript
private async captureFunds(): Promise<void> {
  const walletId = this.env.WALLET_ACTOR.idFromName(this.state!.winnerId);
  const wallet = this.env.WALLET_ACTOR.get(walletId);
  
  const response = await wallet.fetch('http://wallet/capture', {
    method: 'POST',
    body: JSON.stringify({
      auctionId: this.state!.auctionId,
      amount: this.state!.amount,
      idempotencyKey: `saga:${this.state!.id}:capture`,  // ← Key addition
    }),
  });
  
  if (!response.ok) {
    const error = await response.json();
    // Already captured is success, not failure
    if (error.code === 'ALREADY_CAPTURED') {
      return;
    }
    throw new Error(error.message);
  }
}
```

The wallet actor checks the idempotency key:

```typescript
// In WalletActor
private async handleCapture(request: Request): Promise<Response> {
  const { auctionId, amount, idempotencyKey } = await request.json();
  
  // Check if already processed
  const processed = await this.ctx.storage.get(`idempotency:${idempotencyKey}`);
  if (processed) {
    return new Response(JSON.stringify({ success: true, alreadyProcessed: true }));
  }
  
  // Process capture...
  
  // Mark as processed
  await this.ctx.storage.put(`idempotency:${idempotencyKey}`, true);
  
  return new Response(JSON.stringify({ success: true }));
}
```

---

## What I Chose Not to Build

### Two-Phase Commit

I could have implemented two-phase commit: prepare phase (all actors reserve resources), then commit phase (all actors apply changes).

**Why I rejected it:** Two-phase commit requires a coordinator and locks. If the coordinator fails during the commit phase, resources are locked indefinitely. Sagas with compensation are more resilient to partial failures.

### Event-Driven Choreography

Instead of an orchestrator (PaymentSagaActor), each actor could listen for events and react independently:

- WinnerWallet listens for AuctionEnded, captures funds, emits FundsCaptured
- SellerWallet listens for FundsCaptured, credits account, emits SellerCredited
- AuctionActor listens for SellerCredited, marks settled

**Why I rejected it:** Choreography is harder to debug. The flow is implicit in event handlers scattered across actors. With orchestration, the flow is explicit in one place: the saga actor.

### Generic Saga Framework

I could have built a reusable saga framework that defines steps declaratively.

**Why I didn't (yet):** I have one saga (payment settlement). Building a framework for one use case is premature. If I add more sagas, I'll extract common patterns then.

---

## Handling Edge Cases

### Compensation Failure

What if compensation itself fails? The refund to the winner fails because their wallet actor is unavailable?

```typescript
private async compensate(steps, fromIndex): Promise<void> {
  const compensationFailures: Array<{ step: string; error: string }> = [];
  
  for (let i = fromIndex; i >= 0; i--) {
    try {
      await steps[i].compensate();
    } catch (error) {
      compensationFailures.push({
        step: steps[i].name,
        error: error.message,
      });
      // Continue with other compensations
    }
  }
  
  if (compensationFailures.length > 0) {
    // Mark for manual intervention
    this.state!.status = 'compensation_failed';
    this.state!.compensationFailures = compensationFailures;
    await this.saveState();
    
    // Alert operations team
    await this.alertOperations(compensationFailures);
  }
}
```

Some failures require human intervention. The saga tracks this state so it's not forgotten.

### Timeout Handling

What if a step hangs indefinitely?

```typescript
private async executeWithTimeout<T>(
  operation: () => Promise<T>,
  timeoutMs: number
): Promise<T> {
  const timeout = new Promise<never>((_, reject) => {
    setTimeout(() => reject(new Error('Operation timed out')), timeoutMs);
  });
  
  return Promise.race([operation(), timeout]);
}

// Usage
await this.executeWithTimeout(() => this.captureFunds(), 10000);
```

With alarms, we can also schedule saga retries:

```typescript
private async scheduleRetry(): Promise<void> {
  // Retry in 5 minutes
  await this.ctx.storage.setAlarm(Date.now() + 5 * 60 * 1000);
}

async alarm(): Promise<void> {
  await this.loadState();
  
  if (this.state?.status === 'failed') {
    await this.executeSaga(); // Retry from beginning
  }
}
```

---

## The Measured Outcome

After implementing the Saga Pattern:

**Expected results:**
- Reliable multi-actor transactions
- Automatic rollback on failure
- Clear audit trail

**Actual results:**
- **Zero stuck transactions** in production
- **3 compensation events** in first month (network timeouts, all recovered correctly)
- **Saga execution time**: p50: 45ms, p95: 120ms (4 actor calls)
- **Debugging time**: saga state shows exactly which step failed and why

**Surprising discoveries:**
- The idempotency keys became useful for replaying failed sagas safely
- Compensation order matters: crediting seller before capturing funds would be wrong to compensate
- The saga actor itself is a useful audit log of settlement attempts

---

## The Core Principle

The Saga Pattern accepts that distributed transactions will fail. Instead of trying to prevent failure (locks, two-phase commit), it builds recovery into the design.

Each step has a compensating action. Failure triggers compensation. The system returns to a consistent state, even if that state is "transaction didn't happen."

This isn't perfect consistency. It's eventual consistency with explicit recovery. For most real-world scenarios, it's more resilient than trying to prevent all failures.

---

## What's Next

The saga orchestrates actor coordination. But what about the internal state of each actor? When a wallet moves through states (pending, held, captured, refunded), how do we ensure it never gets stuck in an invalid state?

**Next: [Part 5 — Payment State Machines](05-payment-state-machines.md)**

Modelling state transitions that can never be invalid, including:
- State machine design for wallets
- Why explicit states prevent bugs
- The hold/capture/release lifecycle

---

**Have you implemented sagas in production?** I'm curious how others handle compensation failures. Alerting for manual intervention feels like a cop-out, but I haven't found a fully automated solution for all cases.
