import { Hono } from 'hono';
import type { Env } from '../index';
import { validateDepositInput, formatCurrency, type WalletState, type WalletSummary } from '@auction/shared';
import { createBraintreeProvider } from '../providers/BraintreeProvider';

export const walletRoutes = new Hono<{ Bindings: Env }>();

/**
 * GET /api/wallet
 * Get current wallet balance and holds
 */
walletRoutes.get('/', async (c) => {
  const user = c.get('user');
  
  // Get wallet from Durable Object
  const walletId = c.env.WALLET_ACTOR.idFromName(user.id);
  const wallet = c.env.WALLET_ACTOR.get(walletId);
  
  const response = await wallet.fetch(new Request('http://internal/state'));
  const state = await response.json() as WalletState;
  
  // Calculate summary
  const holds = Object.values(state.holds || {});
  const activeHolds = holds.filter(h => h.status === 'active');
  const totalHeld = activeHolds.reduce((sum, h) => sum + h.amount, 0);
  
  const summary: WalletSummary = {
    balance: state.balance,
    availableBalance: state.balance - totalHeld,
    totalHeld,
    holdCount: activeHolds.length,
  };
  
  return c.json({
    success: true,
    data: {
      summary,
      holds: activeHolds,
    },
  });
});

/**
 * GET /api/wallet/transactions
 * Get transaction history
 */
walletRoutes.get('/transactions', async (c) => {
  const user = c.get('user');
  const page = parseInt(c.req.query('page') || '1');
  const limit = Math.min(parseInt(c.req.query('limit') || '20'), 100);
  
  // Get transactions from D1
  const result = await c.env.DB.prepare(`
    SELECT id, type, amount, reference, description, created_at
    FROM transactions
    WHERE user_id = ?
    ORDER BY created_at DESC
    LIMIT ? OFFSET ?
  `).bind(user.id, limit, (page - 1) * limit).all();
  
  const countResult = await c.env.DB.prepare(
    'SELECT COUNT(*) as total FROM transactions WHERE user_id = ?'
  ).bind(user.id).first<{ total: number }>();

  // Map created_at to timestamp for frontend compatibility
  const items = (result.results || []).map((tx: Record<string, unknown>) => ({
    id: tx.id,
    type: tx.type,
    amount: tx.amount,
    reference: tx.reference,
    description: tx.description,
    timestamp: tx.created_at,
  }));
  
  return c.json({
    success: true,
    data: {
      items,
      total: countResult?.total || 0,
      page,
      limit,
      hasMore: (page - 1) * limit + (result.results?.length || 0) < (countResult?.total || 0),
    },
  });
});

/**
 * POST /api/wallet/deposit
 * Initiate a deposit - returns Braintree client token
 */
walletRoutes.post('/deposit', async (c) => {
  const braintree = createBraintreeProvider({
    BRAINTREE_MERCHANT_ID: c.env.BRAINTREE_MERCHANT_ID,
    BRAINTREE_PUBLIC_KEY: c.env.BRAINTREE_PUBLIC_KEY,
    BRAINTREE_PRIVATE_KEY: c.env.BRAINTREE_PRIVATE_KEY,
    ENVIRONMENT: c.env.ENVIRONMENT,
  });

  const { clientToken } = await braintree.generateClientToken();

  return c.json({
    success: true,
    data: {
      clientToken,
      message: 'Use Braintree Drop-in UI with this token',
    },
  });
});

/**
 * POST /api/wallet/deposit/confirm
 * Confirm deposit with Braintree nonce
 */
