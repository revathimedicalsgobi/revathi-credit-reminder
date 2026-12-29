import { toJpeg, toBlob } from 'html-to-image';
import { formatINR } from './calculations';
import { formatShortDate } from './utils';

export interface WhatsAppShareData {
  customerName: string;
  recipientPhone: string;
  purchaseDate: string | Date;
  items: Array<{
    itemName: string;
    quantity: number;
    mrp: number;
    discount?: number;
    discount_percent?: number;
    discount_amount?: number;
    grossAmount?: number;
    netAmount: number;
  }>;
  grossTotal: number;
  totalDiscount: number;
  roundOff?: number;
  amountPayable: number;
  paidAmount?: number;
  balanceDue?: number;
  pharmacyName?: string;
  upiId?: string | null;
  previousBalance?: number;
  cumulativeTotal?: number;
  dateWisePendingBills?: Array<{
    date: string | Date;
    amount: number;
  }>;
}

/**
 * Adds "Mr/Mrs. " in front of the customer name if not already present
 */
export function formatCustomerSalutation(name: string): string {
  const trimmed = (name || 'Customer').trim();
  if (/^(mr|mrs|ms|dr|mr\/mrs)\.?\s+/i.test(trimmed)) {
    return trimmed;
  }
  return `Mr/Mrs. ${trimmed}`;
}

export interface WhatsAppReceiptShareData {
  receiptNumber: string;
  receiptDate: string | Date;
  billNumber?: string;
  customerName: string;
  recipientPhone: string;
  amountReceived: number;
  totalBillAmount: number;
  previousPaid?: number;
  remainingBalance: number;
  paymentMode: string;
  pharmacyName?: string;
  upiId?: string | null;
  notes?: string | null;
  isMultiBill?: boolean;
  billAllocations?: Array<{
    bill_number: string;
    paid_now: number;
    remaining_balance: number;
    payment_status: string;
  }>;
  totalOutstandingBalance?: number;
}

/**
 * Builds formal official payment receipt text for WhatsApp
 */
export function buildWhatsAppPaymentReceiptText(data: WhatsAppReceiptShareData): string {
  const pharmacy = data.pharmacyName || 'Revathi Medicals & Distributors';
  const customerGreeting = formatCustomerSalutation(data.customerName);
  const amountStr = formatINR(data.amountReceived);
  const remainingStr = formatINR(data.remainingBalance);
  const totalBillStr = formatINR(data.totalBillAmount);
  const dateStr = formatShortDate(data.receiptDate);
  const notesLine = data.notes ? `\n• 📝 *Notes:* ${data.notes}` : '';
  const upiLine = data.upiId ? `\n💳 *UPI ID:* \`${data.upiId}\`` : '';

  if (data.isMultiBill && data.billAllocations && data.billAllocations.length > 0) {
    const billsLines = data.billAllocations
      .map((b, idx) => {
        const statusTag = b.remaining_balance <= 0 ? '✅ PAID' : `⏳ Bal: ${formatINR(b.remaining_balance)}`;
        return `  ${idx + 1}. *${b.bill_number}*: Paid ${formatINR(b.paid_now)} (${statusTag})`;
      })
      .join('\n');

    const totalOut = data.totalOutstandingBalance !== undefined ? data.totalOutstandingBalance : data.remainingBalance;
    const settlementStatus = totalOut <= 0
      ? '✨ *ACCOUNT STATUS: ALL DUES CLEARED (₹0)*'
      : `🔴 *TOTAL ACCOUNT BALANCE DUE: ${formatINR(totalOut)}*`;

    return `━━━━━━━━━━━━━━━━━━━━━━━
🏥 *${pharmacy.toUpperCase()}*
🧾 *OFFICIAL PAYMENT RECEIPT*
━━━━━━━━━━━━━━━━━━━━━━━

Hello *${customerGreeting}*,

We have received your consolidated payment against *${data.billAllocations.length} bills*:

📄 *Receipt No:* *${data.receiptNumber}*
🔹 *Payment Date:* ${dateStr}
💵 *Total Amount Received:* *${amountStr}*
💳 *Payment Mode:* *${data.paymentMode || 'CASH'}*${notesLine}

───────────────────────
📋 *Bill-Wise Settlement:*
${billsLines}
───────────────────────
• *Selected Bills Total:* ${totalBillStr}
• 💵 *Paid Now:* *${amountStr}*
• ${settlementStatus}
───────────────────────${upiLine}

Thank you for your payment and for choosing *${pharmacy}*! 🙏`;
  }

  const billLine = data.billNumber ? `\n• 🧾 *Bill / Invoice No:* *${data.billNumber}*` : '';
  const settlementStatus = data.remainingBalance <= 0
    ? '✨ *BILL STATUS: FULLY SETTLED (PAID)*'
    : `⏳ *REMAINING BALANCE DUE: ${remainingStr}*`;

  return `━━━━━━━━━━━━━━━━━━━━━━━
🏥 *${pharmacy.toUpperCase()}*
🧾 *OFFICIAL PAYMENT RECEIPT*
━━━━━━━━━━━━━━━━━━━━━━━

Hello *${customerGreeting}*,

This is your official payment acknowledgement receipt:

📄 *Receipt No:* *${data.receiptNumber}*
🔹 *Payment Date:* ${dateStr}${billLine}
💵 *Amount Received:* *${amountStr}*
💳 *Payment Mode:* *${data.paymentMode || 'CASH'}*${notesLine}

───────────────────────
📊 *Bill Account Summary:*
• *Total Bill Amount:* ${totalBillStr}
• 💵 *Amount Paid Now:* *${amountStr}*
• ${settlementStatus}
───────────────────────${upiLine}

Thank you for your payment and for choosing *${pharmacy}*! 🙏`;
}

