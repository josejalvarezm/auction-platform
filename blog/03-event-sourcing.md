# Part 3: Event Sourcing — The Audit Trail That Saved Me

> "Current state tells you where you are. Event history tells you how you got there."

## Quick Summary

- Event sourcing stores changes as an append-only log of events, not mutable state
- You reconstruct current state by replaying events from the beginning
- For auctions, this means complete bid history that can never be disputed
- I implemented a hybrid approach: event log for history, snapshot for fast reads
- The audit trail caught a subtle timing bug I wouldn't have found otherwise

---

## The Problem That Revealed Itself

Three weeks after launching the auction platform, a user complained: "I placed the winning bid at £150, but the winner was someone who bid £145."

My first reaction: impossible. The bid validation code is straightforward. Higher bid wins.

But how could I prove it? My database showed final state. The auction closed at £145. No record of a £150 bid.

Did the user imagine it? Did they bid on the wrong auction? Or was there a bug?

I had no way to know.

---

## The Traditional Approach: Current State

My original schema stored only current state:

```sql
CREATE TABLE auctions (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  current_bid INTEGER,
  highest_bidder_id TEXT,
  status TEXT,
  end_time TIMESTAMP
);
```

```mermaid
graph LR
    subgraph "Mutable State"
        DB[(Database)]
    end
    
    Bid1["Bid: £100"] -->|UPDATE| DB
    Bid2["Bid: £120"] -->|UPDATE| DB
    Bid3["Bid: £145"] -->|UPDATE| DB
    
    DB -->|SELECT| Current["Current: £145"]
    
    style DB fill:#ffcdd2,stroke:#c62828,stroke-width:2px
```

Each bid overwrites the previous value. History is lost.

I could add a `bid_history` table:

```sql
CREATE TABLE bid_history (
  id TEXT PRIMARY KEY,
  auction_id TEXT REFERENCES auctions(id),
  bidder_id TEXT,
  amount INTEGER,
  created_at TIMESTAMP
);
```

But this has problems:
- Two tables to keep in sync
- Race condition between updating `auctions` and inserting into `bid_history`
- Schema changes require migrating both tables
- What if other events matter? Auction extensions? Cancellations?

---

## Event Sourcing: A Different Mental Model

Event sourcing inverts the data model. Instead of storing current state and optionally logging changes, you store changes and derive current state:

```mermaid
graph TB
    subgraph "Event Log (Immutable)"
        E1["AuctionCreated<br/>startingPrice: £50"]
        E2["BidPlaced<br/>bidder: alice, amount: £100"]
        E3["BidPlaced<br/>bidder: bob, amount: £120"]
        E4["AuctionExtended<br/>newEndTime: +5min"]
        E5["BidPlaced<br/>bidder: charlie, amount: £145"]
        E6["AuctionEnded<br/>winner: charlie"]
    end
    
    E1 --> E2 --> E3 --> E4 --> E5 --> E6
    
    E6 -->|Replay| State["Current State<br/>currentBid: £145<br/>winner: charlie"]
    
    style E1 fill:#e3f2fd,stroke:#1976d2
    style E2 fill:#e3f2fd,stroke:#1976d2
    style E3 fill:#e3f2fd,stroke:#1976d2
    style E4 fill:#fff3e0,stroke:#f57c00
    style E5 fill:#e3f2fd,stroke:#1976d2
    style E6 fill:#c8e6c9,stroke:#2e7d32
    style State fill:#f3e5f5,stroke:#7b1fa2,stroke-width:2px
```

**Key insight:** Events are facts. They happened. You never update or delete them. Current state is a derivation, computed by replaying events.

---

## The Event Types

I defined events for everything that can happen to an auction:

