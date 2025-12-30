# Part 9: Pub/Sub Lite - Eliminating Polling with Event-Driven Actors

> **From Anti-Pattern to Architecture: How We Replaced Polling with Push Notifications**

## The Anti-Pattern We Found

During a code audit of our demo bot system, we discovered a classic anti-pattern lurking in `demo.ts`:

```typescript
// ❌ The old way: Polling every 3 seconds
const interval = setInterval(async () => {
  const stateResponse = await auctionDO.fetch(new Request('http://internal/state'));
  const auctionState = await stateResponse.json();
  
  // Check if bots should bid...
  // This runs even when nothing has changed!
}, 3000);
```

**What's wrong with this?**

1. **Wasted Resources**: The interval fires every 3 seconds regardless of whether anything happened
2. **Latency**: Best case, a bot reacts 0-3 seconds after a bid. That's an eternity in an auction!
3. **Doesn't Scale**: 100 bots = 100 intervals = 100 requests every 3 seconds
4. **Free Tier Killer**: Each poll is a Durable Object invocation (billable in production)

## The Solution: Pub/Sub Lite

We call it "Pub/Sub Lite" because it's lighter than a full message broker but captures the essence of publish-subscribe:

```
┌─────────────────────────────────────────────────────────────────┐
│                      PUB/SUB LITE PATTERN                       │
├─────────────────────────────────────────────────────────────────┤
│                                                                  │
│  ┌─────────────────┐         ┌─────────────────┐               │
│  │  AuctionActor   │         │   BotActor      │               │
│  │  (Publisher)    │         │   (Subscriber)  │               │
│  │                 │         │                 │               │
│  │  subscribers: [ │         │  auctionId      │               │
│  │    "bot-1",     │◄───────┤  config         │               │
│  │    "bot-2",     │ subscribe│  strategy      │               │
│  │    "bot-3"      │         │                 │               │
│  │  ]              │         └─────────────────┘               │
│  │                 │                                            │
│  │  On new bid:    │         ┌─────────────────┐               │
│  │  ┌────────────┐ │         │   BotActor      │               │
│  │  │ push event │──────────►│   receives:     │               │
│  │  │ to all     │ │         │   {type: 'bid'} │               │
│  │  │ subscribers│ │         │                 │               │
│  │  └────────────┘ │         │   → evaluates   │               │
│  │                 │         │   → maybe bids  │               │
│  └─────────────────┘         └─────────────────┘               │
│                                                                  │
└─────────────────────────────────────────────────────────────────┘
```

### Key Insight: Push, Don't Poll

Instead of bots constantly asking "did anything happen?", the auction tells them when something happens:

```typescript
// ✅ The new way: Event-driven
class AuctionActor {
  private subscribers: Subscriber[] = [];

  async placeBid(bid: Bid) {
    // Process bid...
    
    // Push to all subscribers (including bots)
    await this.pushToSubscribers({
      type: 'bid',
      auctionId: this.state.id,
      bid,
      newEndTime: this.state.endTime,
    });
  }

  private async pushToSubscribers(event: object) {
    for (const subscriber of this.subscribers) {
      if (subscriber.type === 'bot') {
        const botDO = this.env.BOT_ACTOR.get(
          this.env.BOT_ACTOR.idFromName(subscriber.id)
        );
        await botDO.fetch(new Request('http://internal/event', {
          method: 'POST',
          body: JSON.stringify(event),
        }));
      }
    }
  }
}
```

## Implementing BotActor

Each bot is now its own Durable Object that receives push events:

