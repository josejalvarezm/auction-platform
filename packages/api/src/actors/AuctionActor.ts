import { DurableObject } from 'cloudflare:workers';
import type { AuctionState, AuctionStatus, Bid, BidResult, AuctionCategory } from '@auction/shared';
import { generateId } from '@auction/shared';

interface AuctionActorEnv {
  WALLET_ACTOR: DurableObjectNamespace;
  PAYMENT_SAGA_ACTOR: DurableObjectNamespace;
  BOT_ACTOR: DurableObjectNamespace;
  DB: D1Database;
}

interface DemoBot {
  userId: string;
  displayName: string;
  strategy: 'aggressive' | 'conservative' | 'sniper' | 'random';
  maxBid: number;
  bidIncrement: number;
  reactionDelayMs: number;
  active: boolean;
}

interface Subscriber {
  subscriberId: string;
  subscriberType: 'bot' | 'webhook' | 'analytics';
}

// ============================================================================
// EVENT SOURCING TYPES
// ============================================================================

/**
 * Event types for auction lifecycle
 * Each event is an immutable fact that happened
 */
type AuctionEventType =
  | 'AUCTION_CREATED'
  | 'BID_PLACED'
  | 'BID_REJECTED'
  | 'AUCTION_EXTENDED'
  | 'AUCTION_STARTED'
  | 'AUCTION_ENDED'
  | 'AUCTION_SOLD'
  | 'AUCTION_UNSOLD'
  | 'AUCTION_CANCELLED';

/**
 * Event envelope - wraps each event with metadata
 */
interface AuctionEventEnvelope {
  id: string;
  auctionId: string;
  type: AuctionEventType;
  data: unknown;
  timestamp: Date;
  version: number; // Sequence number for ordering
}

/**
 * Event data payloads
 */
interface AuctionCreatedData {
  id: string;
  sellerId: string;
  sellerName: string;
  title: string;
  description: string;
  imageUrl: string | null;
  category: AuctionCategory;
  startingPrice: number;
  reservePrice: number | null;
  startTime: Date;
  endTime: Date;
  antiSnipingExtensionMinutes: number;
}

interface BidPlacedData {
  bid: Bid;
  previousBid: Bid | null;
}

interface BidRejectedData {
  bidderId: string;
  bidderName: string;
  amount: number;
  reason: string;
}

interface AuctionExtendedData {
  previousEndTime: Date;
  newEndTime: Date;
  reason: 'anti_sniping';
  triggeringBidId: string;
}

interface AuctionEndedData {
  winnerId: string | null;
  winnerName: string | null;
  finalPrice: number | null;
  reserveMet: boolean;
}

/**
 * Snapshot for hybrid event sourcing
 * Stores state at a specific version to avoid full replay
 */
interface StateSnapshot {
  state: AuctionState;
  atVersion: number;
}

/**
 * AuctionActor - Durable Object managing single auction lifecycle
 * 
 * Responsibilities:
 * - Manages auction state via EVENT SOURCING
 * - Validates bids
 * - Enforces anti-sniping rules
 * - Broadcasts bid updates
 * - Runs demo bots (via alarms)
 * 
 * EVENT SOURCING PATTERN:
 * - All state changes are recorded as immutable events
 * - Current state is derived by replaying events
 * - Snapshots are taken periodically for performance
 * - On crash, state is recovered by loading snapshot + replaying recent events
 * 
 * Note: Uses hibernatable WebSockets with ctx.getWebSockets() for proper
 * session management across hibernation cycles.
 */
export class AuctionActor extends DurableObject<AuctionActorEnv> {
  private state: AuctionState | null = null;
  private events: AuctionEventEnvelope[] = [];  // Event log (immutable)
  private eventCount: number = 0;               // Total events stored
  private snapshotVersion: number = 0;          // Version of last snapshot
  private demoBots: DemoBot[] = [];
  private subscribers: Subscriber[] = [];
  
  // Snapshot every N events for performance
  private static readonly SNAPSHOT_INTERVAL = 50;
  
  constructor(ctx: DurableObjectState, env: AuctionActorEnv) {
    super(ctx, env);
  }
  
  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname;
    
    // Check for WebSocket upgrade first (can come from various paths)
    const upgradeHeader = request.headers.get('Upgrade');
    if (upgradeHeader === 'websocket') {
      return this.handleWebSocket(request);
    }
    
