import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { logger } from 'hono/logger';

import { authRoutes } from './routes/auth';
import { auctionRoutes } from './routes/auctions';
import { walletRoutes } from './routes/wallets';
import { demoRoutes } from './routes/demo';
import { imageRoutes, serveImageRoute } from './routes/images';
import { errorHandler } from './middleware/errorHandler';
import { authMiddleware } from './middleware/auth';

// Import Durable Object classes
export { AuctionActor } from './actors/AuctionActor';
export { WalletActor } from './actors/WalletActor';
export { PaymentSagaActor } from './actors/PaymentSagaActor';
export { SessionActor } from './actors/SessionActor';
export { BotActor } from './actors/BotActor';

// Environment bindings type
export interface Env {
  // Durable Objects
  AUCTION_ACTOR: DurableObjectNamespace;
  WALLET_ACTOR: DurableObjectNamespace;
  PAYMENT_SAGA_ACTOR: DurableObjectNamespace;
  SESSION_ACTOR: DurableObjectNamespace;
  BOT_ACTOR: DurableObjectNamespace;
  
  // D1 Database
  DB: D1Database;
  
  // R2 Storage
  IMAGES: R2Bucket;
  
  // Secrets
  JWT_SECRET: string;
  BRAINTREE_MERCHANT_ID: string;
  BRAINTREE_PUBLIC_KEY: string;
  BRAINTREE_PRIVATE_KEY: string;
  RESEND_API_KEY: string;
  
  // Environment variables
  ENVIRONMENT: string;
}

// Create Hono app
const app = new Hono<{ Bindings: Env }>();

// Global middleware
app.use('*', logger());
app.use('*', cors({
  origin: '*', // Configure for production
  allowMethods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  allowHeaders: ['Content-Type', 'Authorization'],
}));
app.use('*', errorHandler());

// Health check
app.get('/', (c) => {
  return c.json({
    name: 'Auction Actors API',
    version: '1.0.0',
    status: 'healthy',
    environment: c.env.ENVIRONMENT,
  });
});

app.get('/health', (c) => {
  return c.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// Public routes
app.route('/api/auth', authRoutes);
app.route('/api/auctions', auctionRoutes);  // Auctions are public (individual routes protect as needed)

// Protected routes
app.use('/api/wallet/*', authMiddleware());
app.route('/api/wallet', walletRoutes);

// Image routes (upload requires auth, serving is public)
app.route('/api/images/upload', imageRoutes);
app.route('/api/images', serveImageRoute);

// Demo routes (admin only in production)
app.route('/api/demo', demoRoutes);

// WebSocket upgrade handler - route directly to AuctionActor
app.get('/api/ws/:auctionId', async (c) => {
  const upgradeHeader = c.req.header('Upgrade');
  if (upgradeHeader !== 'websocket') {
    return c.text('Expected WebSocket upgrade', 426);
  }
  
  const auctionId = c.req.param('auctionId');
  
  // Route WebSocket to the AuctionActor for this auction
  // This ensures broadcasts from the actor reach connected clients
  const auctionDOId = c.env.AUCTION_ACTOR.idFromName(auctionId);
  const auctionDO = c.env.AUCTION_ACTOR.get(auctionDOId);
  
  // Forward the WebSocket upgrade request to the AuctionActor
  return auctionDO.fetch(c.req.raw);
});

// 404 handler
app.notFound((c) => {
  return c.json({ error: 'Not Found', path: c.req.path }, 404);
});

export default app;
