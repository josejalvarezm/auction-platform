# Part 2: Durable Objects Deep Dive — Actors at the Edge

> "The runtime guarantees what your code cannot: only one instance, ever, at any time."

## Quick Summary

- Durable Objects are Cloudflare's implementation of the Actor Model at the edge
- Each object has a globally unique ID and guaranteed single-instance execution
- State persists across requests via built-in key-value storage
- Hibernatable WebSockets allow long-lived connections without burning CPU
- The routing mechanism uses stubs (proxies) that forward requests to the single instance

---

## From Concept to Implementation

Part 1 explained why I chose the Actor Model. This part explains how Cloudflare Durable Objects actually implement it, including the gotchas I discovered along the way.

The promise is simple: "Create an object, it exists exactly once, processes messages sequentially, and persists state automatically."

The reality is mostly that simple, with a few sharp edges.

---

## The Architecture

```mermaid
graph TB
    subgraph "Cloudflare Network"
        subgraph "Edge Location: London"
            W1["Worker<br/>(Stateless)"]
        end
        
        subgraph "Edge Location: Frankfurt"
            W2["Worker<br/>(Stateless)"]
        end
        
        subgraph "Colocated with Data"
            DO["Durable Object<br/>AuctionActor<br/>(auction-123)"]
            Storage[("Persistent<br/>Storage")]
        end
    end
    
    User1["User (UK)"] -->|Request| W1
    User2["User (Germany)"] -->|Request| W2
    
    W1 -->|Stub Proxy| DO
    W2 -->|Stub Proxy| DO
    DO <-->|Read/Write| Storage
    
    style DO fill:#c8e6c9,stroke:#2e7d32,stroke-width:3px
    style Storage fill:#f3e5f5,stroke:#7b1fa2,stroke-width:2px
    style W1 fill:#e3f2fd,stroke:#1976d2,stroke-width:2px
    style W2 fill:#e3f2fd,stroke:#1976d2,stroke-width:2px
```

**Key insight:** Stateless Workers run at edge locations close to users. Durable Objects run at a single location, colocated with their persistent storage. All requests route to that one location.

This is a deliberate trade-off: you sacrifice edge proximity for consistency guarantees.

---

## Creating a Durable Object

### The Binding Declaration

First, declare the Durable Object in `wrangler.toml`:

```toml
[[durable_objects.bindings]]
name = "AUCTION_ACTOR"
class_name = "AuctionActor"

[[migrations]]
tag = "v1"
new_classes = ["AuctionActor"]
```

This creates a namespace (`AUCTION_ACTOR`) that can spawn instances of `AuctionActor`.

### The Class Implementation

```typescript
import { DurableObject } from 'cloudflare:workers';

interface Env {
  DB: D1Database;
  WALLET_ACTOR: DurableObjectNamespace;
}

export class AuctionActor extends DurableObject<Env> {
  private state: AuctionState | null = null;
  
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // ctx.storage provides persistent key-value storage
    // env provides bindings to other services
  }
  
  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    
    switch (url.pathname) {
      case '/bid':
        return this.handleBid(request);
      case '/state':
        return this.handleGetState();
      default:
        return new Response('Not Found', { status: 404 });
    }
  }
}
```

The `fetch` method is the message handler. All communication with the Durable Object goes through HTTP-like requests, even from other Cloudflare services.

---

## The ID System: How Uniqueness Works

Every Durable Object instance has a unique ID. You can create IDs in two ways:

### Option 1: Generated ID

```typescript
const id = env.AUCTION_ACTOR.newUniqueId();
// Returns something like: 4bf98e8c8d1c9b0c8d1c9b0c8d1c9b0c
```

Cloudflare generates a random ID. Useful when you don't need deterministic addressing.

### Option 2: Named ID (What I Use)

```typescript
const id = env.AUCTION_ACTOR.idFromName('auction-123');
// Always returns the same ID for the same name
```

Named IDs are deterministic. `idFromName('auction-123')` always produces the same ID, which means you can route to the same actor instance using just the auction ID from your application.