    switch (path) {
      case '/init':
        return this.handleInit(request);
      case '/state':
        return this.handleGetState();
      case '/bid':
        return this.handleBid(request);
      case '/cancel':
        return this.handleCancel();
      case '/close':
        return this.handleClose();
      case '/websocket':
        return this.handleWebSocket(request);
      case '/start-bots':
        return this.handleStartBots(request);
      case '/stop-bots':
        return this.handleStopBots();
      case '/subscribe':
        return this.handleSubscribe(request);
      case '/unsubscribe':
        return this.handleUnsubscribe(request);
      case '/events':
        return this.handleGetEvents();
      default:
        return new Response('Not Found', { status: 404 });
    }
  }
  
  /**
   * Get event log for auditing/debugging
   */
  private async handleGetEvents(): Promise<Response> {
    await this.loadState();
    
    return new Response(JSON.stringify({
      auctionId: this.state?.id,
      eventCount: this.eventCount,
      snapshotVersion: this.snapshotVersion,
      events: this.events,
    }), {
      headers: { 'Content-Type': 'application/json' },
    });
  }
  
  /**
   * Initialize auction state via AUCTION_CREATED event
   */
  private async handleInit(request: Request): Promise<Response> {
    const data = await request.json() as Partial<AuctionState>;
    
    // Create auction via event (not direct state mutation)
    const eventData: AuctionCreatedData = {
      id: data.id!,
      sellerId: data.sellerId!,
      sellerName: data.sellerName!,
      title: data.title!,
      description: data.description || '',
      imageUrl: data.imageUrl || null,
      category: (data.category as AuctionCategory) || 'other',
      startingPrice: data.startingPrice!,
      reservePrice: data.reservePrice || null,
      startTime: new Date(data.startTime!),
      endTime: new Date(data.endTime!),
      antiSnipingExtensionMinutes: data.antiSnipingExtensionMinutes || 5,
    };
    
    await this.appendEvent('AUCTION_CREATED', eventData);
    
    // Schedule auction start/end alarms
    await this.scheduleAlarms();
    
    return new Response(JSON.stringify({ success: true }), {
      headers: { 'Content-Type': 'application/json' },
    });
  }
  
  /**
   * Get current auction state
   */
  private async handleGetState(): Promise<Response> {
    await this.loadState();
    
    if (!this.state) {
      return new Response(JSON.stringify({ error: 'Auction not found' }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    
    return new Response(JSON.stringify(this.state), {
      headers: { 'Content-Type': 'application/json' },
    });
  }
  
  /**
   * Place a bid
   */
  private async handleBid(request: Request): Promise<Response> {
    await this.loadState();
    
    if (!this.state) {
      return new Response(JSON.stringify({ error: { code: 'AUCTION_NOT_FOUND', message: 'Auction not found' } }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    
    const data = await request.json() as {
      bidderId: string;
      bidderName: string;
      amount: number;
    };
    
    // Validate auction is active
    if (!['active', 'ending'].includes(this.state.status)) {
      return new Response(JSON.stringify({ error: { code: 'AUCTION_NOT_ACTIVE', message: 'Auction is not accepting bids' } }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    
    // Validate not seller
    if (data.bidderId === this.state.sellerId) {
      return new Response(JSON.stringify({ error: { code: 'CANNOT_BID_OWN_AUCTION', message: 'Cannot bid on your own auction' } }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    
    // Validate bid amount
    const minimumBid = this.state.currentBid 
      ? this.state.currentBid.amount + 100 // Minimum increment £1
      : this.state.startingPrice;
    
    if (data.amount < minimumBid) {
      return new Response(JSON.stringify({ error: { code: 'BID_TOO_LOW', message: `Bid must be at least ${minimumBid / 100}` } }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    
    // Hold funds in bidder's wallet
    if (this.env.WALLET_ACTOR) {
      const walletId = this.env.WALLET_ACTOR.idFromName(data.bidderId);
      const wallet = this.env.WALLET_ACTOR.get(walletId);
      
      const holdResponse = await wallet.fetch(new Request('http://internal/hold', {
        method: 'POST',
        body: JSON.stringify({
          auctionId: this.state.id,
          amount: data.amount,
        }),
      }));
      
      if (!holdResponse.ok) {
        const holdError = await holdResponse.json() as { error?: { message?: string } };
        return new Response(JSON.stringify({ error: { code: 'INSUFFICIENT_BALANCE', message: holdError.error?.message || 'Insufficient balance' } }), {
          status: 400,
          headers: { 'Content-Type': 'application/json' },
        });
      }
    }
    
    // Release previous bidder's hold
    if (this.state.currentBid && this.env.WALLET_ACTOR) {
      const prevWalletId = this.env.WALLET_ACTOR.idFromName(this.state.currentBid.bidderId);
      const prevWallet = this.env.WALLET_ACTOR.get(prevWalletId);
      
      await prevWallet.fetch(new Request('http://internal/release', {
        method: 'POST',
        body: JSON.stringify({
          auctionId: this.state.id,
        }),
      }));
    }
    
    // Create bid
    const bid: Bid = {
      id: generateId(),
      bidderId: data.bidderId,
      bidderName: data.bidderName,
      amount: data.amount,
      timestamp: new Date(),
      holdId: generateId(),
    };
    
    // Record bid via event (NOT direct state mutation)
    const previousBid = this.state.currentBid;
    await this.appendEvent('BID_PLACED', {
      bid,
      previousBid,
    } as BidPlacedData);
    
    // Anti-sniping: extend if bid in last 5 minutes
    let newEndTime: Date | undefined;
    const timeUntilEnd = this.state.endTime.getTime() - Date.now();
    const antiSnipingThreshold = this.state.antiSnipingExtensionMinutes * 60 * 1000;
    
    if (timeUntilEnd < antiSnipingThreshold && timeUntilEnd > 0) {
      newEndTime = new Date(Date.now() + antiSnipingThreshold);
      
      // Record extension via event
      await this.appendEvent('AUCTION_EXTENDED', {
        previousEndTime: new Date(Date.now() + timeUntilEnd),
        newEndTime,
        reason: 'anti_sniping',
        triggeringBidId: bid.id,
      } as AuctionExtendedData);
      
      // Reschedule end alarm
      await this.ctx.storage.deleteAlarm();
      await this.ctx.storage.setAlarm(newEndTime.getTime());
    }
    
    // Broadcast to subscribers
    this.broadcast({
      type: 'bid',
      auctionId: this.state.id,
      bid,
      newEndTime,
    });
    
    // Notify outbid user
    if (previousBid) {
      this.notifyOutbid(previousBid.bidderId, previousBid.amount, bid.amount);
    }
    
    const result: BidResult = {
      success: true,
      bid,
      newEndTime,
    };
    
    return new Response(JSON.stringify(result), {
      headers: { 'Content-Type': 'application/json' },
    });
  }
  
  /**
   * Cancel auction via AUCTION_CANCELLED event
   */
  private async handleCancel(): Promise<Response> {
    await this.loadState();
    
    if (!this.state) {
      return new Response(JSON.stringify({ error: 'Auction not found' }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    
    if (this.state.bidHistory.length > 0) {
      return new Response(JSON.stringify({ error: 'Cannot cancel auction with bids' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    
    // Record cancellation via event
    await this.appendEvent('AUCTION_CANCELLED', {});
    await this.ctx.storage.deleteAlarm();
    
    return new Response(JSON.stringify({ success: true }), {
      headers: { 'Content-Type': 'application/json' },
    });
  }
  
  /**
   * Close auction via AUCTION_ENDED/SOLD/UNSOLD events
   */
  private async handleClose(): Promise<Response> {
    await this.loadState();
    
    if (!this.state) {
      return new Response(JSON.stringify({ error: 'Auction not found' }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    
    // Determine outcome
    const hasWinner = this.state.currentBid !== null;
    const reserveMet = !this.state.reservePrice || 
      (this.state.currentBid !== null && this.state.currentBid.amount >= this.state.reservePrice);
    
    // Record auction end via event
    const endData: AuctionEndedData = {
      winnerId: hasWinner && reserveMet ? this.state.currentBid!.bidderId : null,
      winnerName: hasWinner && reserveMet ? this.state.currentBid!.bidderName : null,
      finalPrice: hasWinner && reserveMet ? this.state.currentBid!.amount : null,
      reserveMet: reserveMet ?? false,
    };
    
    if (hasWinner && reserveMet) {
      await this.appendEvent('AUCTION_ENDED', endData);
      // Note: Will transition to AUCTION_SOLD when payment saga completes
      
      // Trigger payment saga for settlement
      try {
        const sagaId = this.env.PAYMENT_SAGA_ACTOR.idFromName(`saga-${this.state.id}`);
        const saga = this.env.PAYMENT_SAGA_ACTOR.get(sagaId);
        
        // Get seller info from D1
        const auctionData = await this.env.DB.prepare(
          'SELECT seller_id, (SELECT display_name FROM users WHERE id = seller_id) as seller_name FROM auctions WHERE id = ?'
        ).bind(this.state.id).first<{ seller_id: string; seller_name: string }>();
        
        if (auctionData) {
          await saga.fetch(new Request('http://internal/start', {
            method: 'POST',
            body: JSON.stringify({
              auctionId: this.state.id,
              winnerId: this.state.currentBid!.bidderId,
              winnerName: this.state.currentBid!.bidderName,
              sellerId: auctionData.seller_id,
              sellerName: auctionData.seller_name,
              amount: this.state.currentBid!.amount,
            }),
          }));
          console.log(`[AuctionActor] Started payment saga for auction ${this.state.id}`);
        }
      } catch (err) {
        console.error('[AuctionActor] Failed to start payment saga:', err);
        // Don't fail the close, saga can be retried
      }
    } else {
      await this.appendEvent('AUCTION_UNSOLD', endData);
      
      // Release any held funds back to bidders
      if (this.state.currentBid) {
        try {
          const walletId = this.env.WALLET_ACTOR.idFromName(this.state.currentBid.bidderId);
          const wallet = this.env.WALLET_ACTOR.get(walletId);
          await wallet.fetch(new Request('http://internal/release', {
            method: 'POST',
            body: JSON.stringify({ auctionId: this.state.id }),
          }));
        } catch (err) {
          console.error('[AuctionActor] Failed to release funds:', err);
        }
      }
    }
    
    // Broadcast auction ended
    this.broadcast({
      type: 'auction_ended',
      auctionId: this.state.id,
      winnerId: endData.winnerId,
      finalPrice: endData.finalPrice,
    });
    
    return new Response(JSON.stringify({ 
      success: true,
      status: this.state.status,
      winnerId: endData.winnerId,
    }), {
      headers: { 'Content-Type': 'application/json' },
    });
  }
  
  /**
   * Handle WebSocket upgrade
   */
  private async handleWebSocket(request: Request): Promise<Response> {
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    
    this.ctx.acceptWebSocket(server);
    // Note: We don't need this.sessions anymore - using ctx.getWebSockets() instead
    console.log(`[AuctionActor] WebSocket connected for auction ${this.state?.id || 'unknown'}`);
    
    return new Response(null, {
      status: 101,
      webSocket: client,
    });
  }
  
  /**
   * WebSocket message handler
   */
  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    if (typeof message !== 'string') return;
    
    try {
      const data = JSON.parse(message);
      
      if (data.type === 'ping') {
        ws.send(JSON.stringify({ type: 'pong' }));
      }
    } catch {
      // Ignore invalid messages
    }
  }
  
  /**
   * WebSocket close handler
   */
  async webSocketClose(ws: WebSocket): Promise<void> {
    // No need to manage sessions set - ctx.getWebSockets() handles this automatically
    console.log(`[AuctionActor] WebSocket disconnected for auction ${this.state?.id || 'unknown'}`);
  }
  
  /**
   * Alarm handler - for scheduled events (start, end)
   */
  async alarm(): Promise<void> {
    await this.loadState();
    
    if (!this.state) return;
    
    const now = Date.now();
    
    // Check if auction should start
    if (this.state.status === 'scheduled' && now >= this.state.startTime.getTime()) {
      // Record start via event
      await this.appendEvent('AUCTION_STARTED', {});
      
      this.broadcast({
        type: 'auction_started',
        auctionId: this.state.id,
      });
      
      // Schedule end alarm
      await this.ctx.storage.setAlarm(this.state.endTime.getTime());
      return;
    }
    
    // Check if auction should end
    if (['active', 'ending'].includes(this.state.status) && now >= this.state.endTime.getTime()) {
      await this.handleClose();
      return;
    }
    
    // Run demo bots if active
    await this.runDemoBots();
  }
  
  /**
   * Start demo bots for this auction
   */
  private async handleStartBots(request: Request): Promise<Response> {
    const data = await request.json() as { bots: DemoBot[] };
    
    this.demoBots = data.bots;
    await this.ctx.storage.put('demoBots', this.demoBots);
    
    // Schedule bot alarm (runs every 2 seconds)
    await this.scheduleBotAlarm();
    
    return new Response(JSON.stringify({ success: true, botsStarted: this.demoBots.length }), {
      headers: { 'Content-Type': 'application/json' },
    });
  }
  
  /**
   * Stop demo bots
   */
  private async handleStopBots(): Promise<Response> {
    this.demoBots = [];
    await this.ctx.storage.delete('demoBots');
    
    return new Response(JSON.stringify({ success: true }), {
      headers: { 'Content-Type': 'application/json' },
    });
  }
  
  /**
   * Handle subscriber registration (Pub/Sub Lite pattern)
   * Subscribers receive push notifications for auction events
   */
  private async handleSubscribe(request: Request): Promise<Response> {
    await this.loadSubscribers();
    
    const data = await request.json() as Subscriber;
    
    // Check if already subscribed
    const exists = this.subscribers.some(s => s.subscriberId === data.subscriberId);
    if (!exists) {
      this.subscribers.push(data);
      await this.ctx.storage.put('subscribers', this.subscribers);
      console.log(`[AuctionActor] Subscriber added: ${data.subscriberId} (${data.subscriberType})`);
    }
    
    return new Response(JSON.stringify({ success: true }), {
      headers: { 'Content-Type': 'application/json' },
    });
  }
  
  /**
   * Handle subscriber removal
   */
  private async handleUnsubscribe(request: Request): Promise<Response> {
    await this.loadSubscribers();
    
    const data = await request.json() as { subscriberId: string };
    
    this.subscribers = this.subscribers.filter(s => s.subscriberId !== data.subscriberId);
    await this.ctx.storage.put('subscribers', this.subscribers);
    console.log(`[AuctionActor] Subscriber removed: ${data.subscriberId}`);
    
    return new Response(JSON.stringify({ success: true }), {
      headers: { 'Content-Type': 'application/json' },
    });
  }
  
  /**
   * Load subscribers from storage
   */
  private async loadSubscribers(): Promise<void> {
    if (this.subscribers.length === 0) {
      this.subscribers = await this.ctx.storage.get('subscribers') || [];
    }
  }
  
  /**
   * Schedule next bot alarm
   */
  private async scheduleBotAlarm(): Promise<void> {
    await this.loadState();
    if (!this.state) return;
    
    // Load bots from storage
    if (this.demoBots.length === 0) {
      this.demoBots = await this.ctx.storage.get('demoBots') || [];
    }
    
    // Only schedule if bots are active and auction is running
    if (this.demoBots.length > 0 && ['active', 'ending'].includes(this.state.status)) {
      const now = Date.now();
      const nextBotRun = now + 2000; // 2 seconds
      const auctionEnd = this.state.endTime.getTime();
      
      // Schedule whichever comes first: bot run or auction end
      await this.ctx.storage.setAlarm(Math.min(nextBotRun, auctionEnd));
    }
  }
  
  /**
   * Run demo bots logic
   */
  private async runDemoBots(): Promise<void> {
    await this.loadState();
    if (!this.state) return;
    
    // Load bots from storage
    if (this.demoBots.length === 0) {
      this.demoBots = await this.ctx.storage.get('demoBots') || [];
    }
    
    if (this.demoBots.length === 0) return;
    if (!['active', 'ending'].includes(this.state.status)) return;
    
    const currentBid = this.state.currentBid?.amount || this.state.startingPrice;
    const timeLeft = this.state.endTime.getTime() - Date.now();
    
    // Find a bot that wants to bid
    for (const bot of this.demoBots) {
      if (!bot.active) continue;
      if (this.state.currentBid?.bidderId === bot.userId) continue;
      
      const myBid = currentBid + bot.bidIncrement;
      if (myBid > bot.maxBid) continue;
      
      let shouldBid = false;
      
      switch (bot.strategy) {
        case 'aggressive':
          shouldBid = true;
          break;
        case 'conservative':
          shouldBid = Math.random() > (myBid / bot.maxBid) * 0.7;
          break;
        case 'sniper':
          shouldBid = timeLeft < 30000;
          break;
        case 'random':
          shouldBid = Math.random() > 0.4;
          break;
      }
      
      if (shouldBid) {
        // Place bid using wallet from env
        const walletId = this.env.WALLET_ACTOR.idFromName(bot.userId);
        const wallet = this.env.WALLET_ACTOR.get(walletId);
        
        // Hold funds
        const holdResponse = await wallet.fetch(new Request('http://internal/hold', {
          method: 'POST',
          body: JSON.stringify({
            auctionId: this.state.id,
            amount: myBid,
          }),
        }));
        
        if (holdResponse.ok) {
          // Release previous bidder's hold
          if (this.state.currentBid) {
            const prevWalletId = this.env.WALLET_ACTOR.idFromName(this.state.currentBid.bidderId);
            const prevWallet = this.env.WALLET_ACTOR.get(prevWalletId);
            await prevWallet.fetch(new Request('http://internal/release', {
              method: 'POST',
              body: JSON.stringify({ auctionId: this.state.id }),
            }));
          }
          
          // Record the bid via event
          const bid: Bid = {
            id: generateId(),
            bidderId: bot.userId,
            bidderName: bot.displayName,
            amount: myBid,
            timestamp: new Date(),
            holdId: generateId(),
          };
          
          const previousBid = this.state.currentBid;
          await this.appendEvent('BID_PLACED', {
            bid,
            previousBid,
          } as BidPlacedData);
          
          // Anti-sniping extension
          const timeUntilEnd = this.state.endTime.getTime() - Date.now();
          const antiSnipingThreshold = this.state.antiSnipingExtensionMinutes * 60 * 1000;
          
          if (timeUntilEnd < antiSnipingThreshold && timeUntilEnd > 0) {
            const newEndTime = new Date(Date.now() + antiSnipingThreshold);
            await this.appendEvent('AUCTION_EXTENDED', {
              previousEndTime: this.state.endTime,
              newEndTime,
              reason: 'anti_sniping',
              triggeringBidId: bid.id,
            } as AuctionExtendedData);
          }
          
          // Broadcast using same format as regular bids
          this.broadcast({
            type: 'bid',
            auctionId: this.state.id,
            bid: {
              id: bid.id,
              bidderId: bid.bidderId,
              bidderName: bid.bidderName,
              amount: bid.amount,
              timestamp: bid.timestamp,
            },
            newEndTime: this.state.endTime,
          });
          
          // Notify outbid user
          if (previousBid) {
            this.notifyOutbid(previousBid.bidderId, previousBid.amount, bid.amount);
          }
          
          console.log(`[BOT ${bot.displayName}] Placed bid: £${(myBid / 100).toFixed(2)}`);
        }
        
        break; // Only one bot bids per cycle
      }
    }
    
    // Schedule next bot run
    await this.scheduleBotAlarm();
  }

  // ============================================================================
  // EVENT SOURCING IMPLEMENTATION
  // ============================================================================

  /**
   * Load state using hybrid event sourcing:
   * 1. Load snapshot (if exists) for fast startup
   * 2. Replay any events after the snapshot
   * 
   * This is the KEY to crash recovery - after a crash:
   * - Cloudflare restarts the actor on next request
   * - loadState() reconstructs state from events
   * - No data loss!
   */
  private async loadState(): Promise<void> {
    if (this.state) return; // Already loaded this session
    
    // Step 1: Try to load snapshot for fast startup
    const snapshot = await this.ctx.storage.get<StateSnapshot>('snapshot');
    
    if (snapshot) {
      this.state = this.deserializeState(snapshot.state);
      this.snapshotVersion = snapshot.atVersion;
      console.log(`[AuctionActor] Loaded snapshot at version ${this.snapshotVersion}`);
    }
    
    // Step 2: Get total event count
    this.eventCount = await this.ctx.storage.get<number>('eventCount') || 0;
    
    // Step 3: Replay events after snapshot
    if (this.eventCount > this.snapshotVersion) {
      const eventsToReplay = this.eventCount - this.snapshotVersion;
      console.log(`[AuctionActor] Replaying ${eventsToReplay} events after snapshot`);
      
      // Load events after snapshot
      const keys: string[] = [];
      for (let i = this.snapshotVersion + 1; i <= this.eventCount; i++) {
        keys.push(`event:${i}`);
      }
      
      const eventMap = await this.ctx.storage.get<AuctionEventEnvelope>(keys);
      const events = Array.from(eventMap.values())
        .filter(e => e !== undefined)
        .sort((a, b) => a.version - b.version);
      
      // Replay each event to reconstruct current state
      for (const event of events) {
        this.applyEvent(event);
        this.events.push(event);
      }
      
      console.log(`[AuctionActor] State reconstructed. Current bid: £${this.state?.currentBid?.amount ? (this.state.currentBid.amount / 100).toFixed(2) : 'none'}`);
    }
  }

  /**
   * Append a new event to the log
   * This is the ONLY way state changes happen
   */
  private async appendEvent(
    type: AuctionEventType,
    data: unknown
  ): Promise<AuctionEventEnvelope> {
    // Create event envelope
    const version = this.eventCount + 1;
    const event: AuctionEventEnvelope = {
      id: generateId(),
      auctionId: this.state?.id || 'unknown',
      type,
      data,
      timestamp: new Date(),
      version,
    };
    
    // Store event (immutable - never updated)
    await this.ctx.storage.put(`event:${version}`, event);
    await this.ctx.storage.put('eventCount', version);
    
    // Update in-memory state
    this.eventCount = version;
    this.events.push(event);
    
    // Apply event to derive new state
    this.applyEvent(event);
    
    // Take snapshot periodically for performance
    if (version % AuctionActor.SNAPSHOT_INTERVAL === 0) {
      await this.saveSnapshot();
    } else {
      // Always save current state for faster reads
      await this.ctx.storage.put('state', this.state);
    }
    
    console.log(`[AuctionActor] Event ${type} v${version} appended`);
    return event;
  }

  /**
   * Apply a single event to derive new state
   * This is a PURE REDUCER - no side effects, just state transformation
   */
  private applyEvent(event: AuctionEventEnvelope): void {
    switch (event.type) {
      case 'AUCTION_CREATED': {
        const data = event.data as AuctionCreatedData;
        this.state = {
          id: data.id,
          sellerId: data.sellerId,
          sellerName: data.sellerName,
          title: data.title,
          description: data.description,
          imageUrl: data.imageUrl,
          category: data.category,
          startingPrice: data.startingPrice,
          reservePrice: data.reservePrice,
          currentBid: null,
          bidHistory: [],
          status: this.determineInitialStatus(new Date(data.startTime)),
          startTime: new Date(data.startTime),
          endTime: new Date(data.endTime),
          antiSnipingExtensionMinutes: data.antiSnipingExtensionMinutes,
          createdAt: new Date(event.timestamp),
          updatedAt: new Date(event.timestamp),
        };
        break;
      }

      case 'BID_PLACED': {
        const data = event.data as BidPlacedData;
        if (!this.state) break;
        
        // Deserialize bid dates
        const bid: Bid = {
          ...data.bid,
          timestamp: new Date(data.bid.timestamp),
        };
        
        this.state.currentBid = bid;
        this.state.bidHistory.push(bid);
        this.state.updatedAt = new Date(event.timestamp);
        break;
      }

      case 'AUCTION_EXTENDED': {
        const data = event.data as AuctionExtendedData;
        if (!this.state) break;
        
        this.state.endTime = new Date(data.newEndTime);
        this.state.status = 'ending';
        this.state.updatedAt = new Date(event.timestamp);
        break;
      }

      case 'AUCTION_STARTED': {
        if (!this.state) break;
        this.state.status = 'active';
        this.state.updatedAt = new Date(event.timestamp);
        break;
      }

      case 'AUCTION_ENDED': {
        if (!this.state) break;
        this.state.status = 'closed';
        this.state.updatedAt = new Date(event.timestamp);
        break;
      }

      case 'AUCTION_SOLD': {
        if (!this.state) break;
        this.state.status = 'sold';
        this.state.updatedAt = new Date(event.timestamp);
        break;
      }

      case 'AUCTION_UNSOLD': {
        if (!this.state) break;
        this.state.status = 'unsold';
        this.state.updatedAt = new Date(event.timestamp);
        break;
      }

      case 'AUCTION_CANCELLED': {
        if (!this.state) break;
        this.state.status = 'cancelled';
        this.state.updatedAt = new Date(event.timestamp);
        break;
      }

      case 'BID_REJECTED': {
        // Rejected bids don't change state but are recorded for audit
        break;
      }
    }
  }

  /**
   * Save a snapshot for faster loading
   */
  private async saveSnapshot(): Promise<void> {
    if (!this.state) return;
    
    const snapshot: StateSnapshot = {
      state: this.state,
      atVersion: this.eventCount,
    };
    
    await this.ctx.storage.put('snapshot', snapshot);
    await this.ctx.storage.put('state', this.state); // Keep for backward compat
    this.snapshotVersion = this.eventCount;
    
    console.log(`[AuctionActor] Snapshot saved at version ${this.eventCount}`);
  }

  /**
   * Deserialize state from storage (handle Date objects)
   */
  private deserializeState(stored: AuctionState): AuctionState {
    return {
      ...stored,
      startTime: new Date(stored.startTime),
      endTime: new Date(stored.endTime),
      createdAt: new Date(stored.createdAt),
      updatedAt: new Date(stored.updatedAt),
      currentBid: stored.currentBid ? {
        ...stored.currentBid,
        timestamp: new Date(stored.currentBid.timestamp),
      } : null,
      bidHistory: stored.bidHistory.map(bid => ({
        ...bid,
        timestamp: new Date(bid.timestamp),
      })),
    };
  }

  /**
   * Get all events for debugging/audit
   */
  async getEvents(): Promise<AuctionEventEnvelope[]> {
    await this.loadState();
    return this.events;
  }
  
  /**
   * Determine initial status based on start time
   */
  private determineInitialStatus(startTime: Date): AuctionStatus {
    const now = Date.now();
    if (now >= startTime.getTime()) {
      return 'active';
    }
    return 'scheduled';
  }
  
  /**
   * Schedule alarms for auction start/end
   */
  private async scheduleAlarms(): Promise<void> {
    if (!this.state) return;
    
    const now = Date.now();
    
    if (this.state.status === 'scheduled' && now < this.state.startTime.getTime()) {
      await this.ctx.storage.setAlarm(this.state.startTime.getTime());
    } else if (['active', 'ending'].includes(this.state.status)) {
      await this.ctx.storage.setAlarm(this.state.endTime.getTime());
    }
  }
  
  /**
   * Broadcast message to all connected clients
   * Uses ctx.getWebSockets() for hibernatable WebSocket support
   * Also pushes to registered subscribers (Pub/Sub Lite pattern)
   */
  private broadcast(message: object): void {
    const data = JSON.stringify(message);
    // Use getWebSockets() to get all connected sockets - this works across hibernation
    const sockets = this.ctx.getWebSockets();
    console.log(`[AuctionActor] Broadcasting to ${sockets.length} connected clients:`, message);
    for (const ws of sockets) {
      try {
        ws.send(data);
      } catch (e) {
        console.log('[AuctionActor] Failed to send to websocket:', e);
      }
    }
    
    // Push to subscribers (Pub/Sub Lite)
    this.pushToSubscribers(message);
  }
  
  /**
   * Push event to all registered subscribers (Pub/Sub Lite pattern)
   * This is the key to eliminating polling - actors push events directly
   */
  private async pushToSubscribers(event: object): Promise<void> {
    await this.loadSubscribers();
    
    if (this.subscribers.length === 0) return;
    
    console.log(`[AuctionActor] Pushing event to ${this.subscribers.length} subscribers`);
    
    // Push to each subscriber in parallel
    const pushPromises = this.subscribers.map(async (subscriber) => {
      try {
        if (subscriber.subscriberType === 'bot' && this.env.BOT_ACTOR) {
          const botId = this.env.BOT_ACTOR.idFromName(subscriber.subscriberId);
          const bot = this.env.BOT_ACTOR.get(botId);
          await bot.fetch(new Request('http://internal/event', {
            method: 'POST',
            body: JSON.stringify(event),
          }));
        }
        // Future: Add webhook, analytics subscriber types here
      } catch (err) {
        console.log(`[AuctionActor] Failed to push to subscriber ${subscriber.subscriberId}:`, err);
        // Don't remove subscriber on failure - they may recover
      }
    });
    
    // Fire and forget - don't block on subscriber responses
    Promise.all(pushPromises).catch(() => {});
  }
  
  /**
   * Notify a user they've been outbid
   */
  private notifyOutbid(userId: string, theirBid: number, winningBid: number): void {
    // In a real implementation, this would send a notification
    // For now, just broadcast to all (client filters by user)
    this.broadcast({
      type: 'outbid',
      auctionId: this.state!.id,
      yourBid: theirBid,
      winningBid,
    });
  }
}
