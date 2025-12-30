import { useCallback } from 'react';
import { api } from '../lib/api';
import type { WalletSummary, Transaction } from '@auction/shared';

interface DepositResponse {
  success: boolean;
  data: {
    clientToken: string;
  };
}

interface ConfirmDepositResponse {
  success: boolean;
  data: {
    newBalance: number;
    transactionId: string;
  };
}

export function useWallet() {
  const fetchWallet = useCallback(async (): Promise<{
    summary: WalletSummary;
    holds: Array<{ auctionId: string; amount: number; createdAt: string }>;
  } | null> => {
    try {
      const response = await api.get<{ success: boolean; data: any }>('/api/wallet');
      return response.data;
    } catch (error) {
      console.error('Failed to fetch wallet:', error);
      return null;
    }
  }, []);

  const getTransactions = useCallback(async (page = 1, limit = 20): Promise<{
    items: Transaction[];
    total: number;
    hasMore: boolean;
  }> => {
    try {
      const response = await api.get<{ success: boolean; data: any }>(
        `/api/wallet/transactions?page=${page}&limit=${limit}`
      );
      return response.data;
    } catch (error) {
      console.error('Failed to fetch transactions:', error);
      return { items: [], total: 0, hasMore: false };
    }
  }, []);

  const initiateDeposit = useCallback(async (): Promise<string> => {
    const response = await api.post<DepositResponse>('/api/wallet/deposit');
    return response.data.clientToken;
  }, []);

  const confirmDeposit = useCallback(async (amount: number, paymentNonce: string): Promise<{
    newBalance: number;
    transactionId: string;
  }> => {
    const response = await api.post<ConfirmDepositResponse>('/api/wallet/deposit/confirm', {
      amount,
      paymentNonce,
    });
    return response.data;
  }, []);

  return {
    fetchWallet,
    getTransactions,
    initiateDeposit,
    confirmDeposit,
  };
}
