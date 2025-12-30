import { Context, Next } from 'hono';
import { HTTPException } from 'hono/http-exception';
import * as jose from 'jose';
import type { Env } from '../index';
import type { AuthUser, JwtPayload } from '@auction/shared';

// Extend Hono context with user
declare module 'hono' {
  interface ContextVariableMap {
    user: AuthUser;
  }
}

/**
 * JWT Authentication middleware
 */
export function authMiddleware() {
  return async (c: Context<{ Bindings: Env }>, next: Next) => {
    const authHeader = c.req.header('Authorization');
    
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      throw new HTTPException(401, { message: 'Missing or invalid authorization header' });
    }
    
    const token = authHeader.substring(7);
    
    try {
      const secret = new TextEncoder().encode(c.env.JWT_SECRET);
      const { payload } = await jose.jwtVerify(token, secret) as { payload: JwtPayload };
      
      // Set user in context
      c.set('user', {
        id: payload.sub,
        email: payload.email,
        displayName: payload.displayName,
      });
      
      await next();
    } catch (error) {
      if (error instanceof jose.errors.JWTExpired) {
        throw new HTTPException(401, { message: 'Token expired' });
      }
      throw new HTTPException(401, { message: 'Invalid token' });
    }
  };
}

/**
 * Generate JWT token
 */
export async function generateToken(user: AuthUser, secret: string): Promise<string> {
  const secretKey = new TextEncoder().encode(secret);
  
  const token = await new jose.SignJWT({
    email: user.email,
    displayName: user.displayName,
  })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(user.id)
    .setIssuedAt()
    .setExpirationTime('7d')
    .sign(secretKey);
  
  return token;
}

/**
 * Hash password using Web Crypto API
 */
export async function hashPassword(password: string): Promise<string> {
  const encoder = new TextEncoder();
  const data = encoder.encode(password);
  const hashBuffer = await crypto.subtle.digest('SHA-256', data);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map(b => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Verify password
 */
export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  const passwordHash = await hashPassword(password);
  return passwordHash === hash;
}