/**
 * Clean and format recipient phone for wa.me / WhatsApp Web
 */
export function formatPhoneForWhatsApp(phone: string): string {
  let cleaned = phone.replace(/[^\d]/g, '');
  if (cleaned.length === 10) {
    cleaned = '91' + cleaned;
  }
  return cleaned;
}

/**
 * Builds polite greeting & statement text message for WhatsApp Web (image is pasted below)
 * If customer has previous unpaid credit, it formats the full cumulative date-wise statement.
 */
export function buildWhatsAppSummaryText(data: WhatsAppShareData): string {
  const pharmacy = data.pharmacyName || 'Revathi Medicals & Distributors';
  const billAmountStr = formatINR(data.amountPayable);
  const dateStr = formatShortDate(data.purchaseDate);
  const upiLine = data.upiId ? `\n💳 *UPI ID:* \`${data.upiId}\`` : '';
  const customerGreeting = formatCustomerSalutation(data.customerName);

  const itemsList = data.items && data.items.length > 0
    ? data.items.map((i) => `• ${i.itemName} × ${i.quantity} = ${formatINR(i.netAmount)}`).join('\n')
    : '';

  const previousBal = Number(data.previousBalance || 0);
  const cumulativeTotal = Number(data.cumulativeTotal || (previousBal + data.amountPayable));

  let partialLine = '';
  if (data.paidAmount && data.paidAmount > 0 && (data.balanceDue !== undefined && data.balanceDue > 0)) {
    partialLine = `\n💵 *Paid Amount:* ${formatINR(data.paidAmount)}\n⏳ *Remaining Balance:* *${formatINR(data.balanceDue)}*`;
  }

  // Highlighted Big Savings Banner
  let savingsSection = '';
  if (data.totalDiscount && data.totalDiscount > 0) {
    savingsSection = `\n\n🎁 *═══════════════════════*\n💰 *YOUR TOTAL SAVINGS: ${formatINR(data.totalDiscount)}*\n🎁 *═══════════════════════*`;
  }

  if (previousBal > 0) {
    let dateWiseList = '';
    if (data.dateWisePendingBills && data.dateWisePendingBills.length > 0) {
      dateWiseList = data.dateWisePendingBills
        .map((b, idx) => `  ${idx + 1}. ${formatShortDate(b.date)}: *${formatINR(b.amount)}*`)
        .join('\n');
    }

    return `━━━━━━━━━━━━━━━━━━━━━━━
🏥 *${pharmacy.toUpperCase()}*
📋 *CREDIT BILL & CUMULATIVE STATEMENT*
━━━━━━━━━━━━━━━━━━━━━━━

Hello *${customerGreeting}*,

Thank you for your visit. Here is your bill and cumulative account statement:

🔹 *Bill Date:* ${dateStr}

🛒 *Today's Items:*
${itemsList}

───────────────────────
💵 *Today's Bill Amount:* *${billAmountStr}*${partialLine}
───────────────────────${savingsSection}

📌 *Previous Unpaid Credit (Date-Wise):*
${dateWiseList ? dateWiseList + '\n' : ''}• *Previous Outstanding:* ${formatINR(previousBal)}
• *Today's New Sale Bill:* ${billAmountStr}

━━━━━━━━━━━━━━━━━━━━━━━
🔴 *TOTAL CUMULATIVE BALANCE DUE:* *${formatINR(cumulativeTotal)}*
━━━━━━━━━━━━━━━━━━━━━━━${upiLine}

Please settle the cumulative amount at your convenience.
Thank you for choosing *${pharmacy}*! 🙏`;
  }

  return `━━━━━━━━━━━━━━━━━━━━━━━
🏥 *${pharmacy.toUpperCase()}*
📄 *SALE BILL SUMMARY*
━━━━━━━━━━━━━━━━━━━━━━━

Hello *${customerGreeting}*,

Thank you for your visit to *${pharmacy}*.

🔹 *Date:* ${dateStr}

🛒 *Bill Items:*
${itemsList}

───────────────────────
💰 *Total Bill Amount:* *${billAmountStr}*${partialLine}
*Payment Status:* ⏳ Pending (Credit)
───────────────────────${savingsSection}${upiLine}

Thank you for choosing *${pharmacy}*! 🙏`;
}