walletRoutes.post('/deposit/confirm', async (c) => {
  const user = c.get('user');
  const body = await c.req.json();
  
  // Validate input
  const validation = validateDepositInput(body);
  if (!validation.valid) {
    return c.json({
      success: false,
      error: { code: 'VALIDATION_ERROR', message: validation.errors.join(', ') },
    }, 400);
  }
  
  const { amount, paymentNonce } = body;
  
  // Process payment through Braintree
  const braintree = createBraintreeProvider({
    BRAINTREE_MERCHANT_ID: c.env.BRAINTREE_MERCHANT_ID,
    BRAINTREE_PUBLIC_KEY: c.env.BRAINTREE_PUBLIC_KEY,
    BRAINTREE_PRIVATE_KEY: c.env.BRAINTREE_PRIVATE_KEY,
    ENVIRONMENT: c.env.ENVIRONMENT,
  });

  const paymentResult = await braintree.processPayment(paymentNonce, amount);

  if (!paymentResult.success) {
    return c.json({
      success: false,
      error: { code: 'PAYMENT_FAILED', message: paymentResult.error || 'Payment processing failed' },
    }, 400);
  }
  
  // Update wallet with deposited funds
  const walletId = c.env.WALLET_ACTOR.idFromName(user.id);
  const wallet = c.env.WALLET_ACTOR.get(walletId);
  
  const response = await wallet.fetch(new Request('http://internal/deposit', {
    method: 'POST',
    body: JSON.stringify({
      amount,
      reference: paymentResult.transactionId,
      description: `Deposit of ${formatCurrency(amount)}`,
    }),
  }));
  
  if (!response.ok) {
    return c.json({
      success: false,
      error: { code: 'DEPOSIT_FAILED', message: 'Failed to credit wallet' },
    }, 500);
  }
  
  const result = await response.json();

  // Record transaction in D1
  await c.env.DB.prepare(`
    INSERT INTO transactions (id, user_id, type, amount, reference, description)
    VALUES (?, ?, 'deposit', ?, ?, ?)
  `).bind(
    paymentResult.transactionId,
    user.id,
    amount,
    paymentResult.transactionId,
    `Deposit of ${formatCurrency(amount)}`
  ).run();
  
  const walletData = result as { balance: number; holds: Record<string, unknown> };
  
  return c.json({
    success: true,
    data: {
      balance: walletData.balance,
      holds: walletData.holds,
      transactionId: paymentResult.transactionId,
    },
  });
});

/**
 * POST /api/wallet/deposit/card
 * Direct card deposit - tokenizes and charges in one step
 * Useful for testing with test cards like 4111111111111111
 */
walletRoutes.post('/deposit/card', async (c) => {
  const user = c.get('user');
  const body = await c.req.json();
  
  const { amount, cardNumber, expirationMonth, expirationYear, cvv } = body;
  
  // Basic validation
  if (!amount || amount < 1) {
    return c.json({
      success: false,
      error: { code: 'VALIDATION_ERROR', message: 'Amount must be at least $1.00' },
    }, 400);
  }
  
  if (!cardNumber || !expirationMonth || !expirationYear || !cvv) {
    return c.json({
      success: false,
      error: { code: 'VALIDATION_ERROR', message: 'Card details required' },
    }, 400);
  }
  
  const braintree = createBraintreeProvider({
    BRAINTREE_MERCHANT_ID: c.env.BRAINTREE_MERCHANT_ID,
    BRAINTREE_PUBLIC_KEY: c.env.BRAINTREE_PUBLIC_KEY,
    BRAINTREE_PRIVATE_KEY: c.env.BRAINTREE_PRIVATE_KEY,
    ENVIRONMENT: c.env.ENVIRONMENT,
  });

  // Step 1: Tokenize the card
  const tokenResult = await braintree.tokenizeCard(
    cardNumber,
    expirationMonth,
    expirationYear,
    cvv
  );

  if (!tokenResult.success || !tokenResult.nonce) {
    return c.json({
      success: false,
      error: { code: 'TOKENIZATION_FAILED', message: tokenResult.error || 'Card tokenization failed' },
    }, 400);
  }

  // Step 2: Charge the token
  const paymentResult = await braintree.processPayment(tokenResult.nonce, amount);

  if (!paymentResult.success) {
    return c.json({
      success: false,
      error: { code: 'PAYMENT_FAILED', message: paymentResult.error || 'Payment processing failed' },
    }, 400);
  }
  
  // Step 3: Update wallet
  const walletId = c.env.WALLET_ACTOR.idFromName(user.id);
  const wallet = c.env.WALLET_ACTOR.get(walletId);
  
  const response = await wallet.fetch(new Request('http://internal/deposit', {
    method: 'POST',
    body: JSON.stringify({
      amount,
      reference: paymentResult.transactionId,
      description: `Card deposit of ${formatCurrency(amount)}`,
    }),
  }));
  
  if (!response.ok) {
    return c.json({
      success: false,
      error: { code: 'DEPOSIT_FAILED', message: 'Failed to credit wallet' },
    }, 500);
  }
  
  const result = await response.json();

  // Record transaction in D1
  await c.env.DB.prepare(`
    INSERT INTO transactions (id, user_id, type, amount, reference, description)
    VALUES (?, ?, 'deposit', ?, ?, ?)
  `).bind(
    paymentResult.transactionId,
    user.id,
    amount,
    paymentResult.transactionId,
    `Card deposit of ${formatCurrency(amount)}`
  ).run();
  
  const walletData = result as { balance: number; holds: Record<string, unknown> };
  
  return c.json({
    success: true,
    data: {
      balance: walletData.balance,
      holds: walletData.holds,
      transactionId: paymentResult.transactionId,
      message: 'Card deposit successful! Check your Braintree sandbox dashboard.',
    },
  });
});
