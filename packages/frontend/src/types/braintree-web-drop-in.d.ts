declare module 'braintree-web-drop-in' {
  export interface DropinOptions {
    authorization: string;
    container: string | HTMLElement;
    paypal?: {
      flow: 'checkout' | 'vault';
      amount?: string;
      currency?: string;
      buttonStyle?: object;
    };
    card?: {
      cardholderName?: {
        required?: boolean;
      };
      overrides?: object;
    };
    paymentOptionPriority?: string[];
    locale?: string;
  }

  export interface PaymentMethodPayload {
    nonce: string;
    type: string;
    details: Record<string, unknown>;
    description?: string;
    binData?: Record<string, unknown>;
  }

  export interface Dropin {
    requestPaymentMethod(): Promise<PaymentMethodPayload>;
    teardown(): Promise<void>;
    clearSelectedPaymentMethod(): void;
    isPaymentMethodRequestable(): boolean;
    on(event: string, callback: () => void): void;
  }

  export function create(options: DropinOptions): Promise<Dropin>;
  
  const dropin: {
    create: typeof create;
  };
  
  export default dropin;
}