```mermaid
graph LR
    subgraph "ID Generation"
        Name["'auction-123'"]
        Hash["SHA-256 Hash"]
        ID["Durable Object ID"]
    end
    
    Name -->|idFromName| Hash
    Hash -->|Truncate| ID
    
    style Name fill:#e3f2fd,stroke:#1976d2
    style ID fill:#c8e6c9,stroke:#2e7d32,stroke-width:2px
```

**Important:** The same name always produces the same ID. This is how multiple Workers across multiple edge locations can all route to the same Durable Object instance.

---

## Stubs: The Proxy System

Once you have an ID, you create a "stub" — a proxy object that forwards requests:

```typescript
async function placeBid(env: Env, auctionId: string, bid: BidRequest) {
  // Get the ID for this auction
  const id = env.AUCTION_ACTOR.idFromName(auctionId);
  
  // Create a stub (proxy)
  const stub = env.AUCTION_ACTOR.get(id);
  
  // Forward the request - this goes to the single instance
  const response = await stub.fetch('http://actor/bid', {
    method: 'POST',
    body: JSON.stringify(bid),
  });
  
  return response.json();
}
```

The stub handles:
- Routing to the correct Cloudflare location
- Network transport
- Instance creation if it doesn't exist
- Request queuing if the instance is busy

You don't manage any of this. The runtime does.

```mermaid
sequenceDiagram
    participant Worker
    participant Stub
    participant Runtime
    participant DO as Durable Object
    
    Worker->>Stub: stub.fetch('/bid')
    Stub->>Runtime: Route to correct location
    
    alt Instance exists
        Runtime->>DO: Forward request
    else Instance hibernated
        Runtime->>DO: Wake and forward
    else Instance never created
        Runtime->>DO: Create and forward
    end
    
    DO-->>Runtime: Response
    Runtime-->>Stub: Response
    Stub-->>Worker: Response
```

---

## Persistent Storage

Each Durable Object has its own isolated key-value storage:

```typescript
class AuctionActor extends DurableObject {
  private state: AuctionState | null = null;
  
  private async loadState(): Promise<void> {
    if (this.state) return; // Already loaded
    
    const stored = await this.ctx.storage.get<AuctionState>('state');
    this.state = stored || null;
  }
  
  private async saveState(): Promise<void> {
    if (this.state) {
      await this.ctx.storage.put('state', this.state);
    }
  }
  
  async handleBid(request: Request): Promise<Response> {
    await this.loadState();
    
    // ... process bid ...
    
    await this.saveState();
    return new Response(JSON.stringify({ success: true }));
  }
}
```

### Storage Characteristics

