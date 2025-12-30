/**
 * ResendProvider - Email notifications via Resend API
 * Free tier: 3,000 emails/month
 * 
 * Used for:
 * - Outbid notifications
 * - Auction won/lost
 * - Payment confirmations
 */

interface ResendEnv {
  RESEND_API_KEY: string;
}

interface EmailOptions {
  to: string;
  subject: string;
  html: string;
  text?: string;
}

interface SendResult {
  success: boolean;
  id?: string;
  error?: string;
}

export function createResendProvider(env: ResendEnv) {
  const apiKey = env.RESEND_API_KEY;
  
  if (!apiKey) {
    console.warn('[Resend] API key not configured - emails will be logged only');
  }
  
  return {
    /**
     * Send an email
     */
    async send(options: EmailOptions): Promise<SendResult> {
      if (!apiKey) {
        console.log('[Resend] Would send email:', options);
        return { success: true, id: 'mock-' + Date.now() };
      }
      
      try {
        const response = await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: {
            'Authorization': `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            from: 'Auction Platform <noreply@auction.example.com>',
            to: options.to,
            subject: options.subject,
            html: options.html,
            text: options.text,
          }),
        });
        
        if (!response.ok) {
          const error = await response.text();
          console.error('[Resend] API error:', error);
          return { success: false, error };
        }
        
        const data = await response.json() as { id: string };
        return { success: true, id: data.id };
      } catch (error) {
        console.error('[Resend] Send error:', error);
        return { 
          success: false, 
          error: error instanceof Error ? error.message : 'Unknown error' 
        };
      }
    },
    
    /**
     * Send outbid notification
     */
    async sendOutbidNotification(params: {
      email: string;
      userName: string;
      auctionTitle: string;
      auctionId: string;
      yourBid: number;
      winningBid: number;
    }): Promise<SendResult> {
      const { email, userName, auctionTitle, auctionId, yourBid, winningBid } = params;
      
      return this.send({
        to: email,
        subject: `You've been outbid on "${auctionTitle}"`,
        html: `
          <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
            <h2 style="color: #f59e0b;">You've Been Outbid! 🔔</h2>
            <p>Hi ${userName},</p>
            <p>Someone has placed a higher bid on <strong>${auctionTitle}</strong>.</p>
            <div style="background: #fef3c7; padding: 16px; border-radius: 8px; margin: 16px 0;">
              <p style="margin: 0;"><strong>Your bid:</strong> £${(yourBid / 100).toFixed(2)}</p>
              <p style="margin: 8px 0 0;"><strong>Current winning bid:</strong> £${(winningBid / 100).toFixed(2)}</p>
            </div>
            <p>Don't let this one get away! Place a higher bid now:</p>
            <a href="https://auction.example.com/auctions/${auctionId}" 
               style="display: inline-block; background: #2563eb; color: white; padding: 12px 24px; 
                      text-decoration: none; border-radius: 6px; margin: 16px 0;">
              Bid Now
            </a>
            <p style="color: #6b7280; font-size: 14px; margin-top: 24px;">
              — The Auction Platform Team
            </p>
          </div>
        `,
        text: `Hi ${userName}, you've been outbid on "${auctionTitle}". Your bid: £${(yourBid / 100).toFixed(2)}, Winning bid: £${(winningBid / 100).toFixed(2)}. Bid now at: https://auction.example.com/auctions/${auctionId}`,
      });
    },
    
    /**
     * Send auction won notification
     */
    async sendAuctionWonNotification(params: {
      email: string;
      userName: string;
      auctionTitle: string;
      auctionId: string;
      amount: number;
    }): Promise<SendResult> {
      const { email, userName, auctionTitle, auctionId, amount } = params;
      
      return this.send({
        to: email,
        subject: `🎉 Congratulations! You won "${auctionTitle}"`,
        html: `
          <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
            <h2 style="color: #10b981;">Congratulations, You Won! 🎉</h2>
            <p>Hi ${userName},</p>
            <p>Great news! You've won the auction for <strong>${auctionTitle}</strong>!</p>
            <div style="background: #d1fae5; padding: 16px; border-radius: 8px; margin: 16px 0;">
              <p style="margin: 0;"><strong>Winning bid:</strong> £${(amount / 100).toFixed(2)}</p>
            </div>
            <p>Your payment is being processed automatically from your wallet balance.</p>
            <a href="https://auction.example.com/auctions/${auctionId}" 
               style="display: inline-block; background: #10b981; color: white; padding: 12px 24px; 
                      text-decoration: none; border-radius: 6px; margin: 16px 0;">
              View Auction
            </a>
            <p style="color: #6b7280; font-size: 14px; margin-top: 24px;">
              — The Auction Platform Team
            </p>
          </div>
        `,
        text: `Congratulations ${userName}! You won "${auctionTitle}" for £${(amount / 100).toFixed(2)}. View at: https://auction.example.com/auctions/${auctionId}`,
      });
    },
    
    /**
     * Send auction sold notification to seller
     */
    async sendAuctionSoldNotification(params: {
      email: string;
      userName: string;
      auctionTitle: string;
      auctionId: string;
      amount: number;
      buyerName: string;
    }): Promise<SendResult> {
      const { email, userName, auctionTitle, auctionId, amount, buyerName } = params;
      
      return this.send({
        to: email,
        subject: `💰 Your auction "${auctionTitle}" has sold!`,
        html: `
          <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
            <h2 style="color: #10b981;">Your Auction Sold! 💰</h2>
            <p>Hi ${userName},</p>
            <p>Great news! Your auction <strong>${auctionTitle}</strong> has sold!</p>
            <div style="background: #d1fae5; padding: 16px; border-radius: 8px; margin: 16px 0;">
              <p style="margin: 0;"><strong>Sale price:</strong> £${(amount / 100).toFixed(2)}</p>
              <p style="margin: 8px 0 0;"><strong>Buyer:</strong> ${buyerName}</p>
            </div>
            <p>The funds have been credited to your wallet.</p>
            <a href="https://auction.example.com/wallet" 
               style="display: inline-block; background: #10b981; color: white; padding: 12px 24px; 
                      text-decoration: none; border-radius: 6px; margin: 16px 0;">
              View Wallet
            </a>
            <p style="color: #6b7280; font-size: 14px; margin-top: 24px;">
              — The Auction Platform Team
            </p>
          </div>
        `,
        text: `Hi ${userName}, your auction "${auctionTitle}" sold for £${(amount / 100).toFixed(2)} to ${buyerName}. Funds credited to your wallet.`,
      });
    },
    
    /**
     * Send auction ended (no winner) notification
     */
    async sendAuctionEndedNotification(params: {
      email: string;
      userName: string;
      auctionTitle: string;
      auctionId: string;
    }): Promise<SendResult> {
      const { email, userName, auctionTitle, auctionId } = params;
      
      return this.send({
        to: email,
        subject: `Auction ended: "${auctionTitle}"`,
        html: `
          <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
            <h2 style="color: #6b7280;">Auction Ended</h2>
            <p>Hi ${userName},</p>
            <p>Your auction <strong>${auctionTitle}</strong> has ended without a winner.</p>
            <p>This can happen if the reserve price wasn't met or no bids were placed.</p>
            <a href="https://auction.example.com/auctions/${auctionId}" 
               style="display: inline-block; background: #6b7280; color: white; padding: 12px 24px; 
                      text-decoration: none; border-radius: 6px; margin: 16px 0;">
              View Auction
            </a>
            <p>Consider relisting with a lower starting price or reserve.</p>
            <p style="color: #6b7280; font-size: 14px; margin-top: 24px;">
              — The Auction Platform Team
            </p>
          </div>
        `,
        text: `Hi ${userName}, your auction "${auctionTitle}" ended without a winner. Consider relisting.`,
      });
    },
  };
}

export type ResendProvider = ReturnType<typeof createResendProvider>;

