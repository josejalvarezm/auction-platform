import { Hono } from 'hono';
import type { Env } from '../index';
import { hashPassword } from '../middleware/auth';

export const demoRoutes = new Hono<{ Bindings: Env }>();

// Demo users with pre-funded wallets
const DEMO_USERS = [
  { id: 'seller-sam', email: 'seller@demo.auction', displayName: 'Seller Sam', balance: 0 },
  { id: 'bidder-alice', email: 'alice@demo.auction', displayName: 'Bidder Alice', balance: 100000 }, // £1000
  { id: 'bidder-bob', email: 'bob@demo.auction', displayName: 'Bidder Bob', balance: 50000 }, // £500
  { id: 'bidder-charlie', email: 'charlie@demo.auction', displayName: 'Bidder Charlie', balance: 200000 }, // £2000
  { id: 'bidder-diana', email: 'diana@demo.auction', displayName: 'Bidder Diana', balance: 10000 }, // £100
  { id: 'observer-otto', email: 'observer@demo.auction', displayName: 'Observer Otto', balance: 0 },
];

const DEMO_AUCTIONS = [
  {
    id: 'auction-1',
    sellerId: 'seller-sam',
    title: 'Vintage TypeScript Book (1st Edition)',
    description: 'A rare first edition of the TypeScript handbook, signed by Anders Hejlsberg himself.',
    startingPrice: 5000, // £50
    reservePrice: 10000, // £100
    durationMinutes: 10,
  },
  {
    id: 'auction-2',
    sellerId: 'seller-sam',
    title: 'Rare Actor Model Diagram (Signed)',
    description: 'Original hand-drawn actor model architecture diagram from the early days of Erlang.',
    startingPrice: 10000, // £100
    reservePrice: null,
    durationMinutes: 15,
  },
];

/**
 * POST /api/demo/reset
 * Reset demo to initial state
 */
demoRoutes.post('/reset', async (c) => {
  const passwordHash = await hashPassword('demo123');
  
  // Clear existing demo data
  await c.env.DB.prepare('DELETE FROM transactions WHERE user_id LIKE ?').bind('%demo%').run();
  await c.env.DB.prepare('DELETE FROM auctions WHERE seller_id = ?').bind('seller-sam').run();
  await c.env.DB.prepare('DELETE FROM users WHERE email LIKE ?').bind('%@demo.auction').run();
  
  // Seed demo users
  for (const user of DEMO_USERS) {
    await c.env.DB.prepare(`
      INSERT INTO users (id, email, password_hash, display_name)
      VALUES (?, ?, ?, ?)
    `).bind(user.id, user.email, passwordHash, user.displayName).run();
    
    // Initialize wallet
    const walletId = c.env.WALLET_ACTOR.idFromName(user.id);
    const wallet = c.env.WALLET_ACTOR.get(walletId);
    await wallet.fetch(new Request('http://internal/init', {
      method: 'POST',
      body: JSON.stringify({ userId: user.id, balance: user.balance }),
    }));
  }
  
  // Seed demo auctions
  for (const auction of DEMO_AUCTIONS) {
    const startTime = new Date();
    const endTime = new Date(startTime.getTime() + auction.durationMinutes * 60 * 1000);
    
    await c.env.DB.prepare(`
      INSERT INTO auctions (id, seller_id, seller_name, title, description, starting_price, reserve_price, start_time, end_time, status)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'active')
    `).bind(
      auction.id,
      auction.sellerId,
      'Seller Sam',
      auction.title,
      auction.description,
      auction.startingPrice,
      auction.reservePrice,
      startTime.toISOString(),
      endTime.toISOString()
    ).run();
    
    // Initialize auction actor
    const auctionDOId = c.env.AUCTION_ACTOR.idFromName(auction.id);
    const auctionDO = c.env.AUCTION_ACTOR.get(auctionDOId);
    await auctionDO.fetch(new Request('http://internal/init', {
      method: 'POST',
      body: JSON.stringify({
        id: auction.id,
        sellerId: auction.sellerId,
        sellerName: 'Seller Sam',
        title: auction.title,
        description: auction.description,
        imageUrl: null,
        startingPrice: auction.startingPrice,
        reservePrice: auction.reservePrice,
        startTime,
        endTime,
        antiSnipingExtensionMinutes: 5,
        createdAt: startTime,
      }),
    }));
  }
  
  return c.json({
    success: true,
    data: {
      message: 'Demo reset to initial state',
      users: DEMO_USERS.map(u => ({ email: u.email, displayName: u.displayName, balance: u.balance })),
      auctions: DEMO_AUCTIONS.map(a => ({ id: a.id, title: a.title })),
    },
  });
});

