/**
 * Notification Service using Resend
 * 
 * Handles email notifications for auction events:
 * - Outbid notifications
 * - Auction won/lost
 * - Payment confirmations
 */

interface EmailPayload {
  to: string;
  subject: string;
  html: string;
}

interface NotificationConfig {
  apiKey: string;
  fromEmail: string;
  enabled: boolean;
}

export class NotificationService {
  private config: NotificationConfig;
  private resendUrl = 'https://api.resend.com/emails';

  constructor(config: NotificationConfig) {
    this.config = config;
  }

  /**
   * Send an email via Resend
   */
  private async sendEmail(payload: EmailPayload): Promise<boolean> {
    if (!this.config.enabled) {
      console.log('[NotificationService] Email disabled, would send:', payload.subject);
      return true;
    }

    try {
      const response = await fetch(this.resendUrl, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${this.config.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: this.config.fromEmail,
          to: payload.to,
          subject: payload.subject,
          html: payload.html,
        }),
      });

      if (!response.ok) {
        console.error('[NotificationService] Failed to send email:', await response.text());
        return false;
      }

      return true;
    } catch (error) {
      console.error('[NotificationService] Email error:', error);
      return false;
    }
  }

  /**
   * Notify user they've been outbid
   */
  async notifyOutbid(params: {
    userEmail: string;
    userName: string;
    auctionTitle: string;
    auctionId: string;
    yourBid: number;
    winningBid: number;
  }): Promise<boolean> {
    const { userEmail, userName, auctionTitle, auctionId, yourBid, winningBid } = params;

    return this.sendEmail({
      to: userEmail,
      subject: `You've been outbid on "${auctionTitle}"`,
      html: `
        <h2>You've been outbid!</h2>
        <p>Hi ${userName},</p>
        <p>Someone has placed a higher bid on <strong>${auctionTitle}</strong>.</p>
        <ul>
          <li>Your bid: £${(yourBid / 100).toFixed(2)}</li>
          <li>New winning bid: £${(winningBid / 100).toFixed(2)}</li>
        </ul>
        <p>
          <a href="https://auction-platform.pages.dev/auction/${auctionId}" 
             style="background: #4F46E5; color: white; padding: 12px 24px; text-decoration: none; border-radius: 6px;">
            Place a higher bid
          </a>
        </p>
        <p style="color: #666; font-size: 12px;">
          This is an automated message from Auction Actors Platform.
        </p>
      `,
    });
  }

  /**
   * Notify winner they've won the auction
   */
  async notifyAuctionWon(params: {
    winnerEmail: string;
    winnerName: string;
    auctionTitle: string;
    auctionId: string;
    finalPrice: number;
  }): Promise<boolean> {
    const { winnerEmail, winnerName, auctionTitle, auctionId, finalPrice } = params;

    return this.sendEmail({
      to: winnerEmail,
      subject: `🎉 Congratulations! You won "${auctionTitle}"`,
      html: `
        <h2>🎉 You won the auction!</h2>
        <p>Hi ${winnerName},</p>
        <p>Congratulations! You've won the auction for <strong>${auctionTitle}</strong>.</p>
        <p style="font-size: 24px; font-weight: bold; color: #4F46E5;">
          Final Price: £${(finalPrice / 100).toFixed(2)}
        </p>
        <p>The payment has been processed from your wallet.</p>
        <p>
          <a href="https://auction-platform.pages.dev/auction/${auctionId}" 
             style="background: #4F46E5; color: white; padding: 12px 24px; text-decoration: none; border-radius: 6px;">
            View Auction Details
          </a>
        </p>
      `,
    });
  }

  /**
   * Notify seller their auction has sold
   */
  async notifyAuctionSold(params: {
    sellerEmail: string;
    sellerName: string;
    auctionTitle: string;
    auctionId: string;
    finalPrice: number;
    winnerName: string;
  }): Promise<boolean> {
    const { sellerEmail, sellerName, auctionTitle, auctionId, finalPrice, winnerName } = params;

    return this.sendEmail({
      to: sellerEmail,
      subject: `💰 Your auction "${auctionTitle}" has sold!`,
      html: `
        <h2>💰 Your auction has sold!</h2>
        <p>Hi ${sellerName},</p>
        <p>Great news! Your auction <strong>${auctionTitle}</strong> has sold to ${winnerName}.</p>
        <p style="font-size: 24px; font-weight: bold; color: #22C55E;">
          Sale Price: £${(finalPrice / 100).toFixed(2)}
        </p>
        <p>The funds have been transferred to your wallet.</p>
        <p>
          <a href="https://auction-platform.pages.dev/wallet" 
             style="background: #22C55E; color: white; padding: 12px 24px; text-decoration: none; border-radius: 6px;">
            View Your Wallet
          </a>
        </p>
      `,
    });
  }

  /**
   * Notify that auction ended without sale (reserve not met or no bids)
   */
  async notifyAuctionUnsold(params: {
    sellerEmail: string;
    sellerName: string;
    auctionTitle: string;
    auctionId: string;
    reason: 'no_bids' | 'reserve_not_met';
    highestBid?: number;
    reservePrice?: number;
  }): Promise<boolean> {
    const { sellerEmail, sellerName, auctionTitle, reason, highestBid, reservePrice } = params;

    const reasonText = reason === 'no_bids'
      ? 'No bids were placed.'
      : `The reserve price of £${((reservePrice || 0) / 100).toFixed(2)} was not met. Highest bid was £${((highestBid || 0) / 100).toFixed(2)}.`;

    return this.sendEmail({
      to: sellerEmail,
      subject: `Auction ended: "${auctionTitle}"`,
      html: `
        <h2>Auction Ended</h2>
        <p>Hi ${sellerName},</p>
        <p>Your auction <strong>${auctionTitle}</strong> has ended without a sale.</p>
        <p>${reasonText}</p>
        <p>You can create a new auction with different settings.</p>
      `,
    });
  }
}

/**
 * Create notification service from environment
 */
export function createNotificationService(env: {
  RESEND_API_KEY: string;
  ENVIRONMENT?: string;
}): NotificationService {
  return new NotificationService({
    apiKey: env.RESEND_API_KEY,
    fromEmail: 'Auction Platform <auctions@example.com>',
    enabled: !!env.RESEND_API_KEY && env.RESEND_API_KEY !== '',
  });
}