| Feature | Behaviour |
| ------- | --------- |
| **Durability** | Writes survive restarts, crashes, upgrades |
| **Consistency** | Strongly consistent within the object |
| **Capacity** | No documented limit (I've stored megabytes) |
| **Speed** | Single-digit ms for small values |
| **Transactions** | Supports multi-key atomic operations |

### The Transaction API

For atomic multi-key operations:

```typescript
await this.ctx.storage.transaction(async (txn) => {
  const balance = await txn.get<number>('balance') || 0;
  const hold = await txn.get<number>('hold') || 0;
  
  await txn.put('balance', balance - amount);
  await txn.put('hold', hold + amount);
});
```

All operations in the transaction succeed or fail together.

---

## Hibernation: Sleeping Between Requests

Durable Objects don't run continuously. They "hibernate" when idle:

```mermaid
stateDiagram-v2
    [*] --> Hibernated: Created
    Hibernated --> Active: Request arrives
    Active --> Processing: Handle request
    Processing --> Active: Request complete
    Active --> Hibernated: Idle timeout (~10s)
    
    note right of Hibernated: No CPU usage<br/>No billing
    note right of Active: CPU active<br/>Billing applies
```

**Why this matters:**
- You don't pay for idle time
- State must be persisted, not just held in memory
- In-memory caches are lost on hibernation

### The Gotcha I Hit

My first implementation cached state in a class property:

```typescript
class AuctionActor extends DurableObject {
  private state: AuctionState | null = null;  // Oops
  
  async handleBid(request: Request) {
    // First request after hibernation: state is null!
    // I was checking state without loading from storage
    if (!this.state) {
      return new Response('Auction not found', { status: 404 });
    }
  }
}
```

After hibernation, class properties reset to their initial values. Always load from storage.

---

## Hibernatable WebSockets

Standard WebSockets keep your Durable Object running continuously. Hibernatable WebSockets allow the object to sleep while maintaining the connection:

```typescript
class AuctionActor extends DurableObject {
  
  async handleWebSocket(request: Request): Promise<Response> {
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    
    // Accept with hibernation support
    this.ctx.acceptWebSocket(server);
    
    return new Response(null, { status: 101, webSocket: client });
  }
  
  // Called when message arrives (wakes from hibernation)
  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer) {
    await this.loadState();
    const data = JSON.parse(message as string);
    // Handle message...
  }
  
  // Called when connection closes
  async webSocketClose(ws: WebSocket, code: number, reason: string) {
    // Clean up...
  }
  
  // Broadcast to all connected clients
  private broadcast(message: unknown): void {
    const sockets = this.ctx.getWebSockets();
    const payload = JSON.stringify(message);
    
    for (const socket of sockets) {
      try {
        socket.send(payload);
      } catch {
        // Socket probably closed, will be cleaned up
      }
    }
  }
}
```

### How Hibernatable WebSockets Work

```mermaid
sequenceDiagram
    participant Client
    participant Runtime
    participant DO as Durable Object
    
    Client->>Runtime: WebSocket connect
    Runtime->>DO: Wake, call fetch()
    DO->>Runtime: Accept WebSocket
    DO-->>Client: Connection established
    
    Note over DO: Object hibernates
    Note over Runtime: Connection held by runtime
    
    Client->>Runtime: Send message
    Runtime->>DO: Wake, call webSocketMessage()
    DO->>DO: Process message
    DO->>Client: Send response
    
    Note over DO: Object hibernates again
```

The runtime maintains the WebSocket connection while the object sleeps. When a message arrives, the object wakes, processes it, and can hibernate again.

---

## Alarms: Scheduled Wake-ups

Durable Objects can schedule future wake-ups:

```typescript
class AuctionActor extends DurableObject {
  
  async scheduleAuctionEnd(endTime: Date): Promise<void> {
    await this.ctx.storage.setAlarm(endTime.getTime());
  }
  
  // Called when alarm fires
  async alarm(): Promise<void> {
    await this.loadState();
    
    if (this.state?.status === 'active') {
      await this.closeAuction();
    }
  }
}
```

I use alarms for:
- Auction end times
- Anti-sniping extensions
- Demo bot bid timing

**Limitation:** Only one alarm per object. If you need multiple, track them in storage and set the alarm for the earliest one.

---

## Actor-to-Actor Communication

Durable Objects can call other Durable Objects:

```typescript
class AuctionActor extends DurableObject<Env> {
  
  async placeBid(bidderId: string, amount: number): Promise<BidResult> {
    // Call the bidder's wallet actor
    const walletId = this.env.WALLET_ACTOR.idFromName(bidderId);
    const wallet = this.env.WALLET_ACTOR.get(walletId);
    
    // Place hold on funds
    const holdResult = await wallet.fetch('http://wallet/hold', {
      method: 'POST',
      body: JSON.stringify({
        auctionId: this.state!.id,
        amount: amount,
      }),
    });
    
    if (!holdResult.ok) {
      return { success: false, reason: 'Insufficient funds' };
    }
    
    // Hold successful, record bid
    this.state!.currentBid = amount;
    this.state!.highestBidderId = bidderId;
    await this.saveState();
    
    return { success: true };
  }
}
```

```mermaid
sequenceDiagram
    participant Client
    participant API as API Worker
    participant AA as AuctionActor
    participant WA as WalletActor
    
    Client->>API: POST /auctions/123/bid
    API->>AA: stub.fetch('/bid')
    AA->>WA: stub.fetch('/hold')
    WA->>WA: Check balance, place hold
    WA-->>AA: Hold confirmed
    AA->>AA: Update bid state
    AA-->>API: Bid accepted
    API-->>Client: 200 OK
    
    style AA fill:#e3f2fd,stroke:#1976d2,stroke-width:2px
    style WA fill:#e8f5e9,stroke:#4caf50,stroke-width:2px
```

---

## What I Chose Not to Build

### Central Coordinator Actor

I considered a "CoordinatorActor" that would manage all auction lifecycle events, routing messages to the appropriate auction actors.

**Why I rejected it:** It becomes a bottleneck and single point of failure. The API Worker already does routing. Adding another layer adds latency without benefit.

### Actor Pools

Some actor frameworks support actor pools for load distribution. I could have built "BidCollectorActor" pools that aggregate bids before forwarding to the main auction actor.

**Why I rejected it:** Cloudflare's infrastructure handles thousands of requests per second to a single Durable Object. I've never needed more. Premature complexity.

### Custom Persistence Layer

I could have used D1 exclusively for state, treating Durable Objects as pure compute.

**Why I rejected it:** The built-in storage is faster (same location as compute), simpler (no schema), and sufficient for actor state. I use D1 for queries (list auctions, search), not actor state.

---

## Gotchas I Discovered

### 1. Constructor Runs on Every Wake

```typescript
class AuctionActor extends DurableObject {
  private cache = new Map(); // Reset on every wake!
  
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // This runs every time the object wakes from hibernation
    // Don't do expensive work here
  }
}
```

**Solution:** Lazy-load in request handlers, not constructor.

### 2. fetch() URL Host Doesn't Matter

```typescript
// These all work identically:
stub.fetch('http://actor/bid');
stub.fetch('http://anything/bid');
stub.fetch('http://localhost/bid');
```

The host is ignored. Only the path matters. I use descriptive hosts for readability: `http://auction/bid`, `http://wallet/hold`.

### 3. Stubs Are Cheap, Create Freely

```typescript
// This is fine:
for (const userId of userIds) {
  const stub = env.WALLET_ACTOR.get(env.WALLET_ACTOR.idFromName(userId));
  await stub.fetch('/notify', { method: 'POST', body: message });
}
```

Stub creation is lightweight. Don't cache stubs to "save" creation overhead.

### 4. Storage Operations Are Fast But Not Free

```typescript
// Inefficient: multiple round trips
const a = await this.ctx.storage.get('a');
const b = await this.ctx.storage.get('b');
const c = await this.ctx.storage.get('c');

// Efficient: single round trip
const values = await this.ctx.storage.get(['a', 'b', 'c']);
```

Batch your storage operations when possible.

---

## The Measured Outcome

After building with Durable Objects:

**Expected results:**
- Single-instance guarantee would simplify code
- Storage API would be sufficient for actor state
- WebSocket hibernation would reduce costs

**Actual results:**
- **Code simplicity:** 40% less concurrency-related code vs. my Redis prototype
- **Storage performance:** p50: 2ms, p95: 5ms for reads; p50: 4ms, p95: 8ms for writes
- **WebSocket costs:** £0/month (hibernation means no CPU during idle)
- **Cold start:** ~15ms for hibernated object wake

**Surprising discoveries:**
- The alarm API is surprisingly useful for domain logic (auction timers, not just infrastructure)
- Actor-to-actor latency is low enough (~5ms) for synchronous coordination
- The 10-second hibernation timeout is actually fine; state loads in 2ms

---

## The Core Principle

Durable Objects implement actors correctly: single instance, sequential processing, persistent state. The implementation details (hibernation, stubs, alarms) serve this core guarantee.

When you design around this guarantee, you stop writing defensive concurrent code. You write straightforward sequential code that happens to run in a distributed system.

---

## What's Next

Durable Objects give us actors. But actors with mutable state can still lose history. What if we could reconstruct any past state? What if every change was a permanent record?

**Next: [Part 3 — Event Sourcing: The Audit Trail That Saved Me](03-event-sourcing.md)**

How event sourcing complements actors, including:
- Append-only event logs
- State reconstruction from events
- The audit trail that caught a production bug

---

**Questions about Durable Objects?** The documentation is good but doesn't cover all edge cases. Happy to discuss specific scenarios you're trying to solve.