```typescript
// Event type definitions
type AuctionEvent =
  | { type: 'AUCTION_CREATED'; data: AuctionCreatedData }
  | { type: 'BID_PLACED'; data: BidPlacedData }
  | { type: 'BID_REJECTED'; data: BidRejectedData }
  | { type: 'AUCTION_EXTENDED'; data: AuctionExtendedData }
  | { type: 'AUCTION_CANCELLED'; data: AuctionCancelledData }
  | { type: 'AUCTION_ENDED'; data: AuctionEndedData }
  | { type: 'SETTLEMENT_STARTED'; data: SettlementStartedData }
  | { type: 'SETTLEMENT_COMPLETED'; data: SettlementCompletedData }
  | { type: 'SETTLEMENT_FAILED'; data: SettlementFailedData };

interface AuctionEventEnvelope {
  id: string;           // Unique event ID
  auctionId: string;    // Aggregate ID
  type: string;         // Event type
  data: unknown;        // Event payload
  timestamp: Date;      // When it happened
  version: number;      // Sequence number for this auction
}
```

Each event captures:
- **What happened** (the type)
- **The details** (the data)
- **When it happened** (timestamp)
- **In what order** (version number)

---

## Storing Events

In the Durable Object, I store events in the persistent storage:

```typescript
class AuctionActor extends DurableObject {
  private events: AuctionEventEnvelope[] = [];
  private state: AuctionState | null = null;
  
  private async appendEvent(event: Omit<AuctionEventEnvelope, 'id' | 'version' | 'timestamp'>): Promise<void> {
    const envelope: AuctionEventEnvelope = {
      id: generateId(),
      auctionId: this.state!.id,
      type: event.type,
      data: event.data,
      timestamp: new Date(),
      version: this.events.length + 1,
    };
    
    this.events.push(envelope);
    
    // Persist the event
    await this.ctx.storage.put(`event:${envelope.version}`, envelope);
    await this.ctx.storage.put('eventCount', this.events.length);
    
    // Apply to current state
    this.applyEvent(envelope);
    await this.ctx.storage.put('state', this.state);
  }
  
  private async loadEvents(): Promise<void> {
    const count = await this.ctx.storage.get<number>('eventCount') || 0;
    
    if (count === 0) {
      this.events = [];
      return;
    }
    
    // Load all events
    const keys = Array.from({ length: count }, (_, i) => `event:${i + 1}`);
    const eventMap = await this.ctx.storage.get<AuctionEventEnvelope>(keys);
    
    this.events = Array.from(eventMap.values()).sort((a, b) => a.version - b.version);
  }
}
```

---

## Replaying Events to Derive State

The `applyEvent` function is a pure reducer:

```typescript
private applyEvent(event: AuctionEventEnvelope): void {
  switch (event.type) {
    case 'AUCTION_CREATED': {
      const data = event.data as AuctionCreatedData;
      this.state = {
        id: data.id,
        title: data.title,
        startingPrice: data.startingPrice,
        currentBid: null,
        highestBidderId: null,
        bidHistory: [],
        status: 'pending',
        startTime: new Date(data.startTime),
        endTime: new Date(data.endTime),
        // ... other fields
      };
      break;
    }
    
    case 'BID_PLACED': {
      const data = event.data as BidPlacedData;
      this.state!.currentBid = data.amount;
      this.state!.highestBidderId = data.bidderId;
      this.state!.bidHistory.push({
        bidderId: data.bidderId,
        bidderName: data.bidderName,
        amount: data.amount,
        timestamp: new Date(event.timestamp),
      });
      break;
    }
    
    case 'AUCTION_EXTENDED': {
      const data = event.data as AuctionExtendedData;
      this.state!.endTime = new Date(data.newEndTime);
      break;
    }
    
    case 'AUCTION_ENDED': {
      this.state!.status = 'ended';
      break;
    }
    
    // ... other event types
  }
}
```

To reconstruct state from scratch:

```typescript
private rebuildStateFromEvents(): void {
  this.state = null;
  
  for (const event of this.events) {
    this.applyEvent(event);
  }
}
```

---

## The Hybrid Approach: Snapshots

Replaying 1000 events on every request is slow. I use snapshots:

