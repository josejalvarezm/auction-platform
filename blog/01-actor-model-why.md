# Part 1: Actor Model — Why I Chose It Over Microservices

> "The problem isn't building services. The problem is making them talk without stepping on each other."

## Quick Summary

- Auctions have brutal concurrency requirements: hundreds of bids competing for the same resource
- Traditional request-per-instance architectures require distributed locks or optimistic concurrency
- The Actor Model eliminates race conditions by design: one actor, one mailbox, sequential processing
- Cloudflare Durable Objects implement actors at the edge with guaranteed single-instance execution
- Trade-off: You exchange horizontal scaling for correctness guarantees

---

## The Spark

A friend introduced me to [Akka.NET](https://getakka.net/) over coffee. He was describing how they'd solved a gnarly concurrency problem at work: instead of locks and transactions, they'd modelled each entity as an actor. Messages in, state changes out. No shared mutable state.

The pattern was elegant. But Akka.NET meant running your own infrastructure: VMs, orchestration, monitoring. I wanted to explore actor model principles without the operational overhead. Could I implement this on a cloud free tier?

That's when I stumbled on Cloudflare Durable Objects. Actors at the edge. Built-in persistence. Generous free tier. The auction platform became my vehicle to validate whether these patterns work in practice—not just in theory.

---

## The Dilemma

Real-time bidding, live updates, anti-sniping rules. The kind of system where timing matters down to the millisecond.

My first instinct was familiar: API gateway, stateless services, Redis for shared state, PostgreSQL for persistence. I've built dozens of systems this way.

Then I wrote the bid handler pseudocode:

```typescript
async function placeBid(auctionId: string, bidderId: string, amount: number) {
  // 1. Get current auction state
  const auction = await db.query('SELECT * FROM auctions WHERE id = ?', auctionId);
  
  // 2. Validate bid is higher than current
  if (amount <= auction.currentBid) {
    throw new Error('Bid too low');
  }
  
  // 3. Update auction with new bid
  await db.execute('UPDATE auctions SET current_bid = ? WHERE id = ?', amount, auctionId);
}
```

And immediately saw the problem.

---

## The Race Condition That Ruins Everything

Two users bid at exactly the same moment. Both read current bid: £100. Both validate their bids (£105 and £110). Both updates succeed. The database shows £105 as the winner, even though someone bid £110.

```mermaid
sequenceDiagram
    participant User1
    participant User2
    participant API1
    participant API2
    participant DB
    
    User1->>API1: Bid £105
    User2->>API2: Bid £110
    API1->>DB: SELECT current_bid
    API2->>DB: SELECT current_bid
    DB-->>API1: £100
    DB-->>API2: £100
    Note over API1: £105 > £100 ✓
    Note over API2: £110 > £100 ✓
    API1->>DB: UPDATE current_bid = £105
    API2->>DB: UPDATE current_bid = £110
    Note over DB: Final: £110
    Note over API1: Returns success (£105 accepted)
    Note over User1: User thinks they're winning!
    
    style User1 fill:#ffcdd2,stroke:#c62828
    style User2 fill:#c8e6c9,stroke:#2e7d32
```

This is the classic lost update problem. In an auction, it's catastrophic: someone thinks they're the highest bidder when they're not.

---

## The Traditional Solutions (And Why I Rejected Them)

### Option 1: Distributed Locks (Redis/ZooKeeper)

```typescript
async function placeBid(auctionId: string, bidderId: string, amount: number) {
  const lock = await redis.lock(`auction:${auctionId}`, 5000);
  try {
    const auction = await db.query('SELECT * FROM auctions WHERE id = ?', auctionId);
    if (amount <= auction.currentBid) throw new Error('Bid too low');
    await db.execute('UPDATE auctions SET current_bid = ?', amount, auctionId);
  } finally {
    await lock.release();
  }
}
```

**Why I rejected it:**
- Adds Redis as infrastructure dependency (cost, complexity)
- Lock contention under high bid rates creates bottleneck
- Lock expiry during network partition causes correctness issues
- Debugging distributed lock issues is painful

### Option 2: Optimistic Concurrency (Version Numbers)

```typescript
async function placeBid(auctionId: string, bidderId: string, amount: number) {
  const auction = await db.query('SELECT * FROM auctions WHERE id = ?', auctionId);
  if (amount <= auction.currentBid) throw new Error('Bid too low');
  
  const result = await db.execute(
    'UPDATE auctions SET current_bid = ?, version = version + 1 WHERE id = ? AND version = ?',
    amount, auctionId, auction.version
  );
  
  if (result.rowsAffected === 0) {
    throw new Error('Concurrent modification, retry');
  }
}
```

**Why I rejected it:**
- Works, but pushes retry logic to every caller
- High contention (final seconds of auction) causes retry storms
- User experience degrades: "Your bid failed, try again"
- Still requires careful transaction boundaries

### Option 3: Database Serialisable Transactions

```typescript
async function placeBid(auctionId: string, bidderId: string, amount: number) {
  await db.transaction({ isolation: 'SERIALIZABLE' }, async (tx) => {
    const auction = await tx.query('SELECT * FROM auctions WHERE id = ?', auctionId);
    if (amount <= auction.currentBid) throw new Error('Bid too low');
    await tx.execute('UPDATE auctions SET current_bid = ?', amount, auctionId);
  });
}
```

**Why I rejected it:**
- Serialisable isolation has significant performance overhead
- Different databases implement it differently (some use locks, some use MVCC)
- Still doesn't solve the distributed system problem (multiple API instances)
- Cloudflare D1 doesn't support serialisable isolation anyway

---

## The Actor Model Alternative

The Actor Model takes a fundamentally different approach: instead of coordinating access to shared state, it eliminates shared state entirely.

```mermaid
graph TB
    subgraph "Traditional: Shared State"
        API1["API Instance 1"]
        API2["API Instance 2"]
        API3["API Instance 3"]
        DB[(Database)]
        
        API1 -->|Concurrent Access| DB
        API2 -->|Concurrent Access| DB
        API3 -->|Concurrent Access| DB
    end
    
    style DB fill:#ffcdd2,stroke:#c62828,stroke-width:3px
```

```mermaid
graph TB
    subgraph "Actor Model: Isolated State"
        A1["Auction Actor 1<br/>(owns state)"]
        A2["Auction Actor 2<br/>(owns state)"]
        A3["Auction Actor 3<br/>(owns state)"]
        
        M1[/"Mailbox"/]
        M2[/"Mailbox"/]
        M3[/"Mailbox"/]
        
        M1 -->|Sequential| A1
        M2 -->|Sequential| A2
        M3 -->|Sequential| A3
    end
    
    style A1 fill:#c8e6c9,stroke:#2e7d32,stroke-width:3px
    style A2 fill:#c8e6c9,stroke:#2e7d32,stroke-width:3px
    style A3 fill:#c8e6c9,stroke:#2e7d32,stroke-width:3px
```

### The Key Insight

Each auction gets its own actor. That actor:

1. **Owns its state exclusively** — no other code can access it
2. **Has a mailbox** — messages queue up and are processed one at a time
3. **Processes sequentially** — no concurrent execution within the actor

Race conditions become impossible by construction, not by careful coding.

---

## How Actors Solve the Bid Problem

```mermaid
sequenceDiagram
    participant User1
    participant User2
    participant API
    participant Mailbox
    participant AuctionActor
    
    User1->>API: Bid £105
    User2->>API: Bid £110
    API->>Mailbox: Queue bid £105
    API->>Mailbox: Queue bid £110
    
    Note over Mailbox: Messages queued in order
    
    Mailbox->>AuctionActor: Process bid £105
    Note over AuctionActor: Current: £100<br/>£105 > £100 ✓<br/>Accept bid
    AuctionActor-->>User1: Success
    
    Mailbox->>AuctionActor: Process bid £110
    Note over AuctionActor: Current: £105<br/>£110 > £105 ✓<br/>Accept bid
    AuctionActor-->>User2: Success
    
    Note over AuctionActor: Final: £110<br/>Correct winner!
    
    style AuctionActor fill:#c8e6c9,stroke:#2e7d32,stroke-width:3px
    style Mailbox fill:#fff3e0,stroke:#f57c00,stroke-width:2px
```

Both bids are accepted correctly. No lost updates. No race conditions. No distributed locks.

---

## The Code Difference

### Before: Stateless Service with Shared State

```typescript
// Multiple instances can run this simultaneously
class AuctionService {
  constructor(private db: Database, private redis: Redis) {}
  
  async placeBid(auctionId: string, bidderId: string, amount: number) {
    // Must acquire lock, handle contention, manage failures
    const lock = await this.redis.lock(`auction:${auctionId}`);
    try {
      const auction = await this.db.getAuction(auctionId);
      if (amount <= auction.currentBid) throw new Error('Bid too low');
      await this.db.updateBid(auctionId, bidderId, amount);
    } finally {
      await lock.release();
    }
  }
}
```

### After: Actor with Owned State

```typescript
// Only ONE instance exists per auction, guaranteed
class AuctionActor extends DurableObject {
  private state: AuctionState | null = null;
  
  async placeBid(bidderId: string, amount: number): Promise<BidResult> {
    await this.loadState();
    
    // No locks needed: we're the only code that can touch this state
    if (amount <= this.state.currentBid) {
      return { success: false, reason: 'Bid too low' };
    }
    
    this.state.currentBid = amount;
    this.state.highestBidderId = bidderId;
    await this.saveState();
    
    return { success: true };
  }
}
```

The actor version is simpler because it doesn't need defensive concurrency controls. The runtime guarantees single-threaded execution.

---

## What I Chose Not to Build

### Distributed Saga Without Actors

I considered building the payment settlement as a traditional saga with a separate orchestrator service and message queue. Each step would publish events, consumers would process them, and a state machine would track progress.

**Why I rejected it:** The orchestrator itself becomes a concurrency problem. Two auction-end events for the same auction could race. I'd need... distributed locks. The Actor Model makes the saga actor the single point of coordination by design.

### Event-Driven Microservices

I could have built this as independent services communicating via events: BidService, WalletService, NotificationService. Each would subscribe to relevant events and maintain its own state.

**Why I rejected it:** Eventually consistency is fine for many systems, but auctions have hard timing requirements. When a bid is placed, the bidder needs immediate confirmation. "Your bid might be accepted in a few seconds" doesn't work for a live auction.

### Traditional Request-Response with Aggressive Caching

Cache auction state in Redis, invalidate on writes, handle cache stampedes with locking.

**Why I rejected it:** This adds complexity without solving the core problem. Cache invalidation is famously hard, and auction state changes constantly during active bidding.

---

## The Trade-offs I Accepted

The Actor Model isn't free. Here's what I traded:

### ✓ Accepted: No Horizontal Scaling Per Auction

Each auction has exactly one actor instance. I can't add more instances to handle a popular auction.

**Why this is acceptable:** A single Cloudflare Durable Object handles thousands of requests per second. I've never seen an auction that needed more. If I did, I'd shard by bidder (multiple bid-collector actors feeding one authoritative auction actor).

### ✓ Accepted: Actor Becomes Single Point of Failure

If the actor crashes, all pending operations for that auction fail.

**Why this is acceptable:** Cloudflare automatically restarts crashed Durable Objects. State is persisted, so restart is fast. In practice, I've seen zero data loss from crashes. The alternative (stateless services with distributed state) has more failure modes, not fewer.

### ✓ Accepted: Requires Actor-Aware Architecture

You can't just add actors to an existing architecture. The whole system needs to be designed around message passing.

**Why this is acceptable:** I'm building from scratch. For existing systems, I'd introduce actors gradually for specific high-contention components.

---

## The Measured Outcome

After implementing the Actor Model with Cloudflare Durable Objects:

**Expected results:**
- Elimination of race conditions
- Simpler code without distributed locks
- Reasonable latency for real-time bidding

**Actual results:**
- **Zero race conditions** in production (expected, but satisfying to confirm)
- **40% less code** in bid handling compared to my lock-based prototype
- **p50 latency: 11ms**, p95: 18ms (better than expected)
- **p99 latency: 23ms** during simulated bid storms (100 concurrent bids)

**Surprising discoveries:**
- Anti-sniping logic became trivial: the actor owns the timer, no distributed coordination
- WebSocket broadcasting simplified: actor maintains list of connected clients directly
- Demo bots (simulated bidders) run inside the actor using alarms, no separate scheduler needed

---

## The Core Principle

The Actor Model isn't about actors. It's about **ownership**.

When you assign clear ownership of state to specific components, coordination problems disappear. You don't need distributed locks because there's nothing to lock against. You don't need optimistic concurrency because there's no concurrent access.

The hard part isn't implementing actors. It's designing your system so that ownership boundaries make sense. For auctions, each auction owning its state is natural. For other domains, finding the right boundaries requires more thought.

---

## What's Next

This post covered why I chose the Actor Model. But choosing a model is different from implementing it.

**Next: [Part 2 — Durable Objects Deep Dive](02-durable-objects-deep-dive.md)**

How Cloudflare Durable Objects implement the Actor Model, including:
- The single-instance guarantee and how it works
- State persistence and hibernation
- The message routing system
- Practical gotchas I discovered

---

**Have you used the Actor Model in production?** I'd be curious what domains you found it worked well for, and where you hit limitations. The auction domain feels like a natural fit, but I suspect there are domains where it creates more problems than it solves.