export interface WhatsAppReminderData {
  customerName: string;
  recipientPhone: string;
  purchaseDate: string | Date;
  pendingDays: number;
  amountPending: number;
  totalBillAmount?: number;
  paidAmount?: number;
  pharmacyName?: string;
  upiId?: string | null;
}

/**
 * Builds polite payment reminder message for WhatsApp Web
 */
export function buildWhatsAppReminderText(data: WhatsAppReminderData): string {
  const pharmacy = data.pharmacyName || 'Revathi Medicals & Distributors';
  const pendingStr = formatINR(data.amountPending);
  const dateStr = formatShortDate(data.purchaseDate);
  const daysText = data.pendingDays === 0 ? 'Today' : data.pendingDays === 1 ? '1 day' : `${data.pendingDays} days`;
  const upiLine = data.upiId ? `\n💳 *UPI ID:* \`${data.upiId}\`` : '';
  const customerGreeting = formatCustomerSalutation(data.customerName);

  let breakdownText = `💰 *Amount Pending:* *${pendingStr}*`;
  if (data.paidAmount && data.paidAmount > 0 && data.totalBillAmount && data.totalBillAmount > data.amountPending) {
    breakdownText = `📋 *Total Bill:* ${formatINR(data.totalBillAmount)}\n💵 *Already Paid:* ${formatINR(data.paidAmount)}\n⏳ *Remaining Balance Due:* *${pendingStr}*`;
  }

  return `━━━━━━━━━━━━━━━━━━━━━━━
🏥 *${pharmacy.toUpperCase()}*
⏰ *PAYMENT REMINDER*
━━━━━━━━━━━━━━━━━━━━━━━

Hello *${customerGreeting}*,

This is a gentle payment reminder from *${pharmacy}* regarding your bill on *${dateStr}* (Pending: ${daysText}).

───────────────────────
${breakdownText}
───────────────────────${upiLine}

Please complete the payment at your earliest convenience.

───────────────────────
👇 *Reply பண்ணுங்க:*
1️⃣ *Already Paid* (பணம் செலுத்திவிட்டேன்)
2️⃣ *I will Pay* (விரைவில் செலுத்துவேன்)
───────────────────────
Thank you for choosing *${pharmacy}*! 🙏`;
}