/**
 * POST /api/demo/users/:userId/fund
 * Add funds to a user's wallet
 */
demoRoutes.post('/users/:userId/fund', async (c) => {
  const userId = c.req.param('userId');
  const body = await c.req.json();
  const amount = body.amount || 10000; // Default £100
  
  const walletId = c.env.WALLET_ACTOR.idFromName(userId);
  const wallet = c.env.WALLET_ACTOR.get(walletId);
  
  await wallet.fetch(new Request('http://internal/deposit', {
    method: 'POST',
    body: JSON.stringify({
      amount,
      reference: 'demo-fund',
      description: 'Demo funding',
    }),
  }));
  
  return c.json({
    success: true,
    data: { userId, amountAdded: amount },
  });
});

/**
 * POST /api/demo/auctions/:auctionId/simulate-bid
 * Simulate a bid from any user
 */
demoRoutes.post('/auctions/:auctionId/simulate-bid', async (c) => {
  const auctionId = c.req.param('auctionId');
  const body = await c.req.json();
  const { bidderId, bidderName, amount } = body;
  
  const auctionDOId = c.env.AUCTION_ACTOR.idFromName(auctionId);
  const auctionDO = c.env.AUCTION_ACTOR.get(auctionDOId);
  
  const response = await auctionDO.fetch(new Request('http://internal/bid', {
    method: 'POST',
    body: JSON.stringify({
      bidderId,
      bidderName: bidderName || bidderId,
      amount,
      walletActorNamespace: c.env.WALLET_ACTOR,
    }),
  }));
  
  const result = await response.json();
  
  return c.json({
    success: response.ok,
    data: result,
  });
});

/**
 * POST /api/demo/auctions/quick
 * Create a quick demo auction
 */
demoRoutes.post('/auctions/quick', async (c) => {
  const body = await c.req.json();
  const {
    title = 'Quick Demo Auction',
    startingPrice = 5000,
    durationSeconds = 120, // 2 minutes default
  } = body;
  
  const auctionId = `quick-${Date.now()}`;
  const startTime = new Date();
  const endTime = new Date(startTime.getTime() + durationSeconds * 1000);
  
  await c.env.DB.prepare(`
    INSERT INTO auctions (id, seller_id, seller_name, title, description, starting_price, start_time, end_time, status)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active')
  `).bind(
    auctionId,
    'seller-sam',
    'Seller Sam',
    title,
    'Quick demo auction for testing',
    startingPrice,
    startTime.toISOString(),
    endTime.toISOString()
  ).run();
  
  const auctionDOId = c.env.AUCTION_ACTOR.idFromName(auctionId);
  const auctionDO = c.env.AUCTION_ACTOR.get(auctionDOId);
  await auctionDO.fetch(new Request('http://internal/init', {
    method: 'POST',
    body: JSON.stringify({
      id: auctionId,
      sellerId: 'seller-sam',
      sellerName: 'Seller Sam',
      title,
      description: 'Quick demo auction for testing',
      imageUrl: null,
      startingPrice,
      reservePrice: null,
      startTime,
      endTime,
      antiSnipingExtensionMinutes: 1,
      createdAt: startTime,
    }),
  }));
  
  return c.json({
    success: true,
    data: {
      auctionId,
      title,
      startingPrice,
      endsAt: endTime,
      durationSeconds,
    },
  });
});
// ============================================
// BOT MODE - Event-driven bidding (Pub/Sub Lite)
// ============================================
// 
// ARCHITECTURE: Bots are now Durable Objects that subscribe to auction events
// Instead of polling, the AuctionActor pushes events to BotActors
// 
// Benefits:
// - Zero latency: bots react immediately to bids
// - No wasted cycles: bots only run when events arrive
// - Scalable: thousands of bots without increased load
// - Free tier friendly: fewer DO invocations

