import { DurableObject } from 'cloudflare:workers';

interface BotActorEnv {
  AUCTION_ACTOR: DurableObjectNamespace;
  WALLET_ACTOR: DurableObjectNamespace;
}

interface BotConfig {
  userId: string;
  displayName: string;
  strategy: 'aggressive' | 'conservative' | 'sniper' | 'random';
  maxBid: number;
  bidIncrement: number;
  reactionDelayMs: number;
}

interface BotState {
  botId: string;
  config: BotConfig;
  auctionId: string;
  active: boolean;
  lastBidTime: number | null;
  totalBidsPlaced: number;
}

interface AuctionEvent {
  type: 'bid' | 'auction_ended' | 'auction_extended' | 'outbid';
  auctionId: string;
  bid?: {
    bidderId: string;
    bidderName: string;
    amount: number;
    timestamp: Date;
  };
  newEndTime?: Date;
  winnerId?: string;
  finalPrice?: number;
}

/**
 * BotActor - Durable Object representing a single demo bot
 * 
 * Implements the Pub/Sub Lite pattern:
 * - Subscribes to AuctionActor for bid events
 * - Receives push notifications when bids occur
 * - Makes autonomous bidding decisions based on strategy
 * - No polling - purely event-driven
 * 
 * Benefits over polling:
 * - Zero latency: reacts immediately to events
 * - No wasted cycles: only runs when events arrive
 * - Scales: thousands of bots without increased load
 * - Free tier friendly: fewer DO invocations
 */
export class BotActor extends DurableObject<BotActorEnv> {
  private state: BotState | null = null;
  
  constructor(ctx: DurableObjectState, env: BotActorEnv) {
    super(ctx, env);
  }
  
  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname;
    
