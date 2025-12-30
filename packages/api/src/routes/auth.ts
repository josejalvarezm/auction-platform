import { Hono } from 'hono';
import type { Env } from '../index';
import { generateToken, hashPassword, verifyPassword } from '../middleware/auth';
import { validateRegisterInput, validateLoginInput, generateId } from '@auction/shared';

export const authRoutes = new Hono<{ Bindings: Env }>();

/**
 * POST /api/auth/register
 * Create a new user account
 */
authRoutes.post('/register', async (c) => {
  const body = await c.req.json();
  
  // Validate input
  const validation = validateRegisterInput(body);
  if (!validation.valid) {
    return c.json({
      success: false,
      error: { code: 'VALIDATION_ERROR', message: validation.errors.join(', ') },
    }, 400);
  }
  
  const { email, password, displayName } = body;
  
  // Check if user already exists
  const existingUser = await c.env.DB.prepare(
    'SELECT id FROM users WHERE email = ?'
  ).bind(email.toLowerCase()).first();
  
  if (existingUser) {
    return c.json({
      success: false,
      error: { code: 'EMAIL_EXISTS', message: 'Email already registered' },
    }, 409);
  }
  
  // Create user
  const userId = generateId();
  const passwordHash = await hashPassword(password);
  
  await c.env.DB.prepare(`
    INSERT INTO users (id, email, password_hash, display_name)
    VALUES (?, ?, ?, ?)
  `).bind(userId, email.toLowerCase(), passwordHash, displayName).run();
  
  // Initialize wallet for user
  const walletId = c.env.WALLET_ACTOR.idFromName(userId);
  const wallet = c.env.WALLET_ACTOR.get(walletId);
  await wallet.fetch(new Request('http://internal/init', {
    method: 'POST',
    body: JSON.stringify({ userId, balance: 0 }),
  }));
  
  // Generate token
  const user = { id: userId, email: email.toLowerCase(), displayName };
  const token = await generateToken(user, c.env.JWT_SECRET);
  
  return c.json({
    success: true,
    data: { token, user },
  }, 201);
});

/**
 * POST /api/auth/login
 * Authenticate user and return JWT
 */
authRoutes.post('/login', async (c) => {
  const body = await c.req.json();
  
  // Validate input
  const validation = validateLoginInput(body);
  if (!validation.valid) {
    return c.json({
      success: false,
      error: { code: 'VALIDATION_ERROR', message: validation.errors.join(', ') },
    }, 400);
  }
  
  const { email, password } = body;
  
  // Find user
  const user = await c.env.DB.prepare(
    'SELECT id, email, password_hash, display_name FROM users WHERE email = ?'
  ).bind(email.toLowerCase()).first<{
    id: string;
    email: string;
    password_hash: string;
    display_name: string;
  }>();
  
  if (!user) {
    return c.json({
      success: false,
      error: { code: 'INVALID_CREDENTIALS', message: 'Invalid email or password' },
    }, 401);
  }
  
  // Verify password
  const isValid = await verifyPassword(password, user.password_hash);
  if (!isValid) {
    return c.json({
      success: false,
      error: { code: 'INVALID_CREDENTIALS', message: 'Invalid email or password' },
    }, 401);
  }
  
  // Generate token
  const authUser = {
    id: user.id,
    email: user.email,
    displayName: user.display_name,
  };
  const token = await generateToken(authUser, c.env.JWT_SECRET);
  
  return c.json({
    success: true,
    data: { token, user: authUser },
  });
});

/**
 * POST /api/auth/refresh
 * Refresh JWT token (requires valid token)
 */
authRoutes.post('/refresh', async (c) => {
  // This would normally verify the existing token and issue a new one
  // For now, return not implemented
  return c.json({
    success: false,
    error: { code: 'NOT_IMPLEMENTED', message: 'Token refresh not yet implemented' },
  }, 501);
});