interface BotConfig {
  id: string;
  userId: string;
  displayName: string;
  strategy: 'aggressive' | 'conservative' | 'sniper' | 'random';
  maxBid: number;
  bidIncrement: number;
  reactionDelayMs: number;
  active: boolean;
}

// Track active bot DOs for cleanup
const activeBotDOs = new Map<string, string[]>();

const BOT_PRESETS: Omit<BotConfig, 'id' | 'active'>[] = [
  { userId: 'bidder-bob', displayName: 'Bob 🤖', strategy: 'aggressive', maxBid: 15000, bidIncrement: 500, reactionDelayMs: 2000 },
  { userId: 'bidder-charlie', displayName: 'Charlie 🤖', strategy: 'sniper', maxBid: 25000, bidIncrement: 1000, reactionDelayMs: 500 },
  { userId: 'bidder-diana', displayName: 'Diana 🤖', strategy: 'conservative', maxBid: 8000, bidIncrement: 250, reactionDelayMs: 5000 },
];

/**
 * POST /api/demo/bots/start
 * Start bot mode for an auction using Pub/Sub Lite pattern
 * Creates BotActor DOs that subscribe to auction events
 */
demoRoutes.post('/bots/start', async (c) => {
  const body = await c.req.json();
  const { auctionId, bots = ['aggressive', 'sniper'] } = body;
  
  if (!auctionId) {
    return c.json({ success: false, error: 'auctionId required' }, 400);
  }
  
  // Create bot instances based on requested strategies
  const botInstances: BotConfig[] = bots.map((strategy: string, index: number) => {
    const preset = BOT_PRESETS.find(b => b.strategy === strategy) || BOT_PRESETS[index % BOT_PRESETS.length];
    return {
      ...preset,
      id: `bot-${auctionId}-${Date.now()}-${index}`,
      active: true,
    };
  });
  
  // Track bot IDs for cleanup
  const botIds: string[] = [];
  
  // Create BotActor DOs for each bot (event-driven, no polling!)
  for (const bot of botInstances) {
    const botDOId = c.env.BOT_ACTOR.idFromName(bot.id);
    const botDO = c.env.BOT_ACTOR.get(botDOId);
    
    await botDO.fetch(new Request('http://internal/init', {
      method: 'POST',
      body: JSON.stringify({
        botId: bot.id,
        auctionId,
        config: {
          userId: bot.userId,
          displayName: bot.displayName,
          strategy: bot.strategy,
          maxBid: bot.maxBid,
          bidIncrement: bot.bidIncrement,
          reactionDelayMs: bot.reactionDelayMs,
        },
      }),
    }));
    
    botIds.push(bot.id);
  }
  
  activeBotDOs.set(auctionId, botIds);
  
  // Place initial bid to trigger the event chain
  // (Bots will react to this bid and subsequent ones via push events)
  const auctionDOId = c.env.AUCTION_ACTOR.idFromName(auctionId);
  const auctionDO = c.env.AUCTION_ACTOR.get(auctionDOId);
  
  // Get current state to check if we need an initial bid
  const stateResponse = await auctionDO.fetch(new Request('http://internal/state'));
  if (stateResponse.ok) {
    const state = await stateResponse.json() as { currentBid: { amount: number } | null; startingPrice: number };
    
    // If no bids yet, have first bot place initial bid to start the chain
    if (!state.currentBid) {
      const firstBot = botInstances[0];
      await auctionDO.fetch(new Request('http://internal/bid', {
        method: 'POST',
        body: JSON.stringify({
          bidderId: firstBot.userId,
          bidderName: firstBot.displayName,
          amount: state.startingPrice,
        }),
      }));
    }
  }
  
  return c.json({
    success: true,
    data: {
      auctionId,
      botsActive: botInstances.length,
      architecture: 'pub-sub-lite', // Flag indicating new architecture
      bots: botInstances.map(b => ({
        id: b.id,
        name: b.displayName,
        strategy: b.strategy,
        maxBid: b.maxBid,
      })),
    },
  });
});