export interface WhatsAppThankYouData {
  customerName: string;
  recipientPhone: string;
  amountReceived: number;
  totalBillAmount?: number;
  remainingBalance?: number; // Remaining on this specific bill
  isPartial?: boolean;
  totalOutstandingBalance?: number; // Total remaining across ALL bills for this customer
  otherPendingBillsCount?: number;
  pharmacyName?: string;
  upiId?: string | null;
}

/**
 * Builds polite thank-you message for WhatsApp Web / Gateway
 * If the customer has other pending bills, it accurately reminds them of their remaining total balance!
 * It only claims "All dues cleared" if total outstanding balance across all bills is 0.
 */
export function buildWhatsAppThankYouText(data: WhatsAppThankYouData): string {
  const pharmacy = data.pharmacyName || 'Revathi Medicals & Distributors';
  const amountStr = formatINR(data.amountReceived);
  const customerGreeting = formatCustomerSalutation(data.customerName);
  const upiLine = data.upiId ? `\n💳 *UPI ID:* \`${data.upiId}\`` : '';

  const hasTotalBalanceInfo = data.totalOutstandingBalance !== undefined;
  const overallBalance = hasTotalBalanceInfo
    ? Number(data.totalOutstandingBalance || 0)
    : Number(data.remainingBalance || 0);

  // 1. Partial payment on this specific bill
  if (data.isPartial && data.remainingBalance && data.remainingBalance > 0) {
    const remainingThisBillStr = formatINR(data.remainingBalance);
    const totalBillStr = data.totalBillAmount ? formatINR(data.totalBillAmount) : '';
    const otherBillsText = hasTotalBalanceInfo && overallBalance > data.remainingBalance
      ? `\n• 🔴 *Total Cumulative Account Balance:* *${formatINR(overallBalance)}*`
      : '';

    return `━━━━━━━━━━━━━━━━━━━━━━━
🏥 *${pharmacy.toUpperCase()}*
💵 *PARTIAL PAYMENT RECEIVED*
━━━━━━━━━━━━━━━━━━━━━━━

Hello *${customerGreeting}*,

We have received your payment of *${amountStr}* successfully.

───────────────────────
📊 *Payment Details:*
${totalBillStr ? `• *Total Bill Amount:* ${totalBillStr}\n` : ''}• 💵 *Amount Received:* *${amountStr}*
• ⏳ *This Bill Balance Due:* *${remainingThisBillStr}*${otherBillsText}
───────────────────────${upiLine}

Please settle the remaining balance at your convenience.
Thank you for choosing *${pharmacy}*! 🙏`;
  }

  // 2. This bill is fully settled, BUT the customer has other pending credit bills
  if (overallBalance > 0) {
    const overallBalanceStr = formatINR(overallBalance);
    const countText = data.otherPendingBillsCount && data.otherPendingBillsCount > 0
      ? ` (${data.otherPendingBillsCount} pending ${data.otherPendingBillsCount === 1 ? 'bill' : 'bills'})`
      : '';

    return `━━━━━━━━━━━━━━━━━━━━━━━
🏥 *${pharmacy.toUpperCase()}*
✅ *PAYMENT RECEIVED (BILL SETTLED)*
━━━━━━━━━━━━━━━━━━━━━━━

Hello *${customerGreeting}*,

We have received your payment of *${amountStr}* successfully. This bill is now fully settled.

───────────────────────
📊 *Account Balance Reminder:*
• 💵 *Amount Received:* *${amountStr}*
• ✅ *This Bill Status:* Fully Settled
• 🔴 *Remaining Outstanding Balance:* *${overallBalanceStr}*${countText}
───────────────────────${upiLine}

Kindly settle your remaining outstanding balance at your convenience.
Thank you for choosing *${pharmacy}*! 🙏`;
  }

  // 3. All dues across ALL bills are genuinely cleared!
  return `━━━━━━━━━━━━━━━━━━━━━━━
🏥 *${pharmacy.toUpperCase()}*
✅ *PAYMENT RECEIVED (ALL DUES CLEARED)*
━━━━━━━━━━━━━━━━━━━━━━━

Hello *${customerGreeting}*,

We have received your payment of *${amountStr}* successfully. Your bill is now fully settled.

───────────────────────
✨ *All dues have been cleared!*
Your account has ₹0 pending balance.
───────────────────────

Thank you for choosing *${pharmacy}*. We look forward to serving you again! 🙏`;
}

