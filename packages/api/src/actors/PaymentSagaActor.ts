import { DurableObject } from 'cloudflare:workers';
import type { SagaState, SagaStatus, SagaStep } from '@auction/shared';
import { generateId } from '@auction/shared';
import { createResendProvider } from '../providers/ResendProvider';

interface SagaEnv {
  WALLET_ACTOR: DurableObjectNamespace;
  AUCTION_ACTOR: DurableObjectNamespace;
  DB: D1Database;
  RESEND_API_KEY: string;
}

/**
 * PaymentSagaActor - Durable Object orchestrating payment settlement
 * 
 * Responsibilities:
 * - Orchestrates multi-actor transactions
 * - Implements compensation (rollback) on failure
 * - Ensures eventual consistency
 */
export class PaymentSagaActor extends DurableObject<SagaEnv> {
  private state: SagaState | null = null;
  
  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname;
    
    switch (path) {
      case '/start':
        return this.handleStart(request);
      case '/state':
        return this.handleGetState();
      case '/retry':
        return this.handleRetry();
      default:
        return new Response('Not Found', { status: 404 });
    }
  }
  
  /**
   * Start the payment saga
   */
  private async handleStart(request: Request): Promise<Response> {
    const data = await request.json() as {
      auctionId: string;
      winnerId: string;
      winnerName: string;
      sellerId: string;
      sellerName: string;
      amount: number;
    };
    
    // Initialize saga state
    this.state = {
      id: generateId(),
      auctionId: data.auctionId,
      status: 'started',
      winnerId: data.winnerId,
      winnerName: data.winnerName,
      sellerId: data.sellerId,
      sellerName: data.sellerName,
      amount: data.amount,
      steps: [
        { name: 'capture_funds', status: 'pending', startedAt: null, completedAt: null, error: null },
        { name: 'transfer_to_seller', status: 'pending', startedAt: null, completedAt: null, error: null },
        { name: 'update_auction', status: 'pending', startedAt: null, completedAt: null, error: null },
        { name: 'notify_parties', status: 'pending', startedAt: null, completedAt: null, error: null },
      ],
      createdAt: new Date(),
      completedAt: null,
      error: null,
    };
    
    await this.ctx.storage.put('state', this.state);
    
    // Execute saga steps
    await this.executeSaga();
    
    return new Response(JSON.stringify({ 
      success: this.state.status === 'completed',
      sagaId: this.state.id,
      status: this.state.status,
    }), {
      headers: { 'Content-Type': 'application/json' },
    });
  }
  
  /**
   * Get saga state
   */
  private async handleGetState(): Promise<Response> {
    await this.loadState();
    
    if (!this.state) {
      return new Response(JSON.stringify({ error: 'Saga not found' }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    
    return new Response(JSON.stringify(this.state), {
      headers: { 'Content-Type': 'application/json' },
    });
  }
  
  /**
   * Retry failed saga
   */
  private async handleRetry(): Promise<Response> {
    await this.loadState();
    
    if (!this.state || this.state.status !== 'failed') {
      return new Response(JSON.stringify({ error: 'Cannot retry: saga not in failed state' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    
    // Reset failed steps
    for (const step of this.state.steps) {
      if (step.status === 'failed') {
        step.status = 'pending';
        step.error = null;
      }
    }
    
    this.state.status = 'started';
    this.state.error = null;
    
    await this.ctx.storage.put('state', this.state);
    await this.executeSaga();
    
    // Get final status from storage directly to avoid TypeScript type narrowing issues
    const finalState = await this.ctx.storage.get<SagaState>('state');
    
    return new Response(JSON.stringify({ 
      success: finalState?.status === 'completed',
      status: finalState?.status,
    }), {
      headers: { 'Content-Type': 'application/json' },
    });
  }
  
  /**
   * Execute saga steps sequentially
   */
  private async executeSaga(): Promise<void> {
    if (!this.state) return;
    
    try {
      // Step 1: Capture funds from winner
      await this.executeStep(0, async () => {
        this.state!.status = 'capturing_funds';
        
        const walletId = this.env.WALLET_ACTOR.idFromName(this.state!.winnerId);
        const wallet = this.env.WALLET_ACTOR.get(walletId);
        
        const response = await wallet.fetch(new Request('http://internal/capture', {
          method: 'POST',
          body: JSON.stringify({ auctionId: this.state!.auctionId }),
        }));
        
        if (!response.ok) {
          throw new Error('Failed to capture funds from winner');
        }
      });
      
      // Step 2: Transfer to seller
      await this.executeStep(1, async () => {
        this.state!.status = 'transferring_to_seller';
        
        const walletId = this.env.WALLET_ACTOR.idFromName(this.state!.sellerId);
        const wallet = this.env.WALLET_ACTOR.get(walletId);
        
        const response = await wallet.fetch(new Request('http://internal/deposit', {
          method: 'POST',
          body: JSON.stringify({
            amount: this.state!.amount,
            reference: `sale-${this.state!.auctionId}`,
            description: `Sale proceeds from auction`,
          }),
        }));
        
        if (!response.ok) {
          throw new Error('Failed to transfer funds to seller');
        }
      });
      
      // Step 3: Update auction status
      await this.executeStep(2, async () => {
        this.state!.status = 'updating_auction';
        
        // Update D1 database
        await this.env.DB.prepare(
          'UPDATE auctions SET status = ?, updated_at = ? WHERE id = ?'
        ).bind('sold', new Date().toISOString(), this.state!.auctionId).run();
      });
      
      // Step 4: Notify parties via email
      await this.executeStep(3, async () => {
        this.state!.status = 'notifying_parties';
        
        const resend = createResendProvider({ RESEND_API_KEY: this.env.RESEND_API_KEY });
        
        // Get auction title from D1
        const auctionData = await this.env.DB.prepare(
          'SELECT title FROM auctions WHERE id = ?'
        ).bind(this.state!.auctionId).first<{ title: string }>();
        
        const auctionTitle = auctionData?.title || 'Auction';
        
        // Get winner and seller emails from D1
        const winnerData = await this.env.DB.prepare(
          'SELECT email FROM users WHERE id = ?'
        ).bind(this.state!.winnerId).first<{ email: string }>();
        
        const sellerData = await this.env.DB.prepare(
          'SELECT email FROM users WHERE id = ?'
        ).bind(this.state!.sellerId).first<{ email: string }>();
        
        // Send winner notification
        if (winnerData?.email) {
          await resend.sendAuctionWonNotification({
            email: winnerData.email,
            userName: this.state!.winnerName,
            auctionTitle,
            auctionId: this.state!.auctionId,
            amount: this.state!.amount,
          });
          console.log(`[PaymentSaga] Sent won notification to ${winnerData.email}`);
        }
        
        // Send seller notification
        if (sellerData?.email) {
          await resend.sendAuctionSoldNotification({
            email: sellerData.email,
            userName: this.state!.sellerName,
            auctionTitle,
            auctionId: this.state!.auctionId,
            amount: this.state!.amount,
            buyerName: this.state!.winnerName,
          });
          console.log(`[PaymentSaga] Sent sold notification to ${sellerData.email}`);
        }
      });
      
      // All steps completed
      this.state.status = 'completed';
      this.state.completedAt = new Date();
      
    } catch (error) {
      this.state!.status = 'failed';
      this.state!.error = error instanceof Error ? error.message : 'Unknown error';
      
      // Attempt compensation
      await this.compensate();
    }
    
    await this.ctx.storage.put('state', this.state);
  }
  
  /**
   * Execute a single saga step
   */
  private async executeStep(index: number, action: () => Promise<void>): Promise<void> {
    if (!this.state) return;
    
    const step = this.state.steps[index];
    if (step.status === 'completed') return;
    
    step.status = 'in_progress';
    step.startedAt = new Date();
    await this.ctx.storage.put('state', this.state);
    
    try {
      await action();
      step.status = 'completed';
      step.completedAt = new Date();
    } catch (error) {
      step.status = 'failed';
      step.error = error instanceof Error ? error.message : 'Unknown error';
      throw error;
    }
  }
  
  /**
   * Compensate (rollback) completed steps on failure
   */
  private async compensate(): Promise<void> {
    if (!this.state) return;
    
    this.state.status = 'compensating';
    
    // Rollback in reverse order
    for (let i = this.state.steps.length - 1; i >= 0; i--) {
      const step = this.state.steps[i];
      if (step.status !== 'completed') continue;
      
      try {
        switch (step.name) {
          case 'capture_funds':
            // Release hold back to winner
            const walletId = this.env.WALLET_ACTOR.idFromName(this.state.winnerId);
            const wallet = this.env.WALLET_ACTOR.get(walletId);
            await wallet.fetch(new Request('http://internal/deposit', {
              method: 'POST',
              body: JSON.stringify({
                amount: this.state.amount,
                reference: `refund-${this.state.auctionId}`,
                description: 'Refund: payment saga failed',
              }),
            }));
            break;
            
          case 'transfer_to_seller':
            // Deduct from seller
            const sellerWalletId = this.env.WALLET_ACTOR.idFromName(this.state.sellerId);
            const sellerWallet = this.env.WALLET_ACTOR.get(sellerWalletId);
            await sellerWallet.fetch(new Request('http://internal/withdraw', {
              method: 'POST',
              body: JSON.stringify({
                amount: this.state.amount,
                reference: `reversal-${this.state.auctionId}`,
              }),
            }));
            break;
            
          case 'update_auction':
            // Revert auction status
            await this.env.DB.prepare(
              'UPDATE auctions SET status = ?, updated_at = ? WHERE id = ?'
            ).bind('closed', new Date().toISOString(), this.state.auctionId).run();
            break;
        }
        
        step.status = 'compensated';
      } catch (error) {
        console.error(`Failed to compensate step ${step.name}:`, error);
        // Continue with other compensations
      }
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