/**
 * POST /api/demo/bots/stop
 * Stop all bots for an auction (Pub/Sub Lite version)
 */
demoRoutes.post('/bots/stop', async (c) => {
  const body = await c.req.json();
  const { auctionId } = body;
  
  const stopBotsForAuction = async (aId: string) => {
    const botIds = activeBotDOs.get(aId) || [];
    for (const botId of botIds) {
      try {
        const botDOId = c.env.BOT_ACTOR.idFromName(botId);
        const botDO = c.env.BOT_ACTOR.get(botDOId);
        await botDO.fetch(new Request('http://internal/stop', { method: 'POST' }));
      } catch {
        // Ignore errors during cleanup
      }
    }
    activeBotDOs.delete(aId);
  };
  
  if (auctionId) {
    await stopBotsForAuction(auctionId);
  } else {
    // Stop all bots
    for (const aId of activeBotDOs.keys()) {
      await stopBotsForAuction(aId);
    }
  }
  
  return c.json({
    success: true,
    data: { message: auctionId ? `Bots stopped for ${auctionId}` : 'All bots stopped' },
  });
});

/**
 * GET /api/demo/bots/status
 * Get status of active bots (Pub/Sub Lite version)
 */
demoRoutes.get('/bots/status', async (c) => {
  const status: Record<string, { id: string; state: unknown }[]> = {};
  
  for (const [auctionId, botIds] of activeBotDOs.entries()) {
    const botsForAuction: { id: string; state: unknown }[] = [];
    
    for (const botId of botIds) {
      try {
        const botDOId = c.env.BOT_ACTOR.idFromName(botId);
        const botDO = c.env.BOT_ACTOR.get(botDOId);
        const stateResponse = await botDO.fetch(new Request('http://internal/state'));
        const state = await stateResponse.json();
        botsForAuction.push({ id: botId, state });
      } catch {
        botsForAuction.push({ id: botId, state: { error: 'Failed to fetch' } });
      }
    }
    
    status[auctionId] = botsForAuction;
  }
  
  return c.json({
    success: true,
    data: {
      activeAuctions: activeBotDOs.size,
      architecture: 'pub-sub-lite',
      bots: status,
    },
  });
});

// ============================================
// SCENARIO PRESETS - One-click demos
// ============================================

interface ScenarioConfig {
  id: string;
  name: string;
  description: string;
  icon: string;
  durationSeconds: number;
  startingPrice: number;
  reservePrice: number | null;
  bots: Array<{
    userId: string;
    displayName: string;
    strategy: 'aggressive' | 'conservative' | 'sniper' | 'random';
    maxBid: number;
    bidIncrement: number;
    reactionDelayMs: number;
  }>;
}