```typescript
export class BotActor extends DurableObject<BotActorEnv> {
  private state: BotState | null = null;

  // Called when AuctionActor pushes an event
  private async handleEvent(request: Request): Promise<Response> {
    const event = await request.json();

    if (event.type === 'bid') {
      // Don't bid against ourselves
      if (event.bid.bidderId === this.state.config.userId) {
        return Response.json({ action: 'our_bid' });
      }

      // Evaluate strategy
      if (this.shouldBid(event)) {
        // Schedule bid with reaction delay (using alarm)
        await this.ctx.storage.setAlarm(
          Date.now() + this.state.config.reactionDelayMs
        );
        await this.ctx.storage.put('pendingBid', {
          currentBidAmount: event.bid.amount,
        });
      }
    }

    if (event.type === 'auction_ended') {
      this.state.active = false;
      await this.ctx.storage.put('state', this.state);
    }

    return Response.json({ success: true });
  }

  // Alarm fires after reaction delay
  async alarm() {
    const pendingBid = await this.ctx.storage.get('pendingBid');
    if (pendingBid) {
      await this.placeBid(pendingBid.currentBidAmount);
      await this.ctx.storage.delete('pendingBid');
    }
  }
}
```

### Why Alarms for Reaction Delay?

Durable Objects hibernate when idle. Using `setTimeout` would:
1. Not survive hibernation
2. Prevent hibernation (keeping DO warm = billable)

Alarms are the Cloudflare-native way to schedule future work:

```typescript
// ❌ Bad: setTimeout doesn't survive hibernation
setTimeout(() => this.placeBid(), 2000);

// ✅ Good: Alarms persist across hibernation
await this.ctx.storage.setAlarm(Date.now() + 2000);
```

## The Subscriber Pattern

AuctionActor maintains a list of subscribers:

```typescript
interface Subscriber {
  subscriberId: string;
  subscriberType: 'bot' | 'webhook' | 'analytics';
}

class AuctionActor {
  private subscribers: Subscriber[] = [];

  private async handleSubscribe(request: Request): Promise<Response> {
    const data = await request.json();
    
    if (!this.subscribers.some(s => s.subscriberId === data.subscriberId)) {
      this.subscribers.push(data);
      await this.ctx.storage.put('subscribers', this.subscribers);
    }
    
    return Response.json({ success: true });
  }

  private async handleUnsubscribe(request: Request): Promise<Response> {
    const { subscriberId } = await request.json();
    
    this.subscribers = this.subscribers.filter(
      s => s.subscriberId !== subscriberId
    );
    await this.ctx.storage.put('subscribers', this.subscribers);
    
    return Response.json({ success: true });
  }
}
```

## Benefits Realized

### 1. Zero-Latency Reactions

Before: Bots react 0-3 seconds after a bid
After: Bots react instantly (plus their configured delay for realism)

```
Timeline Before (Polling):
─────────────────────────────────────
Bid placed          Bot polls          Bot sees bid    Bot bids
    │                   │                   │             │
    ├───── 0-3s ────────┼───────────────────┤             │
    │                   │                   │             │
─────────────────────────────────────

Timeline After (Push):
─────────────────────────────────────
Bid placed    Event pushed    Bot receives    Bot bids
    │              │              │              │
    ├── instant ───┤              │              │
    │              ├── instant ───┤              │
    │              │              ├── delay ─────┤
─────────────────────────────────────
```

### 2. Dramatic Reduction in DO Invocations

**Before**: With 3 bots polling every 3 seconds for a 90-second auction:
- 3 bots × 30 polls = 90 DO invocations (just for state checks!)

**After**: With Pub/Sub Lite for the same auction (assuming 20 bids):
- 20 bids × 3 push notifications = 60 DO invocations
- But only when events actually happen!

For a slower auction with 5 bids:
- Before: Still 90 polling calls
- After: 5 bids × 3 pushes = 15 DO invocations (83% reduction!)

### 3. Scalability

The pattern scales linearly with event rate, not observer count:

```
                    │ 10 bots  │ 100 bots │ 1000 bots
────────────────────┼──────────┼──────────┼───────────
Polling (3s)        │ 300/min  │ 3000/min │ 30000/min
Push (20 bids/min)  │ 200/min  │ 2000/min │ 20000/min
```

Both scale linearly, but push scales with *activity*, while polling scales with *time*.

### 4. Extensibility

The subscriber pattern isn't just for bots. Future uses:

