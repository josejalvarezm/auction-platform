import type { Bid } from './auction';

/**
 * Event Types - for event sourcing
 */
export type EventType =
  // Auction events
  | 'AuctionCreated'
  | 'AuctionPublished'
  | 'AuctionStarted'
  | 'BidPlaced'
  | 'BidRejected'
  | 'AuctionExtended'
  | 'AuctionEnded'
  | 'AuctionSold'
  | 'AuctionUnsold'
  | 'AuctionCancelled'
  // Wallet events
  | 'FundsDeposited'
  | 'FundsWithdrawn'
  | 'FundsHeld'
  | 'FundsReleased'
  | 'FundsCaptured'
  | 'FundsTransferredIn'
  | 'FundsTransferredOut'
  // Payment saga events
  | 'SagaStarted'
  | 'SagaStepCompleted'
  | 'SagaStepFailed'
  | 'SagaCompleted'
  | 'SagaFailed'
  | 'SagaCompensating'
  | 'SagaCompensated';

/**
 * Aggregate Type - for event sourcing
 */
export type AggregateType = 'auction' | 'wallet' | 'payment_saga';

/**
 * Base Event
 */
export interface BaseEvent {
  id: string;
  aggregateType: AggregateType;
  aggregateId: string;
  eventType: EventType;
  timestamp: Date;
  version: number;
}

/**
 * Auction Events
 */
export interface AuctionCreatedEvent extends BaseEvent {
  eventType: 'AuctionCreated';
  data: {
    sellerId: string;
    title: string;
    startingPrice: number;
    reservePrice: number | null;
    startTime: Date;
    endTime: Date;
  };
}

export interface BidPlacedEvent extends BaseEvent {
  eventType: 'BidPlaced';
  data: {
    bid: Bid;
    previousBid: Bid | null;
  };
}

export interface AuctionExtendedEvent extends BaseEvent {
  eventType: 'AuctionExtended';
  data: {
    previousEndTime: Date;
    newEndTime: Date;
    reason: 'anti_sniping';
    triggeringBid: Bid;
  };
}

export interface AuctionEndedEvent extends BaseEvent {
  eventType: 'AuctionEnded' | 'AuctionSold' | 'AuctionUnsold';
  data: {
    finalBid: Bid | null;
    winnerId: string | null;
    finalPrice: number | null;
    reserveMet: boolean;
  };
}

/**
 * Wallet Events
 */
export interface FundsHeldEvent extends BaseEvent {
  eventType: 'FundsHeld';
  data: {
    auctionId: string;
    holdId: string;
    amount: number;
  };
}

export interface FundsReleasedEvent extends BaseEvent {
  eventType: 'FundsReleased';
  data: {
    auctionId: string;
    holdId: string;
    amount: number;
    reason: 'outbid' | 'auction_cancelled' | 'auction_ended';
  };
}

/**
 * WebSocket Message Types - Client to Server
 */
export type ClientMessage =
  | { type: 'subscribe'; auctionId: string }
  | { type: 'unsubscribe'; auctionId: string }
  | { type: 'ping' };

/**
 * WebSocket Message Types - Server to Client
 */
export type ServerMessage =
  | { type: 'subscribed'; auctionId: string }
  | { type: 'unsubscribed'; auctionId: string }
  | { type: 'bid'; auctionId: string; bid: Bid; newEndTime?: Date }
  | { type: 'outbid'; auctionId: string; yourBid: number; winningBid: number }
  | { type: 'auction_started'; auctionId: string }
  | { type: 'auction_ending'; auctionId: string; endTime: Date }
  | { type: 'auction_extended'; auctionId: string; newEndTime: Date }
  | { type: 'auction_ended'; auctionId: string; winnerId: string | null; finalPrice: number | null }
  | { type: 'error'; message: string; code?: string }
  | { type: 'pong' };