const DEMO_SCENARIOS: ScenarioConfig[] = [
  {
    id: 'bidding-war',
    name: 'Bidding War',
    description: 'Three aggressive bots compete fiercely for the win',
    icon: 'local_fire_department',
    durationSeconds: 90,
    startingPrice: 5000,
    reservePrice: null,
    bots: [
      { userId: 'bidder-alice', displayName: 'Alice', strategy: 'aggressive', maxBid: 15000, bidIncrement: 500, reactionDelayMs: 2000 },
      { userId: 'bidder-bob', displayName: 'Bob', strategy: 'aggressive', maxBid: 18000, bidIncrement: 750, reactionDelayMs: 1500 },
      { userId: 'bidder-charlie', displayName: 'Charlie', strategy: 'aggressive', maxBid: 20000, bidIncrement: 1000, reactionDelayMs: 2500 },
    ],
  },
  {
    id: 'the-sniper',
    name: 'The Sniper',
    description: 'Watch a sniper bot swoop in at the last second',
    icon: 'schedule',
    durationSeconds: 60,
    startingPrice: 5000,
    reservePrice: null,
    bots: [
      { userId: 'bidder-alice', displayName: 'Alice', strategy: 'conservative', maxBid: 8000, bidIncrement: 500, reactionDelayMs: 3000 },
      { userId: 'bidder-bob', displayName: 'Bob', strategy: 'conservative', maxBid: 10000, bidIncrement: 500, reactionDelayMs: 4000 },
      { userId: 'bidder-charlie', displayName: 'Charlie', strategy: 'sniper', maxBid: 25000, bidIncrement: 2000, reactionDelayMs: 500 },
    ],
  },
  {
    id: 'anti-sniping',
    name: 'Anti-Sniping Demo',
    description: 'Late bid triggers auction extension',
    icon: 'timer',
    durationSeconds: 45,
    startingPrice: 5000,
    reservePrice: null,
    bots: [
      { userId: 'bidder-alice', displayName: 'Alice', strategy: 'aggressive', maxBid: 12000, bidIncrement: 500, reactionDelayMs: 2000 },
      { userId: 'bidder-bob', displayName: 'Bob', strategy: 'sniper', maxBid: 15000, bidIncrement: 1000, reactionDelayMs: 800 },
    ],
  },
  {
    id: 'reserve-not-met',
    name: 'Reserve Not Met',
    description: 'Bids come in but reserve price is not reached',
    icon: 'block',
    durationSeconds: 45,
    startingPrice: 5000,
    reservePrice: 25000, // High reserve
    bots: [
      { userId: 'bidder-alice', displayName: 'Alice', strategy: 'aggressive', maxBid: 10000, bidIncrement: 500, reactionDelayMs: 2000 },
      { userId: 'bidder-bob', displayName: 'Bob', strategy: 'aggressive', maxBid: 15000, bidIncrement: 750, reactionDelayMs: 2500 },
    ],
  },
];

/**
 * GET /api/demo/scenarios
 * Get available demo scenarios
 */
demoRoutes.get('/scenarios', async (c) => {
  return c.json({
    success: true,
    data: DEMO_SCENARIOS.map(s => ({
      id: s.id,
      name: s.name,
      description: s.description,
      icon: s.icon,
      durationSeconds: s.durationSeconds,
      botCount: s.bots.length,
    })),
  });
});

/**
 * POST /api/demo/run
 * Run a complete demo scenario (one-click)
 */