    switch (path) {
      case '/init':
        return this.handleInit(request);
      case '/event':
        return this.handleEvent(request);
      case '/stop':
        return this.handleStop();
      case '/state':
        return this.handleGetState();
      default:
        return new Response('Not Found', { status: 404 });
    }
  }
  
  /**
   * Initialize bot with config and subscribe to auction
   */
  private async handleInit(request: Request): Promise<Response> {
    const data = await request.json() as {
      botId: string;
      auctionId: string;
      config: BotConfig;
    };
    
    this.state = {
      botId: data.botId,
      config: data.config,
      auctionId: data.auctionId,
      active: true,
      lastBidTime: null,
      totalBidsPlaced: 0,
    };
    
    await this.ctx.storage.put('state', this.state);
    
    // Subscribe to auction events
    await this.subscribeToAuction();
    
    console.log(`[BotActor ${data.config.displayName}] Initialized for auction ${data.auctionId} with ${data.config.strategy} strategy`);
    
    return new Response(JSON.stringify({ success: true }), {
      headers: { 'Content-Type': 'application/json' },
    });
  }
  
  /**
   * Handle incoming event from AuctionActor (push notification)
   */
  private async handleEvent(request: Request): Promise<Response> {
    await this.loadState();
    
    if (!this.state || !this.state.active) {
      return new Response(JSON.stringify({ success: true, action: 'ignored' }), {
        headers: { 'Content-Type': 'application/json' },
      });
    }
    
    const event = await request.json() as AuctionEvent;
    
    // Handle auction ended - deactivate bot
    if (event.type === 'auction_ended') {
      this.state.active = false;
      await this.ctx.storage.put('state', this.state);
      console.log(`[BotActor ${this.state.config.displayName}] Auction ended, deactivating`);
      return new Response(JSON.stringify({ success: true, action: 'deactivated' }), {
        headers: { 'Content-Type': 'application/json' },
      });
    }
    
    // Handle new bid - decide if we should counter-bid
    if (event.type === 'bid' && event.bid) {
      // Don't bid against ourselves
      if (event.bid.bidderId === this.state.config.userId) {
        return new Response(JSON.stringify({ success: true, action: 'our_bid' }), {
          headers: { 'Content-Type': 'application/json' },
        });
      }
      
      // Calculate response based on strategy
      const shouldBid = await this.evaluateBidStrategy(event);
      
      if (shouldBid) {
        // Schedule bid with reaction delay (using alarm for proper timing)
        const delayMs = this.state.config.reactionDelayMs;
        await this.ctx.storage.setAlarm(Date.now() + delayMs);
        
        // Store pending bid info
        await this.ctx.storage.put('pendingBid', {
          currentBidAmount: event.bid.amount,
          auctionEndTime: event.newEndTime,
        });
        
        return new Response(JSON.stringify({ success: true, action: 'bid_scheduled', delayMs }), {
          headers: { 'Content-Type': 'application/json' },
        });
      }
    }
    
    return new Response(JSON.stringify({ success: true, action: 'no_action' }), {
      headers: { 'Content-Type': 'application/json' },
    });
  }
  
  /**
   * Alarm handler - execute delayed bid
   */
  async alarm(): Promise<void> {
    await this.loadState();
    if (!this.state || !this.state.active) return;
    
    const pendingBid = await this.ctx.storage.get<{
      currentBidAmount: number;
      auctionEndTime?: Date;
    }>('pendingBid');
    
    if (!pendingBid) return;
    
    await this.ctx.storage.delete('pendingBid');
    
    // Place the bid
    await this.placeBid(pendingBid.currentBidAmount);
  }
  
  /**
   * Stop the bot
   */
  private async handleStop(): Promise<Response> {
    await this.loadState();
    
    if (this.state) {
      this.state.active = false;
      await this.ctx.storage.put('state', this.state);
      
      // Unsubscribe from auction
      await this.unsubscribeFromAuction();
    }
    
    return new Response(JSON.stringify({ success: true }), {
      headers: { 'Content-Type': 'application/json' },
    });
  }
  
  /**
   * Get bot state
   */
  private async handleGetState(): Promise<Response> {
    await this.loadState();
    
    return new Response(JSON.stringify(this.state), {
      headers: { 'Content-Type': 'application/json' },
    });
  }
  
  /**
   * Evaluate if bot should bid based on its strategy
   */
  private async evaluateBidStrategy(event: AuctionEvent): Promise<boolean> {
    if (!this.state || !event.bid) return false;
    
    const currentBid = event.bid.amount;
    const myBid = currentBid + this.state.config.bidIncrement;
    
    // Over budget
    if (myBid > this.state.config.maxBid) {
      console.log(`[BotActor ${this.state.config.displayName}] Over budget: ${myBid} > ${this.state.config.maxBid}`);
      return false;
    }
    
    // Calculate time left (if we have end time)
    let timeLeft = Infinity;
    if (event.newEndTime) {
      timeLeft = new Date(event.newEndTime).getTime() - Date.now();
    }
    
    switch (this.state.config.strategy) {
      case 'aggressive':
        // Always bid if under max
        return true;
        
      case 'conservative':
        // Higher chance to drop out as we approach max bid
        const nearMax = myBid / this.state.config.maxBid;
        return Math.random() > nearMax * 0.7;
        
      case 'sniper':
        // Only bid in last 30 seconds
        return timeLeft < 30000;
        
      case 'random':
        // 60% chance to bid
        return Math.random() > 0.4;
        
      default:
        return false;
    }
  }
  
  /**
   * Place a bid on the auction
   */
  private async placeBid(currentBidAmount: number): Promise<void> {
    if (!this.state) return;
    
    const myBid = currentBidAmount + this.state.config.bidIncrement;
    
    // Final check: still under budget?
    if (myBid > this.state.config.maxBid) {
      console.log(`[BotActor ${this.state.config.displayName}] Budget exceeded, not bidding`);
      return;
    }
    
    try {
      // Hold funds first
      const walletId = this.env.WALLET_ACTOR.idFromName(this.state.config.userId);
      const wallet = this.env.WALLET_ACTOR.get(walletId);
      
      const holdResponse = await wallet.fetch(new Request('http://internal/hold', {
        method: 'POST',
        body: JSON.stringify({
          auctionId: this.state.auctionId,
          amount: myBid,
        }),
      }));
      
      if (!holdResponse.ok) {
        console.log(`[BotActor ${this.state.config.displayName}] Insufficient funds for bid`);
        return;
      }
      
      // Place bid via AuctionActor
      const auctionId = this.env.AUCTION_ACTOR.idFromName(this.state.auctionId);
      const auction = this.env.AUCTION_ACTOR.get(auctionId);
      
      const bidResponse = await auction.fetch(new Request('http://internal/bid', {
        method: 'POST',
        body: JSON.stringify({
          bidderId: this.state.config.userId,
          bidderName: this.state.config.displayName,
          amount: myBid,
        }),
      }));
      
      if (bidResponse.ok) {
        this.state.lastBidTime = Date.now();
        this.state.totalBidsPlaced++;
        await this.ctx.storage.put('state', this.state);
        console.log(`[BotActor ${this.state.config.displayName}] Placed bid: £${(myBid / 100).toFixed(2)}`);
      } else {
        // Release hold if bid failed
        await wallet.fetch(new Request('http://internal/release', {
          method: 'POST',
          body: JSON.stringify({ auctionId: this.state.auctionId }),
        }));
        console.log(`[BotActor ${this.state.config.displayName}] Bid rejected`);
      }
    } catch (err) {
      console.error(`[BotActor ${this.state.config.displayName}] Error placing bid:`, err);
    }
  }
  
  /**
   * Subscribe to auction events
   */
  private async subscribeToAuction(): Promise<void> {
    if (!this.state) return;
    
    const auctionId = this.env.AUCTION_ACTOR.idFromName(this.state.auctionId);
    const auction = this.env.AUCTION_ACTOR.get(auctionId);
    
    await auction.fetch(new Request('http://internal/subscribe', {
      method: 'POST',
      body: JSON.stringify({
        subscriberId: this.state.botId,
        subscriberType: 'bot',
      }),
    }));
  }
  
  /**
   * Unsubscribe from auction events
   */
  private async unsubscribeFromAuction(): Promise<void> {
    if (!this.state) return;
    
    try {
      const auctionId = this.env.AUCTION_ACTOR.idFromName(this.state.auctionId);
      const auction = this.env.AUCTION_ACTOR.get(auctionId);
      
      await auction.fetch(new Request('http://internal/unsubscribe', {
        method: 'POST',
        body: JSON.stringify({
          subscriberId: this.state.botId,
        }),
      }));
    } catch {
      // Ignore errors during unsubscribe
    }
  }
  
  /**
   * Load state from storage
   */
  private async loadState(): Promise<void> {
    if (this.state) return;
    this.state = await this.ctx.storage.get('state') || null;
  }
}