```mermaid
graph TB
    subgraph "Storage"
        Events["Events 1-1000"]
        Snapshot["Snapshot<br/>(state at event 1000)"]
        NewEvents["Events 1001-1050"]
    end
    
    subgraph "Load Process"
        Load["Load Snapshot"]
        Replay["Replay Events 1001-1050"]
        Current["Current State"]
    end
    
    Snapshot --> Load
    Load --> Replay
    NewEvents --> Replay
    Replay --> Current
    
    style Snapshot fill:#c8e6c9,stroke:#2e7d32,stroke-width:2px
    style Current fill:#f3e5f5,stroke:#7b1fa2,stroke-width:2px
```

```typescript
private async loadState(): Promise<void> {
  if (this.state) return;
  
  // Try to load snapshot first
  const snapshot = await this.ctx.storage.get<{
    state: AuctionState;
    atVersion: number;
  }>('snapshot');
  
  if (snapshot) {
    this.state = snapshot.state;
    
    // Load only events after snapshot
    const eventCount = await this.ctx.storage.get<number>('eventCount') || 0;
    
    if (eventCount > snapshot.atVersion) {
      const keys = Array.from(
        { length: eventCount - snapshot.atVersion },
        (_, i) => `event:${snapshot.atVersion + i + 1}`
      );
      const newEvents = await this.ctx.storage.get<AuctionEventEnvelope>(keys);
      
      for (const event of Array.from(newEvents.values()).sort((a, b) => a.version - b.version)) {
        this.applyEvent(event);
      }
    }
  } else {
    // No snapshot, replay all events
    await this.loadEvents();
    this.rebuildStateFromEvents();
  }
}

private async maybeSaveSnapshot(): Promise<void> {
  const SNAPSHOT_INTERVAL = 100;
  
  if (this.events.length % SNAPSHOT_INTERVAL === 0) {
    await this.ctx.storage.put('snapshot', {
      state: this.state,
      atVersion: this.events.length,
    });
  }
}
```

Snapshots every 100 events means we never replay more than 100 events on load.

---

## How Event Sourcing Caught My Bug

Remember the user who claimed they bid £150 but the winner was £145?

With event sourcing, I could query the event log:

```typescript
// In a debugging session
const events = await actor.getEvents();
events.filter(e => e.type === 'BID_PLACED').forEach(e => {
  console.log(`${e.timestamp}: ${e.data.bidderName} bid £${e.data.amount / 100}`);
});
```

Output:
```
2025-12-15T14:32:01Z: alice bid £100
2025-12-15T14:33:15Z: bob bid £120
2025-12-15T14:34:02Z: charlie bid £145
2025-12-15T14:34:58Z: dave bid £150  ← There it is!
2025-12-15T14:35:00Z: auction ended
```

The bid existed! Dave did bid £150. So why wasn't Dave the winner?

I checked the timestamps more carefully:
- Dave's bid: `14:34:58.892`
- Auction end: `14:35:00.000`

The bid arrived 1.1 seconds before the auction ended. It should have been valid.

Then I found a `BID_REJECTED` event:

```
2025-12-15T14:34:58.892Z: BID_REJECTED
  reason: "Auction has ended"
  bidderId: dave
  amount: £150
```

The auction status was already "ended" when Dave's bid arrived. But the timestamp showed 1.1 seconds remaining.

I dug into the auction end logic:

```typescript
// The bug
async alarm(): Promise<void> {
  await this.loadState();
  this.state!.status = 'ended';  // Set status first
  await this.saveState();
  
  // ... process end of auction
}
```

The alarm set status to "ended" before processing, and the status was persisted. But if a bid request arrived between `saveState()` and the actual winner determination, it would be rejected because status was already "ended".