demoRoutes.post('/run', async (c) => {
  try {
    const body = await c.req.json();
    const { scenarioId = 'bidding-war' } = body;
    
    const scenario = DEMO_SCENARIOS.find(s => s.id === scenarioId);
    if (!scenario) {
      return c.json({ success: false, error: 'Invalid scenario' }, 400);
    }
    
    // Step 1: Stop any existing bots using Pub/Sub Lite cleanup
    for (const [aId, botIds] of activeBotDOs.entries()) {
      for (const botId of botIds) {
        try {
          const botDOId = c.env.BOT_ACTOR.idFromName(botId);
          const botDO = c.env.BOT_ACTOR.get(botDOId);
          await botDO.fetch(new Request('http://internal/stop', { method: 'POST' }));
        } catch {
          // Ignore cleanup errors
        }
      }
    }
    activeBotDOs.clear();
    
    // Step 2: Reset demo data
    const passwordHash = await hashPassword('demo123');
    
    await c.env.DB.prepare('DELETE FROM transactions WHERE user_id LIKE ?').bind('bidder-%').run();
    await c.env.DB.prepare('DELETE FROM auctions WHERE id LIKE ?').bind('demo-%').run();
  
  // Ensure demo users exist with funds
  for (const user of DEMO_USERS) {
    await c.env.DB.prepare(`
      INSERT OR REPLACE INTO users (id, email, password_hash, display_name)
      VALUES (?, ?, ?, ?)
    `).bind(user.id, user.email, passwordHash, user.displayName).run();
    
    const walletId = c.env.WALLET_ACTOR.idFromName(user.id);
    const wallet = c.env.WALLET_ACTOR.get(walletId);
    await wallet.fetch(new Request('http://internal/init', {
      method: 'POST',
      body: JSON.stringify({ userId: user.id, balance: user.balance }),
    }));
  }
  
  // Step 3: Create the demo auction
  const auctionId = `demo-${Date.now()}`;
  const startTime = new Date();
  const endTime = new Date(startTime.getTime() + scenario.durationSeconds * 1000);
  
  await c.env.DB.prepare(`
    INSERT INTO auctions (id, seller_id, seller_name, title, description, starting_price, reserve_price, start_time, end_time, status)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'active')
  `).bind(
    auctionId,
    'seller-sam',
    'Seller Sam',
    `Demo: ${scenario.name}`,
    scenario.description,
    scenario.startingPrice,
    scenario.reservePrice,
    startTime.toISOString(),
    endTime.toISOString()
  ).run();
  
  const auctionDOId = c.env.AUCTION_ACTOR.idFromName(auctionId);
  const auctionDO = c.env.AUCTION_ACTOR.get(auctionDOId);
  await auctionDO.fetch(new Request('http://internal/init', {
    method: 'POST',
    body: JSON.stringify({
      id: auctionId,
      sellerId: 'seller-sam',
      sellerName: 'Seller Sam',
      title: `Demo: ${scenario.name}`,
      description: scenario.description,
      imageUrl: null,
      startingPrice: scenario.startingPrice,
      reservePrice: scenario.reservePrice,
      startTime,
      endTime,
      antiSnipingExtensionMinutes: 1, // Short for demo
      createdAt: startTime,
    }),
  }));
  
  // Step 4: Start bots using Pub/Sub Lite pattern (event-driven, no polling!)
  const botIds: string[] = [];
  
  for (let index = 0; index < scenario.bots.length; index++) {
    const bot = scenario.bots[index];
    const botId = `bot-${auctionId}-${index}`;
    
    const botDOId = c.env.BOT_ACTOR.idFromName(botId);
    const botDO = c.env.BOT_ACTOR.get(botDOId);
    
    await botDO.fetch(new Request('http://internal/init', {
      method: 'POST',
      body: JSON.stringify({
        botId,
        auctionId,
        config: {
          userId: bot.userId,
          displayName: bot.displayName,
          strategy: bot.strategy,
          maxBid: bot.maxBid,
          bidIncrement: bot.bidIncrement,
          reactionDelayMs: bot.reactionDelayMs,
        },
      }),
    }));
    
    botIds.push(botId);
  }
  
  activeBotDOs.set(auctionId, botIds);
  
  // Place initial bid to trigger the event chain
  const firstBot = scenario.bots[0];
  await auctionDO.fetch(new Request('http://internal/bid', {
    method: 'POST',
    body: JSON.stringify({
      bidderId: firstBot.userId,
      bidderName: firstBot.displayName,
      amount: scenario.startingPrice,
    }),
  }));
  
  return c.json({
    success: true,
    data: {
      scenario: scenario.name,
      auctionId,
      redirectUrl: `/auction/${auctionId}`,
      endsAt: endTime.toISOString(),
      durationSeconds: scenario.durationSeconds,
      architecture: 'pub-sub-lite',
      bots: scenario.bots.map(b => ({ name: b.displayName, strategy: b.strategy })),
    },
  });
  } catch (err) {
    console.error('[Demo Run Error]', err);
    return c.json({ success: false, error: String(err) }, 500);
  }
});