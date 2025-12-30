/**
 * Auction Status - represents the auction lifecycle
 */
export type AuctionStatus =
  | 'draft'      // Created but not live
  | 'scheduled'  // Waiting for start time
  | 'active'     // Accepting bids
  | 'ending'     // Last 5 minutes, anti-sniping active
  | 'closed'     // Bidding ended, awaiting payment
  | 'sold'       // Payment complete
  | 'unsold'     // Reserve not met or no bids
  | 'cancelled'; // Seller cancelled

/**
 * Auction Category
 */
export type AuctionCategory =
  | 'electronics'
  | 'fashion'
  | 'collectibles'
  | 'vehicles'
  | 'home'
  | 'sports'
  | 'toys'
  | 'art'
  | 'jewelry'
  | 'other';

export const AUCTION_CATEGORIES: { value: AuctionCategory; label: string }[] = [
  { value: 'electronics', label: 'Electronics' },
  { value: 'fashion', label: 'Fashion' },
  { value: 'collectibles', label: 'Collectibles' },
  { value: 'vehicles', label: 'Vehicles' },
  { value: 'home', label: 'Home & Garden' },
  { value: 'sports', label: 'Sports' },
  { value: 'toys', label: 'Toys & Games' },
  { value: 'art', label: 'Art' },
  { value: 'jewelry', label: 'Jewelry' },
  { value: 'other', label: 'Other' },
];

/**
 * Bid - represents a single bid on an auction
 */
export interface Bid {
  id: string;
  bidderId: string;
  bidderName: string;
  amount: number; // In cents
  timestamp: Date;
  holdId: string; // Reference to wallet hold
}

/**
 * Auction State - full state managed by AuctionActor
 */
export interface AuctionState {
  id: string;
  sellerId: string;
  sellerName: string;
  title: string;
  description: string;
  imageUrl: string | null;
  category: AuctionCategory;
  startingPrice: number; // In cents
  reservePrice: number | null; // In cents
  currentBid: Bid | null;
  bidHistory: Bid[];
  status: AuctionStatus;
  startTime: Date;
  endTime: Date;
  antiSnipingExtensionMinutes: number;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * Create Auction Input
 */
export interface CreateAuctionInput {
  title: string;
  description: string;
  imageUrl?: string;
  category?: AuctionCategory;
  startingPrice: number;
  reservePrice?: number;
  startTime: Date;
  endTime: Date;
  antiSnipingExtensionMinutes?: number;
}

/**
 * Place Bid Input
 */
export interface PlaceBidInput {
  auctionId: string;
  amount: number;
}

/**
 * Bid Result
 */
export interface BidResult {
  success: boolean;
  bid?: Bid;
  error?: string;
  newEndTime?: Date; // If auction was extended due to anti-sniping
}

/**
 * Auction Summary - lightweight version for lists
 */
export interface AuctionSummary {
  id: string;
  title: string;
  imageUrl: string | null;
  category: AuctionCategory;
  currentPrice: number;
  bidCount: number;
  status: AuctionStatus;
  endTime: Date;
  sellerName: string;
}