export interface WhatsAppStockArrivalData {
  customerName: string;
  recipientPhone: string;
  productName: string;
  quantity?: string | null;
  requestedDate?: string | Date;
  notes?: string | null;
  pharmacyName?: string;
  imageUrl?: string | null;
}

/**
 * Builds polite stock arrival alert message for WhatsApp
 */
export function buildWhatsAppStockArrivalText(data: WhatsAppStockArrivalData): string {
  const pharmacy = data.pharmacyName || 'Revathi Medicals & Distributors';
  const customerGreeting = formatCustomerSalutation(data.customerName);
  const qtyLine = data.quantity && data.quantity.trim() ? `• 🔢 *Quantity:* ${data.quantity.trim()}\n` : '';
  const dateLine = data.requestedDate ? `• 🔹 *Ordered On:* ${formatShortDate(data.requestedDate)}\n` : '';
  const notesLine = data.notes && data.notes.trim() ? `• 📝 *Note:* ${data.notes.trim()}\n` : '';

  return `━━━━━━━━━━━━━━━━━━━━━━━
🏥 *${pharmacy.toUpperCase()}*
📦 *STOCK ARRIVAL NOTIFICATION*
━━━━━━━━━━━━━━━━━━━━━━━

Hello *${customerGreeting}*,

Good news! The product/medicine you requested is now *IN STOCK* and ready for pickup:

───────────────────────
💊 *Product Name:* *${data.productName}*
${qtyLine}${dateLine}${notesLine}📍 *Available at:* *${pharmacy}*
───────────────────────

✨ Please visit our pharmacy at your earliest convenience to collect your medicine.

Thank you for choosing *${pharmacy}*! 🙏`;
}


export interface WhatsAppStatementData {
  customerName: string;
  recipientPhone: string;
  totalPurchasesCount: number;
  totalBilled: number;
  totalPaid: number;
  totalDiscount?: number;
  outstandingBalance: number;
  pendingBills: Array<{
    date: string | Date;
    amount: number;
    itemsSummary?: string;
  }>;
  pharmacyName?: string;
  upiId?: string | null;
}

/**
 * Builds polite and detailed customer account statement message for WhatsApp
 */
export function buildWhatsAppCustomerStatementText(data: WhatsAppStatementData): string {
  const pharmacy = data.pharmacyName || 'Revathi Medicals & Distributors';
  const totalBilledStr = formatINR(data.totalBilled);
  const totalPaidStr = formatINR(data.totalPaid);
  const balanceStr = formatINR(data.outstandingBalance);
  const upiLine = data.upiId ? `\n💳 *UPI ID:* \`${data.upiId}\`` : '';
  const customerGreeting = formatCustomerSalutation(data.customerName);

  let pendingListText = '';
  if (data.pendingBills.length > 0) {
    const lines = data.pendingBills.map((b, idx) => {
      const dStr = formatShortDate(b.date);
      const amtStr = formatINR(b.amount);
      const itemNote = b.itemsSummary ? ` (${b.itemsSummary})` : '';
      return `  ${idx + 1}. ${dStr}: *${amtStr}*${itemNote}`;
    });
    pendingListText = `\n\n📌 *Date-Wise Pending Credit Bills (${data.pendingBills.length}):*\n` + lines.join('\n');
  }

  const savingsLine = data.totalDiscount && data.totalDiscount > 0
    ? `\n• 🎁 *Your Lifetime Savings:* *${formatINR(data.totalDiscount)}*`
    : '';

  return `━━━━━━━━━━━━━━━━━━━━━━━
🏥 *${pharmacy.toUpperCase()}*
📋 *COMPLETE ACCOUNT STATEMENT*
━━━━━━━━━━━━━━━━━━━━━━━

Hello *${customerGreeting}*,

Here is your full account statement and balance summary from *${pharmacy}*:

───────────────────────
📊 *Account Summary:*
• Total Invoices: ${data.totalPurchasesCount}
• Total Billed: *${totalBilledStr}*
• Total Paid: *${totalPaidStr}*${savingsLine}
• 🔴 *Total Outstanding Balance:* *${balanceStr}*
───────────────────────${pendingListText}${upiLine}

Please settle the cumulative outstanding balance at your earliest convenience.
Thank you for choosing *${pharmacy}*! 🙏`;
}

