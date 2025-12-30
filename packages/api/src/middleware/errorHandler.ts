import { Context, Next } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { Env } from '../index';

/**
 * Global error handler middleware
 */
export function errorHandler() {
  return async (c: Context<{ Bindings: Env }>, next: Next) => {
    try {
      await next();
    } catch (error) {
      console.error('Error:', error);
      
      if (error instanceof HTTPException) {
        return c.json({
          success: false,
          error: {
            code: 'HTTP_ERROR',
            message: error.message,
          },
        }, error.status);
      }
      
      if (error instanceof Error) {
        return c.json({
          success: false,
          error: {
            code: 'INTERNAL_ERROR',
            message: c.env.ENVIRONMENT === 'development' ? error.message : 'Internal server error',
          },
        }, 500);
      }
      
      return c.json({
        success: false,
        error: {
          code: 'UNKNOWN_ERROR',
          message: 'An unexpected error occurred',
        },
      }, 500);
    }
  };
}
