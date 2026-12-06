export interface OfdItemDetail {
  key: string;
  value: string;
}

export interface OfdItem {
  ofd_code: string;
  name: string;
  amount: number;
  details?: OfdItemDetail[];
}

export interface ProviderSecrets {
  consumerKey: string;
  consumerSecret: string;
  apiKey: string;
}

export interface ProviderCtx {
  workspaceId: string;
  storeId: number;
  testMode: boolean;
  deliveryMxik?: string | null;
  secrets: ProviderSecrets;
}

export type PaymentRemoteStatus =
  | "pending"
  | "paid"
  | "cancelled"
  | "failed"
  | "unknown";

export interface CreatePaymentInput {
  paymentId: string;
  accountNo: string | number;
  amountTiyin: bigint;
  locale: "uz" | "ru" | "en";
  returnUrl: string;
  ofdItems: OfdItem[];
}

export interface CreatePaymentResult {
  providerTxnId: string;
  redirectUrl: string;
  rawPayload?: Record<string, unknown>;
}

export interface CallbackResult {
  ok: boolean;
  signAlgo: "md5" | "sha256" | null;
  storeId: number;
  transactionId: string;
  invoice: string;
  amountTiyin: bigint;
  transactionTime?: string;
  reason?: string;
}

export interface PaymentProvider {
  createPayment(
    ctx: ProviderCtx,
    input: CreatePaymentInput,
  ): Promise<CreatePaymentResult>;
  handleCallback(ctx: ProviderCtx, body: unknown): Promise<CallbackResult>;
  getStatus(
    ctx: ProviderCtx,
    providerTxnId: string,
  ): Promise<PaymentRemoteStatus>;
}
