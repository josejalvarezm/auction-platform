import { DurableObject } from 'cloudflare:workers';
import type { WalletState, Hold, Transaction, HoldResult } from '@auction/shared';
import { generateId } from '@auction/shared';

/**
 * WalletActor - Durable Object managing user wallet
 * 
 * Responsibilities:
 * - Manages user balance
 * - Holds funds for active bids
 * - Processes deposits and withdrawals
 * - Maintains transaction history
 */
export class WalletActor extends DurableObject {
  private state: WalletState | null = null;
  
  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname;
    
    switch (path) {
      case '/init':
        return this.handleInit(request);
      case '/state':
        return this.handleGetState();
      case '/deposit':
        return this.handleDeposit(request);
      case '/withdraw':
        return this.handleWithdraw(request);
      case '/hold':
        return this.handleHold(request);
      case '/release':
        return this.handleRelease(request);
      case '/capture':
        return this.handleCapture(request);
      default:
        return new Response('Not Found', { status: 404 });
    }
  }
  
  /**
   * Initialize wallet state
   */
  private async handleInit(request: Request): Promise<Response> {
    const data = await request.json() as { userId: string; balance?: number };
    
    // Check if already initialized
    await this.loadState();
    if (this.state) {
      // Reset balance if provided
      if (data.balance !== undefined) {
        this.state.balance = data.balance;
        this.state.holds = {};
        this.state.transactions = [];
        await this.ctx.storage.put('state', this.state);
      }
      return new Response(JSON.stringify({ success: true }), {
        headers: { 'Content-Type': 'application/json' },
      });
    }
    
    this.state = {
      userId: data.userId,
      balance: data.balance || 0,
      holds: {},
      transactions: [],
    };
    
    await this.ctx.storage.put('state', this.state);
    
    return new Response(JSON.stringify({ success: true }), {
      headers: { 'Content-Type': 'application/json' },
    });
  }
  
  /**
   * Get current wallet state
   */
  private async handleGetState(): Promise<Response> {
    await this.loadState();
    
    if (!this.state) {
      return new Response(JSON.stringify({ error: 'Wallet not found' }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    
    return new Response(JSON.stringify(this.state), {
      headers: { 'Content-Type': 'application/json' },
    });
  }
  
  /**
   * Deposit funds
   */
  private async handleDeposit(request: Request): Promise<Response> {
    await this.loadState();
    
    if (!this.state) {
      return new Response(JSON.stringify({ error: 'Wallet not found' }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    
    const data = await request.json() as { amount: number; reference: string; description?: string };
    
    if (data.amount <= 0) {
      return new Response(JSON.stringify({ error: 'Amount must be positive' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    
    // Add funds
    this.state.balance += data.amount;
    
    // Record transaction
    const transaction: Transaction = {
      id: generateId(),
      type: 'deposit',
      amount: data.amount,
      reference: data.reference,
      description: data.description || `Deposit of £${(data.amount / 100).toFixed(2)}`,
      timestamp: new Date(),
    };
    this.state.transactions.unshift(transaction);
    
    // Keep only last 100 transactions in memory
    if (this.state.transactions.length > 100) {
      this.state.transactions = this.state.transactions.slice(0, 100);
    }
    
    await this.ctx.storage.put('state', this.state);
    
    return new Response(JSON.stringify({ 
      success: true, 
      newBalance: this.state.balance,
      transactionId: transaction.id,
    }), {
      headers: { 'Content-Type': 'application/json' },
    });
  }
  
  /**
   * Withdraw funds
   */
  private async handleWithdraw(request: Request): Promise<Response> {
    await this.loadState();
    
    if (!this.state) {
      return new Response(JSON.stringify({ error: 'Wallet not found' }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    
    const data = await request.json() as { amount: number; reference?: string };
    
    const availableBalance = this.getAvailableBalance();
    if (data.amount > availableBalance) {
      return new Response(JSON.stringify({ error: 'Insufficient balance' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    
    this.state.balance -= data.amount;
    
    const transaction: Transaction = {
      id: generateId(),
      type: 'withdrawal',
      amount: data.amount,
      reference: data.reference || '',
      description: `Withdrawal of £${(data.amount / 100).toFixed(2)}`,
      timestamp: new Date(),
    };
    this.state.transactions.unshift(transaction);
    
    await this.ctx.storage.put('state', this.state);
    
    return new Response(JSON.stringify({ 
      success: true, 
      newBalance: this.state.balance,
      transactionId: transaction.id,
    }), {
      headers: { 'Content-Type': 'application/json' },
    });
  }
  
  /**
   * Hold funds for a bid
   */
  private async handleHold(request: Request): Promise<Response> {
    await this.loadState();
    
    if (!this.state) {
      return new Response(JSON.stringify({ error: 'Wallet not found' }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    
    const data = await request.json() as { auctionId: string; amount: number };
    
    // Check if already holding for this auction
    const existingHold = this.state.holds[data.auctionId];
    
    // Calculate required additional hold
    const additionalAmount = existingHold 
      ? data.amount - existingHold.amount 
      : data.amount;
    
    const availableBalance = this.getAvailableBalance();
    if (additionalAmount > availableBalance) {
      return new Response(JSON.stringify({ 
        error: { code: 'INSUFFICIENT_BALANCE', message: `Insufficient balance. Available: £${(availableBalance / 100).toFixed(2)}` }
      }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    
    // Create or update hold
    const hold: Hold = {
      id: existingHold?.id || generateId(),
      auctionId: data.auctionId,
      amount: data.amount,
      createdAt: existingHold?.createdAt || new Date(),
      status: 'active',
    };
    
    this.state.holds[data.auctionId] = hold;
    
    // Record transaction
    const transaction: Transaction = {
      id: generateId(),
      type: 'hold',
      amount: data.amount,
      reference: data.auctionId,
      description: `Hold for auction bid`,
      timestamp: new Date(),
    };
    this.state.transactions.unshift(transaction);
    
    await this.ctx.storage.put('state', this.state);
    
    const result: HoldResult = {
      success: true,
      holdId: hold.id,
    };
    
    return new Response(JSON.stringify(result), {
      headers: { 'Content-Type': 'application/json' },
    });
  }
  
  /**
   * Release held funds (outbid or auction cancelled)
   */
  private async handleRelease(request: Request): Promise<Response> {
    await this.loadState();
    
    if (!this.state) {
      return new Response(JSON.stringify({ error: 'Wallet not found' }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    
    const data = await request.json() as { auctionId: string };
    
    const hold = this.state.holds[data.auctionId];
    if (!hold || hold.status !== 'active') {
      return new Response(JSON.stringify({ error: 'Hold not found or already released' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    
    hold.status = 'released';
    
    // Record transaction
    const transaction: Transaction = {
      id: generateId(),
      type: 'release',
      amount: hold.amount,
      reference: data.auctionId,
      description: `Hold released for auction`,
      timestamp: new Date(),
    };
    this.state.transactions.unshift(transaction);
    
    // Remove the hold
    delete this.state.holds[data.auctionId];
    
    await this.ctx.storage.put('state', this.state);
    
    return new Response(JSON.stringify({ success: true }), {
      headers: { 'Content-Type': 'application/json' },
    });
  }
  
  /**
   * Capture held funds (auction won)
   */
  private async handleCapture(request: Request): Promise<Response> {
    await this.loadState();
    
    if (!this.state) {
      return new Response(JSON.stringify({ error: 'Wallet not found' }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    
    const data = await request.json() as { auctionId: string };
    
    const hold = this.state.holds[data.auctionId];
    if (!hold || hold.status !== 'active') {
      return new Response(JSON.stringify({ error: 'Hold not found or already processed' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    
    // Capture: deduct from balance and mark hold as captured
    this.state.balance -= hold.amount;
    hold.status = 'captured';
    
    // Record transaction
    const transaction: Transaction = {
      id: generateId(),
      type: 'capture',
      amount: hold.amount,
      reference: data.auctionId,
      description: `Payment for auction won`,
      timestamp: new Date(),
    };
    this.state.transactions.unshift(transaction);
    
    // Remove the hold
    delete this.state.holds[data.auctionId];
    
    await this.ctx.storage.put('state', this.state);
    
    return new Response(JSON.stringify({ 
      success: true,
      capturedAmount: hold.amount,
      newBalance: this.state.balance,
    }), {
      headers: { 'Content-Type': 'application/json' },
    });
  }
  
  /**
   * Get available balance (total - active holds)
   */
  private getAvailableBalance(): number {
    if (!this.state) return 0;
    
    const totalHeld = Object.values(this.state.holds)
      .filter(h => h.status === 'active')
      .reduce((sum, h) => sum + h.amount, 0);
    
    return this.state.balance - totalHeld;
  }
  
  /**
   * Load state from storage
   */
  private async loadState(): Promise<void> {
    if (this.state) return;
    this.state = await this.ctx.storage.get('state') || null;
  }
}