```typescript
interface Subscriber {
  subscriberId: string;
  subscriberType: 'bot' | 'webhook' | 'analytics' | 'notification';
}

// Future: Push to analytics service
if (subscriber.subscriberType === 'analytics') {
  await fetch('https://analytics.example.com/events', {
    method: 'POST',
    body: JSON.stringify(event),
  });
}

// Future: Send real-time notifications
if (subscriber.subscriberType === 'notification') {
  const notificationService = this.env.NOTIFICATION_SERVICE.get(
    this.env.NOTIFICATION_SERVICE.idFromName(subscriber.subscriberId)
  );
  await notificationService.fetch(new Request('http://internal/push', {
    method: 'POST',
    body: JSON.stringify(event),
  }));
}
```

## Migration Path

Here's how we migrated from polling to Pub/Sub Lite:

### Step 1: Create BotActor

New Durable Object that subscribes to auction events:

```typescript
// packages/api/src/actors/BotActor.ts
export class BotActor extends DurableObject<BotActorEnv> {
  // ... implementation
}
```

### Step 2: Add Subscriber Pattern to AuctionActor

New routes and broadcast method:

```typescript
// In AuctionActor.ts
case '/subscribe':
  return this.handleSubscribe(request);
case '/unsubscribe':
  return this.handleUnsubscribe(request);

// In broadcast method:
private broadcast(message: object): void {
  // WebSocket clients (existing)
  for (const ws of this.ctx.getWebSockets()) {
    ws.send(JSON.stringify(message));
  }
  
  // Push to subscribers (new!)
  this.pushToSubscribers(message);
}
```

### Step 3: Update wrangler.toml

Add new Durable Object binding and migration:

```toml
[durable_objects]
bindings = [
  # ... existing
  { name = "BOT_ACTOR", class_name = "BotActor" }
]

[[migrations]]
tag = "v2"
new_sqlite_classes = ["BotActor"]
```

### Step 4: Update Demo Routes

Replace polling with BotActor creation:

```typescript
// Before: setInterval polling
// After: Create BotActor DOs that subscribe
for (const bot of bots) {
  const botDO = c.env.BOT_ACTOR.get(
    c.env.BOT_ACTOR.idFromName(bot.id)
  );
  await botDO.fetch(new Request('http://internal/init', {
    method: 'POST',
    body: JSON.stringify({ botId: bot.id, auctionId, config: bot }),
  }));
}
```

## Lessons Learned

### 1. Polling is Often a Symptom

When you find yourself polling, ask: "What event am I actually waiting for?"

If you can identify the event, you can usually push it instead.

### 2. Durable Objects Are Natural Publishers

Each DO owns its state and knows when it changes. That makes it the perfect place to push notifications.

### 3. Alarms Enable Async Reactions

For delayed reactions (like bot "thinking time"), use Durable Object alarms instead of setTimeout.

### 4. Start Simple, Add Types Later

Our initial Subscriber type only supports 'bot'. But the pattern is ready for 'webhook', 'analytics', etc.

## Before and After

### Before (Polling)
```typescript
// 🔴 Anti-pattern: Polling every 3 seconds
setInterval(async () => {
  const state = await auctionDO.fetch('/state');
  if (shouldBid(state)) {
    await auctionDO.fetch('/bid', { body: bid });
  }
}, 3000);
```

### After (Pub/Sub Lite)
```typescript
// 🟢 Pattern: Event-driven with push
class AuctionActor {
  async placeBid(bid) {
    // Process bid...
    await this.pushToSubscribers({ type: 'bid', bid });
  }
}

class BotActor {
  async handleEvent(event) {
    if (event.type === 'bid' && this.shouldBid(event)) {
      await this.ctx.storage.setAlarm(Date.now() + delay);
    }
  }
}
```

## What's Next?

In the final part of this series, we'll look at **cost analysis** - how all these patterns work together to keep our auction platform running on Cloudflare's free tier.

---

**Key Takeaway**: When you find yourself polling, stop and ask: "Can the source push instead?" In distributed systems with actors, the answer is almost always yes.

---

*Previous: [Part 8: CI/CD & Infrastructure as Code](./08-cicd-terraform.md)*
*Next: Part 10: Cost Analysis - Free Tier Optimization*

