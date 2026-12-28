import {
  IWhatsAppProvider,
  PurchaseSummaryMessagePayload,
  PaymentReminderMessagePayload,
  PaymentReceivedMessagePayload,
  StockArrivalMessagePayload,
  WhatsAppProviderStatus,
  WhatsAppSendResult,
} from './types';
import {
  buildWhatsAppSummaryText,
  buildWhatsAppReminderText,
  buildWhatsAppThankYouText,
  buildWhatsAppStockArrivalText,
  formatPhoneForWhatsApp,
} from '../whatsapp-share';

export interface FreeBotConfig {
  botUrl: string;
  apiKey?: string;
}

export class FreeBotWhatsAppClient implements IWhatsAppProvider {
  private botUrl: string;
  private apiKey: string;

  constructor(config: FreeBotConfig) {
    this.botUrl = config.botUrl.replace(/\/+$/, '');
    this.apiKey = (config.apiKey || '').trim();
  }

  private getHeaders(): Record<string, string> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (this.apiKey) {
      headers['Authorization'] = `Bearer ${this.apiKey}`;
    }
    return headers;
  }

  private async sendPayload(to: string, message: string, image?: string | null): Promise<WhatsAppSendResult> {
    const cleanPhone = formatPhoneForWhatsApp(to);
    if (!cleanPhone || cleanPhone.length < 10) {
      return {
        success: false,
        recipient: to,
        error: `Invalid recipient phone number: ${to}`,
      };
    }

    try {
      const res = await fetch(`${this.botUrl}/send`, {
        method: 'POST',
        headers: this.getHeaders(),
        body: JSON.stringify({
          to: cleanPhone,
          message,
          ...(image ? { image, caption: message } : {}),
        }),
        signal: AbortSignal.timeout(60_000),
      });

      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.success) {
        return {
          success: true,
          messageId: String(data.messageId || `bot_${Date.now()}`),
          recipient: cleanPhone,
          rawResponse: data,
        };
      }

      return {
        success: false,
        recipient: cleanPhone,
        statusCode: res.status,
        error: data?.error || `Free WhatsApp bot error (${res.status})`,
        rawResponse: data,
      };
    } catch (err: unknown) {
      return {
        success: false,
        recipient: cleanPhone,
        error: err instanceof Error ? err.message : 'Unable to reach free WhatsApp bot server',
      };
    }
  }

  async sendPurchaseSummary(payload: PurchaseSummaryMessagePayload): Promise<WhatsAppSendResult> {
    const message = buildWhatsAppSummaryText({
      customerName: payload.customerName,
      recipientPhone: payload.recipientPhone,
      purchaseDate: payload.purchaseDate,
      items: payload.items.map((i) => ({
        itemName: i.itemName,
        quantity: i.quantity,
        mrp: i.mrp,
        discount_amount: i.discount,
        netAmount: i.netAmount,
      })),
      grossTotal: payload.grossTotal,
      totalDiscount: payload.totalDiscount,
      amountPayable: payload.amountPayable,
      pharmacyName: payload.pharmacyName,
      upiId: payload.upiId,
      previousBalance: payload.previousBalance,
      cumulativeTotal: payload.cumulativeTotal,
      dateWisePendingBills: payload.dateWisePendingBills,
    });

    return this.sendPayload(payload.recipientPhone, message);
  }

  async sendPaymentReminder(payload: PaymentReminderMessagePayload): Promise<WhatsAppSendResult> {
    const message = buildWhatsAppReminderText({
      customerName: payload.customerName,
      recipientPhone: payload.recipientPhone,
      purchaseDate: payload.purchaseDate,
      pendingDays: payload.pendingDays,
      amountPending: payload.amountPending,
      totalBillAmount: payload.totalBillAmount,
      paidAmount: payload.paidAmount,
      pharmacyName: payload.pharmacyName,
      upiId: payload.upiId,
    });

    return this.sendPayload(payload.recipientPhone, message);
  }

  async sendPaymentReceived(payload: PaymentReceivedMessagePayload): Promise<WhatsAppSendResult> {
    const message = buildWhatsAppThankYouText({
      customerName: payload.customerName,
      recipientPhone: payload.recipientPhone,
      amountReceived: payload.amountReceived,
      totalBillAmount: payload.totalBillAmount,
      remainingBalance: payload.remainingBalance,
      isPartial: payload.isPartial,
      totalOutstandingBalance: payload.totalOutstandingBalance,
      otherPendingBillsCount: payload.otherPendingBillsCount,
      pharmacyName: payload.pharmacyName,
      upiId: payload.upiId,
    });

    return this.sendPayload(payload.recipientPhone, message);
  }

  async sendStockArrival(payload: StockArrivalMessagePayload): Promise<WhatsAppSendResult> {
    const message = buildWhatsAppStockArrivalText({
      customerName: payload.customerName,
      recipientPhone: payload.recipientPhone,
      productName: payload.productName,
      quantity: payload.quantity,
      requestedDate: payload.requestedDate,
      notes: payload.notes,
      pharmacyName: payload.pharmacyName,
      imageUrl: payload.imageUrl,
    });

    return this.sendPayload(payload.recipientPhone, message, payload.imageUrl);
  }

  async getStatus(): Promise<WhatsAppProviderStatus> {
    const qrUrl = `${this.botUrl}/qr`;
    try {
      const res = await fetch(`${this.botUrl}/status`, {
        method: 'GET',
        headers: this.getHeaders(),
        cache: 'no-store',
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) {
        return {
          isConfigured: true,
          isMock: false,
          qrUrl,
          statusText: 'Error',
          message: `Free WhatsApp bot returned HTTP ${res.status}`,
        };
      }

      const data = await res.json();
      const sentToday = typeof data?.sentToday === 'number' ? data.sentToday : undefined;
      const dailyLimit = typeof data?.dailyLimit === 'number' ? data.dailyLimit : undefined;
      if (data?.connected) {
        return {
          isConfigured: true,
          isMock: false,
          qrUrl,
          sentToday,
          dailyLimit,
          queueLength: typeof data?.queueLength === 'number' ? data.queueLength : undefined,
          storageMode: data?.storageMode,
          statusText: 'Connected',
          phoneNumberId: data.phone ? `+${data.phone}` : 'Free Bot',
          message: `Free Bot Connected • Sent today: ${sentToday ?? 0}/${dailyLimit ?? 60}`,
        };
      }

      return {
        isConfigured: true,
        isMock: false,
        qrUrl,
        sentToday,
        dailyLimit,
        queueLength: typeof data?.queueLength === 'number' ? data.queueLength : undefined,
        storageMode: data?.storageMode,
        statusText: 'Error',
        message: `Bot running (${data?.state || 'disconnected'}). Scan QR at ${qrUrl}`,
      };
    } catch (err: unknown) {
      return {
        isConfigured: true,
        isMock: false,
        qrUrl,
        statusText: 'Error',
        message: err instanceof Error ? `Bot offline or waking up: ${err.message}` : 'Free WhatsApp bot offline',
      };
    }
  }
}
