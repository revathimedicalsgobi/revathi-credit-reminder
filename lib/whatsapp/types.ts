/**
 * WhatsApp Provider Adapter Type Definitions
 * Supports official Meta WhatsApp Cloud API integration with interchangeable provider pattern.
 */

export interface WhatsAppSendResult {
  success: boolean;
  messageId?: string;
  recipient: string;
  error?: string;
  statusCode?: number;
  rawResponse?: unknown;
}

export interface PurchaseSummaryMessagePayload {
  customerName: string;
  recipientPhone: string;
  purchaseId: string;
  purchaseDate: string;
  amountPayable: number;
  grossTotal: number;
  totalDiscount: number;
  items: Array<{
    itemName: string;
    quantity: number;
    mrp: number;
    discount: number;
    netAmount: number;
  }>;
  pharmacyName: string;
  upiId?: string | null;
  paymentQrUrl?: string | null;
  previousBalance?: number;
  cumulativeTotal?: number;
  dateWisePendingBills?: Array<{
    date: string | Date;
    amount: number;
  }>;
}

export interface PaymentReminderMessagePayload {
  customerName: string;
  recipientPhone: string;
  purchaseId: string;
  purchaseDate: string;
  pendingDays: number;
  amountPending: number;
  totalBillAmount?: number;
  paidAmount?: number;
  pharmacyName: string;
  upiId?: string | null;
  paymentQrUrl?: string | null;
}

export interface PaymentReceivedMessagePayload {
  customerName: string;
  recipientPhone: string;
  purchaseId: string;
  amountReceived: number;
  totalBillAmount?: number;
  remainingBalance?: number;
  isPartial?: boolean;
  totalOutstandingBalance?: number;
  otherPendingBillsCount?: number;
  pharmacyName: string;
  paymentReceivedAt: string;
  upiId?: string | null;
}

export interface StockArrivalMessagePayload {
  customerName: string;
  recipientPhone: string;
  productName: string;
  quantity?: string | null;
  requestedDate?: string | Date;
  notes?: string | null;
  imageUrl?: string | null;
  pharmacyName: string;
}

export interface WhatsAppProviderStatus {
  isConfigured: boolean;
  isMock: boolean;
  phoneNumberId?: string;
  apiVersion?: string;
  activeNode?: 'shop-pc' | 'render' | 'single';
  qrUrl?: string;
  sentToday?: number;
  dailyLimit?: number;
  queueLength?: number;
  storageMode?: string;
  nodes?: Array<{
    role: 'shop-pc' | 'render' | 'single';
    label: string;
    url: string;
    connected: boolean;
    state?: string;
    phone?: string | null;
    sentToday?: number;
    dailyLimit?: number;
    queueLength?: number;
    qrUrl: string;
    error?: string;
  }>;
  statusText: 'Connected' | 'Not Configured' | 'Mock Mode' | 'Error';
  message?: string;
}

export interface IWhatsAppProvider {
  sendPurchaseSummary(payload: PurchaseSummaryMessagePayload): Promise<WhatsAppSendResult>;
  sendPaymentReminder(payload: PaymentReminderMessagePayload): Promise<WhatsAppSendResult>;
  sendPaymentReceived(payload: PaymentReceivedMessagePayload): Promise<WhatsAppSendResult>;
  sendStockArrival?(payload: StockArrivalMessagePayload): Promise<WhatsAppSendResult>;
  getStatus(): Promise<WhatsAppProviderStatus>;
}

