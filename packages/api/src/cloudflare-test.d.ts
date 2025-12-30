declare module 'cloudflare:test' {
  import { ExecutionContext } from '@cloudflare/workers-types';
  
  export const SELF: {
    fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>;
  };
  
  export const env: Record<string, unknown>;
  
  export function createExecutionContext(): ExecutionContext;
  export function waitOnExecutionContext(ctx: ExecutionContext): Promise<void>;
}
