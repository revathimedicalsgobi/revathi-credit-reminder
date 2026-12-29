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
} from '../whatsapp-share';
import {
  checkWhatsAppGatewayStatus,
  sendWhatsAppGatewayMessage,
  sendWhatsAppGatewayImage,
} from '../whatsapp-gateway';

export interface FreeBotConfig {
  botUrl?: string;
  apiKey?: string;
}

/**
 * Wraps the 2-in-1 Free Bot gateway (Shop PC Primary → Render Cloud Backup).
 */
export class FreeBotWhatsAppClient implements IWhatsAppProvider {
  // Constructor kept for backward compatibility; actual node list comes from env via whatsapp-gateway
  constructor(_config: FreeBotConfig = {}) {}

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

    const res = await sendWhatsAppGatewayMessage({
      to: payload.recipientPhone,
      body: message,
      source: 'purchase-summary',
    });

    return {
      success: res.success,
      messageId: res.messageId,
      recipient: payload.recipientPhone,
      error: res.error,
      rawResponse: res,
    };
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

    const res = await sendWhatsAppGatewayMessage({
      to: payload.recipientPhone,
      body: message,
      source: 'payment-reminder',
    });

    return {
      success: res.success,
      messageId: res.messageId,
      recipient: payload.recipientPhone,
      error: res.error,
      rawResponse: res,
    };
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

    const res = await sendWhatsAppGatewayMessage({
      to: payload.recipientPhone,
      body: message,
      source: 'payment-received',
    });

    return {
      success: res.success,
      messageId: res.messageId,
      recipient: payload.recipientPhone,
      error: res.error,
      rawResponse: res,
    };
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

    const res = payload.imageUrl
      ? await sendWhatsAppGatewayImage({
          to: payload.recipientPhone,
          image: payload.imageUrl,
          caption: message,
          source: 'stock-arrival',
        })
      : await sendWhatsAppGatewayMessage({
          to: payload.recipientPhone,
          body: message,
          source: 'stock-arrival',
        });

    return {
      success: res.success,
      messageId: res.messageId,
      recipient: payload.recipientPhone,
      error: res.error,
      rawResponse: res,
    };
  }

  async getStatus(): Promise<WhatsAppProviderStatus> {
    const gw = await checkWhatsAppGatewayStatus();
    if (gw.status === 'not_configured') {
      return {
        isConfigured: false,
        isMock: false,
        statusText: 'Not Configured',
        nodes: gw.nodes,
        message: gw.error,
      };
    }

    if (gw.connected) {
      const nodeLabel =
        gw.activeNode === 'shop-pc'
          ? 'Shop PC (Primary)'
          : gw.activeNode === 'render'
          ? 'Render Cloud (Backup)'
          : 'Free Bot';
      return {
        isConfigured: true,
        isMock: false,
        activeNode: gw.activeNode,
        qrUrl: gw.qrUrl,
        sentToday: gw.sentToday,
        dailyLimit: gw.dailyLimit,
        queueLength: gw.queueLength,
        storageMode: gw.storageMode,
        nodes: gw.nodes,
        statusText: 'Connected',
        phoneNumberId: gw.substatus || nodeLabel,
        message: `${nodeLabel} Connected • Sent today: ${gw.sentToday ?? 0}/${gw.dailyLimit ?? 60}`,
      };
    }

    return {
      isConfigured: true,
      isMock: false,
      activeNode: gw.activeNode,
      qrUrl: gw.qrUrl,
      sentToday: gw.sentToday,
      dailyLimit: gw.dailyLimit,
      queueLength: gw.queueLength,
      storageMode: gw.storageMode,
      nodes: gw.nodes,
      statusText: 'Error',
      message: gw.error || 'Bot offline or waiting for QR scan',
    };
  }
}
