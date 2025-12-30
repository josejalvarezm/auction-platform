import { useCallback } from 'react';
import { api } from '../lib/api';
import type { AuctionState, BidResult } from '@auction/shared';

interface UseAuctionOptions {
  onBidSuccess?: () => void;
  onBidError?: (error: string) => void;
}

export function useAuction(options: UseAuctionOptions = {}) {
  const fetchAuction = useCallback(async (id: string): Promise<AuctionState | null> => {
    try {
      const response = await api.get<{ success: boolean; data: AuctionState }>(`/api/auctions/${id}`);
      return response.data;
    } catch (error) {
      console.error('Failed to fetch auction:', error);
      return null;
    }
  }, []);

  const fetchAuctions = useCallback(async (params?: {
    status?: string;
    limit?: number;
    offset?: number;
  }): Promise<AuctionState[]> => {
    try {
      const queryParams = new URLSearchParams();
      if (params?.status) queryParams.set('status', params.status);
      if (params?.limit) queryParams.set('limit', String(params.limit));
      if (params?.offset) queryParams.set('offset', String(params.offset));

      const url = `/api/auctions${queryParams.toString() ? `?${queryParams}` : ''}`;
      const response = await api.get<{ success: boolean; data: { items: AuctionState[] } }>(url);
      return response.data.items;
    } catch (error) {
      console.error('Failed to fetch auctions:', error);
      return [];
    }
  }, []);

  const placeBid = useCallback(async (auctionId: string, amount: number): Promise<BidResult> => {
    try {
      const response = await api.post<{ success: boolean; data: BidResult }>(`/api/auctions/${auctionId}/bids`, {
        amount,
      });
      options.onBidSuccess?.();
      return response.data;
    } catch (error) {
      const message = (error as Error).message || 'Failed to place bid';
      options.onBidError?.(message);
      throw error;
    }
  }, [options]);

  const createAuction = useCallback(async (data: {
    title: string;
    description?: string;
    imageUrl?: string;
    startingPrice: number;
    reservePrice?: number;
    durationMinutes: number;
  }): Promise<AuctionState> => {
    const response = await api.post<{ success: boolean; data: AuctionState }>('/api/auctions', data);
    return response.data;
  }, []);

  return {
    fetchAuction,
    fetchAuctions,
    placeBid,
    createAuction,
  };
}
