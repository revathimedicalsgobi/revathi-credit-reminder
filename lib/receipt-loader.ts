import { ReceiptDetails } from './types';

/**
 * Fetches the exact consolidated payment receipt (including ALL bills paid together
 * under the same receipt_number) from the server. Falls back to the provided object if offline/error.
 */
export async function fetchFullReceipt(params: {
  receiptNumber?: string | null;
  purchaseId?: string | null;
  paidAt?: string | null;
  fallback: ReceiptDetails;
}): Promise<ReceiptDetails> {
  const { receiptNumber, purchaseId, paidAt, fallback } = params;
  const key = receiptNumber && receiptNumber.trim() ? encodeURIComponent(receiptNumber.trim()) : 'by-purchase';
  const qs = new URLSearchParams();
  if (purchaseId) qs.set('purchaseId', purchaseId);
  if (paidAt) qs.set('paidAt', paidAt);

  try {
    const url = `/api/receipts/${key}${qs.toString() ? `?${qs.toString()}` : ''}`;
    const res = await fetch(url, { cache: 'no-store' });
    if (res.ok) {
      const data = await res.json();
      if (data?.receipt) {
        return data.receipt as ReceiptDetails;
      }
    }
  } catch {
    // fallback below
  }

  return fallback;
}