```mermaid
sequenceDiagram
    participant Alarm
    participant Storage
    participant BidRequest
    
    Note over Alarm: Alarm fires at 14:35:00.000
    Alarm->>Alarm: Set status = 'ended'
    Alarm->>Storage: Save state (status: ended)
    
    Note over BidRequest: Bid arrives 14:34:58.892<br/>(processed now due to queue)
    BidRequest->>Storage: Load state
    Storage-->>BidRequest: status: ended
    Note over BidRequest: Reject: auction ended
    
    Alarm->>Alarm: Determine winner (charlie)
    
    style BidRequest fill:#ffcdd2,stroke:#c62828
```

The fix:

```typescript
async alarm(): Promise<void> {
  await this.loadState();
  
  // Process any pending bids first
  await this.processPendingBids();
  
  // Then end the auction
  await this.appendEvent({
    type: 'AUCTION_ENDED',
    data: { winnerId: this.state!.highestBidderId },
  });
}
```

Without event sourcing, I would have seen "winner: charlie, final bid: £145" and assumed the user was mistaken. The event log proved otherwise.

---

## What I Chose Not to Build

### Full CQRS Separation

CQRS (Command Query Responsibility Segregation) typically separates write and read models into different databases. Commands write to the event store; projections read from optimised read models.

**Why I didn't go full CQRS:** For a single-actor system, the overhead isn't justified. The actor holds current state in memory. Queries are fast. I'd need CQRS if I had complex cross-auction queries (which I route to D1 instead).

### Event Store Service

I could have built a separate EventStoreActor that all actors write to, providing centralised event management.

**Why I rejected it:** Each actor's events are isolated by design. Centralising creates a bottleneck and couples unrelated auctions. The pattern that works: each actor owns its own event log.

### Event Versioning/Upcasting

When event schemas change, you need to transform old events to new formats. This is called "upcasting."

**Why I haven't built it yet:** I'm early enough that I can rebuild from scratch if schemas change significantly. Once the system matures, I'll add versioning to event schemas and upcasting logic.

---

## Trade-offs I Accepted

### Storage Growth

Events are never deleted. An auction with 500 bids stores 500+ events.

**Why this is acceptable:** Storage is cheap. An average auction has 20-50 bids. At ~500 bytes per event, that's 25KB per auction. Cloudflare Durable Object storage handles this easily.

### Replay Complexity

Debugging requires understanding the event replay model.

**Why this is acceptable:** The replay model is actually simpler to debug than mutable state. You can step through events one by one and see exactly what happened.

### Schema Evolution Burden

Changing event structure requires careful migration.

**Why this is acceptable:** Events represent business facts. They shouldn't change often. When they do, it's usually additive (new fields, new event types).

---

## The Measured Outcome

After implementing event sourcing:

**Expected results:**
- Complete audit trail of every auction
- Ability to debug production issues
- Slightly increased storage usage

**Actual results:**
- **Debugging time reduced 80%**: from "hours of guesswork" to "query the event log"
- **One critical bug found**: the timing issue above, caught within hours
- **Storage overhead**: ~5KB per auction average (acceptable)
- **Load time with snapshots**: p50: 3ms, p95: 8ms

**Surprising discoveries:**
- Event replay is useful for testing: I can replay production events in a test environment
- The bid history in the UI now comes directly from events, not a separate query
- Rejected bids are valuable data: they show demand and help detect bot activity

---

## The Core Principle

Event sourcing isn't about events. It's about **truth**.

Mutable state tells you what is. Event logs tell you what happened. When there's a dispute, when there's a bug, when you need to understand behaviour, the event log is authoritative.

The overhead is minimal. The debugging capability is invaluable.

---

## What's Next

Events record what happened within a single actor. But what happens when an action spans multiple actors? When I need to charge a winner's wallet, credit a seller, update auction status, and send notifications, all as a single logical operation?

**Next: [Part 4 — Saga Pattern: When Transactions Span Actors](04-saga-pattern.md)**

How to coordinate multi-actor operations with compensation, including:
- The payment settlement saga
- Compensation (rollback) on failure
- Making distributed transactions reliable

---

**Do you use event sourcing in production?** I'd be curious how you handle event schema evolution. It's the one area I'm still figuring out for the long term.
