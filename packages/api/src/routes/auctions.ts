import { Hono } from 'hono';
import type { Env } from '../index';
import { validateCreateAuctionInput, generateId, type AuctionSummary, type AuctionState, type AuctionCategory, AUCTION_CATEGORIES } from '@auction/shared';
import { authMiddleware } from '../middleware/auth';

export const auctionRoutes = new Hono<{ Bindings: Env }>();

// Valid category values
const validCategories = AUCTION_CATEGORIES.map(c => c.value);

/**
 * GET /api/auctions
 * List active auctions with optional category filter
 */
auctionRoutes.get('/', async (c) => {
  const page = parseInt(c.req.query('page') || '1');
  const limit = Math.min(parseInt(c.req.query('limit') || '20'), 100);
  const offset = (page - 1) * limit;
  const category = c.req.query('category') as AuctionCategory | undefined;
  
  // Validate category if provided
  if (category && !validCategories.includes(category)) {
    return c.json({
      success: false,
      error: { code: 'INVALID_CATEGORY', message: `Invalid category. Valid categories: ${validCategories.join(', ')}` },
    }, 400);
  }
  
  // Build query with optional category filter
  const categoryFilter = category ? 'AND category = ?' : '';
  const bindings = category ? [limit, offset, category] : [limit, offset];
  
  const result = await c.env.DB.prepare(`
    SELECT id, title, image_url, category, starting_price, status, end_time, seller_id,
           (SELECT display_name FROM users WHERE id = auctions.seller_id) as seller_name
    FROM auctions
    WHERE status IN ('active', 'ending') ${categoryFilter}
    ORDER BY end_time ASC
    LIMIT ? OFFSET ?
  `).bind(...(category ? [category, limit, offset] : [limit, offset])).all<{
    id: string;
    title: string;
    image_url: string | null;
    category: AuctionCategory;
    starting_price: number;
    status: string;
    end_time: string;
    seller_name: string;
  }>();
  
  const countQuery = category 
    ? c.env.DB.prepare(`SELECT COUNT(*) as total FROM auctions WHERE status IN ('active', 'ending') AND category = ?`).bind(category)
    : c.env.DB.prepare(`SELECT COUNT(*) as total FROM auctions WHERE status IN ('active', 'ending')`);
  const countResult = await countQuery.first<{ total: number }>();
  
  // Get current bid for each auction from Durable Objects
  const auctions: AuctionSummary[] = await Promise.all(
    (result.results || []).map(async (row) => {
      const auctionId = c.env.AUCTION_ACTOR.idFromName(row.id);
      const auction = c.env.AUCTION_ACTOR.get(auctionId);
      
      try {
        const response = await auction.fetch(new Request('http://internal/state'));
        const state = await response.json() as AuctionState;
        
        return {
          id: row.id,
          title: row.title,
          imageUrl: row.image_url,
          category: row.category || 'other',
          currentPrice: state.currentBid?.amount || row.starting_price,
          bidCount: state.bidHistory?.length || 0,
          status: state.status,
          endTime: new Date(row.end_time),
          sellerName: row.seller_name,
        };
      } catch {
        return {
          id: row.id,
          title: row.title,
          imageUrl: row.image_url,
          category: row.category || 'other',
          currentPrice: row.starting_price,
          bidCount: 0,
          status: row.status as AuctionSummary['status'],
          endTime: new Date(row.end_time),
          sellerName: row.seller_name,
        };
      }
    })
  );
  
  return c.json({
    success: true,
    data: {
      items: auctions,
      total: countResult?.total || 0,
      page,
      limit,
      hasMore: offset + auctions.length < (countResult?.total || 0),
    },
  });
});

/**
 * GET /api/auctions/:id
 * Get auction details
 */
auctionRoutes.get('/:id', async (c) => {
  const id = c.req.param('id');
  
  // Get auction from Durable Object
  const auctionDOId = c.env.AUCTION_ACTOR.idFromName(id);
  const auctionDO = c.env.AUCTION_ACTOR.get(auctionDOId);
  
  const response = await auctionDO.fetch(new Request('http://internal/state'));
  
  if (!response.ok) {
    return c.json({
      success: false,
      error: { code: 'AUCTION_NOT_FOUND', message: 'Auction not found' },
    }, 404);
  }
  
  const state = await response.json();
  
  return c.json({
    success: true,
    data: state,
  });
});

/**
 * POST /api/auctions
 * Create a new auction (requires auth)
 */
