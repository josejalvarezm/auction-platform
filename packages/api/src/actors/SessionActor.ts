import { DurableObject } from 'cloudflare:workers';
import type { ClientMessage, ServerMessage } from '@auction/shared';

interface SessionEnv {
  AUCTION_ACTOR: DurableObjectNamespace;
}

interface SessionState {
  sessionId: string;
  userId: string | null;
  subscribedAuctions: Set<string>;
  connectedAt: Date;
}

/**
 * SessionActor - Durable Object managing WebSocket connections
 * 
 * Responsibilities:
 * - Manages WebSocket lifecycle
 * - Routes messages to appropriate auction actors
 * - Handles subscriptions
 */
export class SessionActor extends DurableObject<SessionEnv> {
  private state: SessionState | null = null;
  private webSocket: WebSocket | null = null;
  
  async fetch(request: Request): Promise<Response> {
    // Handle WebSocket upgrade
    const upgradeHeader = request.headers.get('Upgrade');
    if (upgradeHeader === 'websocket') {
      return this.handleWebSocketUpgrade(request);
    }
    
    return new Response('Expected WebSocket', { status: 426 });
  }
  
  /**
   * Handle WebSocket upgrade request
   */
  private async handleWebSocketUpgrade(request: Request): Promise<Response> {
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    
    // Initialize session state
    this.state = {
      sessionId: crypto.randomUUID(),
      userId: null,
      subscribedAuctions: new Set(),
      connectedAt: new Date(),
    };
    
    // Accept the WebSocket
    this.ctx.acceptWebSocket(server);
    this.webSocket = server;
    
    return new Response(null, {
      status: 101,
      webSocket: client,
    });
  }
  
  /**
   * Handle incoming WebSocket messages
   */
  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    if (typeof message !== 'string') return;
    
    try {
      const data = JSON.parse(message) as ClientMessage;
      
      switch (data.type) {
        case 'subscribe':
          await this.handleSubscribe(ws, data.auctionId);
          break;
          
        case 'unsubscribe':
          await this.handleUnsubscribe(ws, data.auctionId);
          break;
          
        case 'ping':
          this.send(ws, { type: 'pong' });
          break;
          
        default:
          this.send(ws, { type: 'error', message: 'Unknown message type' });
      }
    } catch (error) {
      console.error('WebSocket message error:', error);
      this.send(ws, { type: 'error', message: 'Invalid message format' });
    }
  }
  
  /**
   * Handle WebSocket close
   */
  async webSocketClose(ws: WebSocket): Promise<void> {
    // Clean up subscriptions
    if (this.state) {
      this.state.subscribedAuctions.clear();
    }
    this.webSocket = null;
  }
  
  /**
   * Handle WebSocket error
   */
  async webSocketError(ws: WebSocket, error: unknown): Promise<void> {
    console.error('WebSocket error:', error);
    this.webSocket = null;
  }
  
  /**
   * Subscribe to auction updates
   */
  private async handleSubscribe(ws: WebSocket, auctionId: string): Promise<void> {
    if (!this.state) return;
    
    // Add to local subscriptions
    this.state.subscribedAuctions.add(auctionId);
    
    // Connect to auction's WebSocket for updates
    const auctionDOId = this.env.AUCTION_ACTOR.idFromName(auctionId);
    const auctionDO = this.env.AUCTION_ACTOR.get(auctionDOId);
    
    // Get current state
    try {
      const stateResponse = await auctionDO.fetch(new Request('http://internal/state'));
      if (stateResponse.ok) {
        const state = await stateResponse.json();
        this.send(ws, { type: 'subscribed', auctionId });
        // Optionally send current state
      }
    } catch (error) {
      this.send(ws, { type: 'error', message: `Failed to subscribe to auction ${auctionId}` });
    }
  }
  
  /**
   * Unsubscribe from auction updates
   */
  private async handleUnsubscribe(ws: WebSocket, auctionId: string): Promise<void> {
    if (!this.state) return;
    
    this.state.subscribedAuctions.delete(auctionId);
    this.send(ws, { type: 'unsubscribed', auctionId });
  }
  
  /**
   * Send message to client
   */
  private send(ws: WebSocket, message: ServerMessage): void {
    try {
      ws.send(JSON.stringify(message));
    } catch (error) {
      console.error('Failed to send WebSocket message:', error);
    }
  }
}