/**
 * Generates direct WhatsApp chat link (works for WhatsApp Web & WhatsApp App)
 */
export function getWhatsAppDirectUrl(phone: string, text: string): string {
  const cleanPhone = formatPhoneForWhatsApp(phone);
  const encodedText = encodeURIComponent(text);
  return `https://wa.me/${cleanPhone}?text=${encodedText}`;
}

/**
 * Renders a DOM element (bill or receipt card) as a crisp JPEG base64 data URI for automatic WhatsApp bot sending
 */
export async function generateReceiptJpegDataUrl(element: HTMLElement): Promise<string> {
  return toJpeg(element, {
    quality: 0.88,
    pixelRatio: 2,
    skipFonts: true,
    backgroundColor: '#ffffff',
    filter: (node) => {
      if (node instanceof HTMLElement && (node.classList.contains('no-print') || node.tagName === 'BUTTON')) {
        return false;
      }
      return true;
    },
  });
}

/**
 * Converts a DOM element (the bill summary card or receipt) into a JPEG file and downloads it
 */
export async function downloadReceiptAsJpeg(element: HTMLElement, filename = 'Purchase_Summary.jpg'): Promise<string> {
  try {
    const dataUrl = await toJpeg(element, {
      quality: 0.95,
      pixelRatio: 2,
      skipFonts: true,
      backgroundColor: '#ffffff',
      filter: (node) => {
        if (node instanceof HTMLElement && (node.classList.contains('no-print') || node.tagName === 'BUTTON')) {
          return false;
        }
        return true;
      },
    });

    const link = document.createElement('a');
    link.download = filename;
    link.href = dataUrl;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);

    return dataUrl;
  } catch (err) {
    console.error('Failed to generate JPEG receipt:', err);
    throw new Error('Could not generate receipt image');
  }
}

/**
 * Copies the invoice/receipt image directly to the system clipboard so user can paste (Ctrl+V) into WhatsApp.
 * Uses Promise<Blob> inside ClipboardItem first so Chrome/Safari preserve the click gesture during rendering.
 */
export async function copyReceiptImageToClipboard(element: HTMLElement): Promise<boolean> {
  if (!navigator.clipboard || typeof window === 'undefined' || !window.ClipboardItem) {
    return false;
  }

  const renderOptions = {
    quality: 0.95,
    pixelRatio: 2,
    skipFonts: true,
    backgroundColor: '#ffffff',
    filter: (node: HTMLElement) => {
      if (node instanceof HTMLElement && (node.classList.contains('no-print') || node.tagName === 'BUTTON')) {
        return false;
      }
      return true;
    },
  };

  try {
    const blobPromise = toBlob(element, renderOptions).then((blob) => {
      if (!blob) throw new Error('Failed to render image blob');
      return blob;
    });

    await navigator.clipboard.write([
      new ClipboardItem({
        'image/png': blobPromise,
      }),
    ]);

    return true;
  } catch {
    // Fallback for browsers that do not accept Promise<Blob> in ClipboardItem
    try {
      const blob = await toBlob(element, renderOptions);
      if (!blob) return false;
      await navigator.clipboard.write([
        new ClipboardItem({
          'image/png': blob,
        }),
      ]);
      return true;
    } catch (err) {
      console.warn('Clipboard write image not supported or failed:', err);
      return false;
    }
  }
}