auctionRoutes.post('/', authMiddleware(), async (c) => {
  const user = c.get('user');
  const body = await c.req.json();
  
  // Validate input
  const validation = validateCreateAuctionInput(body);
  if (!validation.valid) {
    return c.json({
      success: false,
      error: { code: 'VALIDATION_ERROR', message: validation.errors.join(', ') },
    }, 400);
  }
  
  // Validate category if provided
  const category = (body.category as AuctionCategory) || 'other';
  if (!validCategories.includes(category)) {
    return c.json({
      success: false,
      error: { code: 'INVALID_CATEGORY', message: `Invalid category. Valid categories: ${validCategories.join(', ')}` },
    }, 400);
  }
  
  const auctionId = generateId();
  const now = new Date();
  
  // Insert into D1
  await c.env.DB.prepare(`
    INSERT INTO auctions (id, seller_id, title, description, image_url, category, starting_price, reserve_price, start_time, end_time, status)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'scheduled')
  `).bind(
    auctionId,
    user.id,
    body.title,
    body.description,
    body.imageUrl || null,
    category,
    body.startingPrice,
    body.reservePrice || null,
    new Date(body.startTime).toISOString(),
    new Date(body.endTime).toISOString()
  ).run();
  
  // Initialize Durable Object
  const auctionDOId = c.env.AUCTION_ACTOR.idFromName(auctionId);
  const auctionDO = c.env.AUCTION_ACTOR.get(auctionDOId);
  
  await auctionDO.fetch(new Request('http://internal/init', {
    method: 'POST',
    body: JSON.stringify({
      id: auctionId,
      sellerId: user.id,
      sellerName: user.displayName,
      title: body.title,
      description: body.description,
      imageUrl: body.imageUrl || null,
      category,
      startingPrice: body.startingPrice,
      reservePrice: body.reservePrice || null,
      startTime: new Date(body.startTime),
      endTime: new Date(body.endTime),
      antiSnipingExtensionMinutes: body.antiSnipingExtensionMinutes || 5,
      createdAt: now,
    }),
  }));
  
  return c.json({
    success: true,
    data: { id: auctionId },
  }, 201);
});

/**
 * GET /api/auctions/:id/events
 * Get event log for an auction (for debugging/auditing)
 */
auctionRoutes.get('/:id/events', async (c) => {
  const auctionId = c.req.param('id');
  
  const actorId = c.env.AUCTION_ACTOR.idFromName(auctionId);
  const actor = c.env.AUCTION_ACTOR.get(actorId);
  
  try {
    const response = await actor.fetch(new Request('http://internal/events'));
    const events = await response.json();
    
    return c.json({
      success: true,
      data: events,
    });
  } catch (err) {
    return c.json({
      success: false,
      error: { code: 'FETCH_ERROR', message: 'Failed to fetch events' },
    }, 500);
  }
});

/**
 * POST /api/auctions/:id/bids
 * Place a bid (requires auth)
 */
auctionRoutes.post('/:id/bids', authMiddleware(), async (c) => {
  const user = c.get('user');
  const auctionId = c.req.param('id');
  const body = await c.req.json();
  
  if (!body.amount || body.amount <= 0) {
    return c.json({
      success: false,
      error: { code: 'VALIDATION_ERROR', message: 'Valid bid amount required' },
    }, 400);
  }
  
  // Place bid via AuctionActor
  const auctionDOId = c.env.AUCTION_ACTOR.idFromName(auctionId);
  const auctionDO = c.env.AUCTION_ACTOR.get(auctionDOId);
  
  const response = await auctionDO.fetch(new Request('http://internal/bid', {
    method: 'POST',
    body: JSON.stringify({
      bidderId: user.id,
      bidderName: user.displayName,
      amount: body.amount,
    }),
  }));
  
  const result = await response.json() as { error?: { code: string; message: string } };
  
  if (!response.ok) {
    return c.json({
      success: false,
      error: result.error || { code: 'BID_FAILED', message: 'Failed to place bid' },
    }, response.status as 400 | 404 | 500);
  }
  
  return c.json({
    success: true,
    data: result,
  });
});

/**
 * DELETE /api/auctions/:id
 * Cancel an auction (only seller, only if no bids) (requires auth)
 */
auctionRoutes.delete('/:id', authMiddleware(), async (c) => {
  const user = c.get('user');
  const auctionId = c.req.param('id');
  
  // Get auction state
  const auctionDOId = c.env.AUCTION_ACTOR.idFromName(auctionId);
  const auctionDO = c.env.AUCTION_ACTOR.get(auctionDOId);
  
  const stateResponse = await auctionDO.fetch(new Request('http://internal/state'));
  const state = await stateResponse.json() as AuctionState;
  
  if (state.sellerId !== user.id) {
    return c.json({
      success: false,
      error: { code: 'UNAUTHORIZED', message: 'Only the seller can cancel this auction' },
    }, 403);
  }
  
  if (state.bidHistory.length > 0) {
    return c.json({
      success: false,
      error: { code: 'CANNOT_CANCEL', message: 'Cannot cancel auction with existing bids' },
    }, 400);
  }
  
  // Cancel auction
  const cancelResponse = await auctionDO.fetch(new Request('http://internal/cancel', {
    method: 'POST',
  }));
  
  if (!cancelResponse.ok) {
    return c.json({
      success: false,
      error: { code: 'CANCEL_FAILED', message: 'Failed to cancel auction' },
    }, 500);
  }
  
  // Update D1
  await c.env.DB.prepare(
    'UPDATE auctions SET status = ?, updated_at = ? WHERE id = ?'
  ).bind('cancelled', new Date().toISOString(), auctionId).run();
  
  return c.json({
    success: true,
    data: { message: 'Auction cancelled' },
  });
});
