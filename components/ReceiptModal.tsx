'use client';

import React, { useState, useRef } from 'react';
import {
  X,
  Printer,
  Download,
  MessageCircle,
  Receipt,
  CheckCircle2,
  FileText,
} from 'lucide-react';
import { formatINR } from '@/lib/calculations';
import { formatDisplayDate, formatShortDate, numberToIndianRupeeWords } from '@/lib/utils';
import { ReceiptDetails } from '@/lib/types';
import {
  downloadReceiptAsJpeg,
  generateReceiptJpegDataUrl,
  copyReceiptImageToClipboard,
  buildWhatsAppPaymentReceiptText,
  getWhatsAppDirectUrl,
} from '@/lib/whatsapp-share';

interface ReceiptModalProps {
  isOpen: boolean;
  onClose: () => void;
  receipt: ReceiptDetails | null;
  pharmacyName?: string;
  upiId?: string | null;
}

export function ReceiptModal({
  isOpen,
  onClose,
  receipt,
  pharmacyName = 'Revathi Medicals & Distributors',
  upiId,
}: ReceiptModalProps) {
  const receiptRef = useRef<HTMLDivElement>(null);
  const [isExporting, setIsExporting] = useState(false);
  const [isSendingWhatsApp, setIsSendingWhatsApp] = useState(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [formatMode, setFormatMode] = useState<'a5' | 'thermal'>('a5');

  if (!isOpen || !receipt) return null;

  const showToast = (msg: string) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg(null), 4000);
  };

  const handlePrint = () => {
    // Inject temporary @page style matching chosen print paper format (A5 or 80mm thermal)
    const styleId = 'dynamic-receipt-print-page';
    const oldStyle = document.getElementById(styleId);
    if (oldStyle) oldStyle.remove();

    const styleEl = document.createElement('style');
    styleEl.id = styleId;
    styleEl.textContent =
      formatMode === 'thermal'
        ? `@media print { @page { size: 80mm auto; margin: 2mm; } body > *:not(#receipt-print-portal) { } }`
        : `@media print { @page { size: A5 portrait; margin: 6mm; } }`;
    document.head.appendChild(styleEl);

    document.body.classList.add('printing-receipt-modal');
    window.print();
    setTimeout(() => {
      document.body.classList.remove('printing-receipt-modal');
      styleEl.remove();
    }, 500);
  };

  const handleDownloadImage = async () => {
    if (!receiptRef.current) return;
    try {
      setIsExporting(true);
      const safeName = (receipt.customer_name || 'Customer').replace(/[^a-zA-Z0-9]/g, '_');
      await downloadReceiptAsJpeg(
        receiptRef.current,
        `Receipt_${receipt.receipt_number}_${safeName}.jpg`
      );
      showToast('Receipt image downloaded successfully!');
    } catch {
      showToast('Failed to download receipt image.');
    } finally {
      setIsExporting(false);
    }
  };

  const [isSendingAutoBot, setIsSendingAutoBot] = useState(false);

  const buildReceiptMsg = (phone: string) =>
    buildWhatsAppPaymentReceiptText({
      receiptNumber: receipt.receipt_number,
      receiptDate: receipt.receipt_date,
      billNumber: receipt.bill_number,
      customerName: receipt.customer_name,
      recipientPhone: phone,
      amountReceived: receipt.amount_received,
      totalBillAmount: receipt.total_bill_amount,
      previousPaid: receipt.previous_paid,
      remainingBalance: receipt.remaining_balance,
      paymentMode: receipt.payment_mode,
      pharmacyName: receipt.pharmacy_name || pharmacyName,
      upiId,
      notes: receipt.notes,
      isMultiBill: receipt.is_multi_bill,
      billAllocations: receipt.bill_allocations,
      totalOutstandingBalance: receipt.total_outstanding_balance,
    });

  const handleAutoSendReceiptBot = async () => {
    const phone = receipt.whatsapp_number;
    if (!phone) {
      showToast('No customer phone number available.');
      return;
    }

    const receiptText = buildReceiptMsg(phone);
    setIsSendingAutoBot(true);

    try {
      let imageDataUrl: string | undefined;
      if (receiptRef.current) {
        try {
          imageDataUrl = await generateReceiptJpegDataUrl(receiptRef.current);
        } catch (err) {
          console.warn('Receipt image capture fallback to text:', err);
        }
      }

      const res = await fetch('/api/whatsapp/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          to: phone,
          message: receiptText,
          ...(imageDataUrl ? { image: imageDataUrl } : {}),
        }),
      });

      const data = await res.json();
      if (res.ok && data.success) {
        showToast(
          imageDataUrl
            ? `Receipt image + details sent automatically to ${receipt.customer_name}!`
            : `Receipt sent automatically to ${receipt.customer_name}!`
        );
      } else {
        showToast(`Bot error: ${data?.error || 'Could not send automatically. Try Copy + WhatsApp.'}`);
      }
    } catch {
      showToast('Network error sending receipt automatically.');
    } finally {
      setIsSendingAutoBot(false);
    }
  };

  const handleSendWhatsApp = async () => {
    const phone = receipt.whatsapp_number;
    if (!phone) {
      showToast('No customer phone number available.');
      return;
    }

    const receiptText = buildReceiptMsg(phone);

    const directUrl = getWhatsAppDirectUrl(phone, receiptText);
    setIsSendingWhatsApp(true);

    let copied = false;
    try {
      // 1. Copy receipt image to clipboard FIRST so browser keeps click gesture permission
      if (receiptRef.current) {
        copied = await copyReceiptImageToClipboard(receiptRef.current);
        if (!copied) {
          // Fallback: download JPEG if browser restricts image clipboard
          const safeName = (receipt.customer_name || 'Customer').replace(/[^a-zA-Z0-9]/g, '_');
          await downloadReceiptAsJpeg(
            receiptRef.current,
            `Receipt_${receipt.receipt_number}_${safeName}.jpg`
          );
        }
      }

      // 2. Redirect / open WhatsApp chat ready to paste image
      const opened = window.open(directUrl, '_blank', 'noopener,noreferrer');
      if (!opened) {
        window.location.href = directUrl;
      }

      showToast(
        copied
          ? 'Receipt image copied! Press Ctrl+V (Paste) in WhatsApp.'
          : 'WhatsApp opened! Receipt image downloaded (clipboard blocked by browser).'
      );
    } catch {
      window.open(directUrl, '_blank', 'noopener,noreferrer');
      showToast('WhatsApp opened with payment receipt text!');
    } finally {
      setIsSendingWhatsApp(false);
    }
  };

  const amountInWords = numberToIndianRupeeWords(receipt.amount_received);
  const effectiveBalanceAfter =
    receipt.total_outstanding_balance !== undefined
      ? receipt.total_outstanding_balance
      : receipt.remaining_balance;
  const isSettled = effectiveBalanceAfter <= 0;
  const isMultiBill =
    Boolean(receipt.is_multi_bill) &&
    Array.isArray(receipt.bill_allocations) &&
    receipt.bill_allocations.length > 0;
  const brandName = receipt.pharmacy_name || pharmacyName;

  return (
    <div className="receipt-modal-backdrop fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 bg-slate-950/75 backdrop-blur-sm animate-in fade-in duration-150">
      <div
        className="receipt-modal-shell bg-white rounded-3xl max-w-2xl w-full shadow-2xl border border-slate-200 flex flex-col max-h-[94vh] overflow-hidden"
        role="dialog"
        aria-modal="true"
      >
        {/* Modal Header Toolbar */}
        <div className="no-print px-4 py-3.5 border-b border-slate-200 flex items-center justify-between bg-slate-50">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-emerald-100 text-[#007A33] flex items-center justify-center border border-emerald-200">
              <Receipt className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm sm:text-base font-black text-slate-900">
                Official Payment Receipt
              </h3>
              <p className="text-[11px] text-slate-500 font-mono">
                {receipt.receipt_number}
                {isMultiBill ? ` • ${receipt.bill_allocations!.length} Bills` : ''}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <div className="flex items-center p-0.5 bg-slate-200/80 rounded-lg text-[11px] font-bold">
              <button
                type="button"
                onClick={() => setFormatMode('a5')}
                className={`px-2.5 py-1 rounded-md transition-all inline-flex items-center gap-1 ${
                  formatMode === 'a5' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                }`}
              >
                <FileText className="w-3 h-3" />
                <span>A5 Sheet</span>
              </button>
              <button
                type="button"
                onClick={() => setFormatMode('thermal')}
                className={`px-2.5 py-1 rounded-md transition-all ${
                  formatMode === 'thermal' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                }`}
              >
                Thermal 80mm
              </button>
            </div>

            <button
              onClick={onClose}
              className="p-1.5 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-200 transition-colors"
              title="Close receipt"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Toast Alert */}
        {toastMsg && (
          <div className="no-print mx-4 mt-3 p-2.5 bg-[#007A33] text-white rounded-xl text-xs font-semibold flex items-center justify-between shadow-sm">
            <span>{toastMsg}</span>
            <button onClick={() => setToastMsg(null)} className="text-white font-bold ml-2">
              ✕
            </button>
          </div>
        )}

        {/* Printable Receipt Container */}
        <div className="receipt-scroll-area flex-1 overflow-y-auto p-3 sm:p-5 bg-slate-100 flex items-start justify-center">
          <div
            ref={receiptRef}
            id="printable-official-receipt"
            className={`bg-white text-slate-900 w-full shadow-lg overflow-hidden transition-all ${
              formatMode === 'thermal'
                ? 'max-w-[302px] font-mono text-[11px] rounded-xl border border-slate-300 p-4'
                : 'max-w-[540px] rounded-2xl border border-slate-300'
            }`}
          >
            {/* Brand Top Bar */}
            {formatMode === 'a5' ? (
              <>
                <div className="h-1.5 w-full bg-gradient-to-r from-[#007A33] via-[#009944] to-[#E67E22]" />

                {/* Professional Letterhead Header */}
                <div className="px-5 py-4 flex items-center justify-between gap-4 border-b border-slate-200 bg-white">
                  <div className="flex items-center gap-3.5 min-w-0">
                    <div className="w-16 h-16 flex-shrink-0 flex items-center justify-center rounded-xl border border-slate-100 bg-white p-1">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src="/revathi-logo.png"
                        alt="Revathi Medicals Logo"
                        className="w-full h-full object-contain"
                      />
                    </div>
                    <div className="min-w-0">
                      <h2 className="text-base sm:text-lg font-black uppercase tracking-tight text-[#007A33] leading-tight">
                        {brandName}
                      </h2>
                      <p className="text-[11px] font-bold text-[#E67E22] tracking-wide mt-0.5">
                        Your Partner in Health
                      </p>
                      <p className="text-[10px] text-slate-500 font-medium mt-0.5">
                        Retail &amp; Wholesale Pharmacy • Credit Payment Counter
                      </p>
                    </div>
                  </div>

                  <div className="text-right flex-shrink-0">
                    <span className="inline-block px-3 py-1 rounded-md bg-[#007A33] text-white text-[10px] font-black uppercase tracking-widest">
                      Payment Receipt
                    </span>
                    <div className="mt-1.5 text-[10px] text-slate-500 font-medium">
                      Receipt No
                    </div>
                    <div className="font-mono text-xs font-black text-slate-900">
                      {receipt.receipt_number}
                    </div>
                  </div>
                </div>

                {/* Metadata & Customer Grid */}
                <div className="px-5 py-3.5 bg-slate-50/80 border-b border-slate-200 grid grid-cols-2 gap-4 text-xs">
                  <div className="space-y-0.5">
                    <span className="text-[9px] font-bold uppercase tracking-wider text-slate-400 block">
                      Received From
                    </span>
                    <div className="text-sm font-black text-slate-900 leading-snug">
                      {receipt.customer_name}
                    </div>
                    {receipt.whatsapp_number && (
                      <div className="font-mono text-[11px] text-slate-600">
                        {receipt.whatsapp_number}
                      </div>
                    )}
                  </div>

                  <div className="space-y-1.5 text-right">
                    <div>
                      <span className="text-[9px] font-bold uppercase tracking-wider text-slate-400 block">
                        Payment Date &amp; Time
                      </span>
                      <span className="font-bold text-slate-800 text-[11px]">
                        {formatDisplayDate(receipt.receipt_date)}
                      </span>
                    </div>
                    <div className="flex items-center justify-end gap-2">
                      <span className="text-[9px] font-bold uppercase text-slate-400">Mode:</span>
                      <span className="px-2 py-0.5 rounded bg-emerald-100 text-[#007A33] border border-emerald-200 font-black text-[10px] uppercase">
                        {receipt.payment_mode || 'CASH'}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Bill-Wise Breakdown Table */}
                <div className="px-5 py-4 space-y-3.5">
                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <span className="text-[10px] font-black uppercase tracking-wider text-slate-500">
                        {isMultiBill ? 'Bill-Wise Payment Allocation' : 'Bill Payment Summary'}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[9px] font-black uppercase ${
                          isSettled
                            ? 'bg-emerald-100 text-[#007A33] border border-emerald-200'
                            : 'bg-orange-100 text-orange-800 border border-orange-200'
                        }`}
                      >
                        {isSettled ? (
                          <>
                            <CheckCircle2 className="w-2.5 h-2.5" /> Settled
                          </>
                        ) : (
                          'Balance Pending'
                        )}
                      </span>
                    </div>

                    <div className="border border-slate-200 rounded-xl overflow-hidden">
                      <table className="w-full text-[11px] border-collapse">
                        <thead>
                          <tr className="bg-slate-100 text-slate-600 text-[9px] uppercase tracking-wider font-extrabold border-b border-slate-200">
                            <th className="py-2 px-2.5 text-left">Bill No</th>
                            <th className="py-2 px-2 text-left">Date</th>
                            <th className="py-2 px-2 text-right">Bill Amt</th>
                            <th className="py-2 px-2 text-right">Prev Paid</th>
                            <th className="py-2 px-2 text-right text-[#007A33]">Paid Now</th>
                            <th className="py-2 px-2.5 text-right">Bal Due</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {isMultiBill ? (
                            receipt.bill_allocations!.map((alloc, idx) => (
                              <tr key={alloc.purchase_id || idx} className="bg-white">
                                <td className="py-2 px-2.5 font-mono font-bold text-slate-900">
                                  {alloc.bill_number}
                                </td>
                                <td className="py-2 px-2 text-slate-600 whitespace-nowrap">
                                  {alloc.purchase_date ? formatShortDate(alloc.purchase_date) : '—'}
                                </td>
                                <td className="py-2 px-2 text-right text-slate-700 font-medium">
                                  {formatINR(alloc.bill_amount)}
                                </td>
                                <td className="py-2 px-2 text-right text-slate-500">
                                  {alloc.previous_paid > 0 ? formatINR(alloc.previous_paid) : '—'}
                                </td>
                                <td className="py-2 px-2 text-right font-black text-[#007A33]">
                                  {formatINR(alloc.paid_now)}
                                </td>
                                <td
                                  className={`py-2 px-2.5 text-right font-bold ${
                                    alloc.remaining_balance <= 0 ? 'text-[#007A33]' : 'text-rose-700'
                                  }`}
                                >
                                  {alloc.remaining_balance <= 0 ? 'PAID' : formatINR(alloc.remaining_balance)}
                                </td>
                              </tr>
                            ))
                          ) : (
                            <tr className="bg-white">
                              <td className="py-2.5 px-2.5 font-mono font-bold text-slate-900">
                                {receipt.bill_number}
                              </td>
                              <td className="py-2.5 px-2 text-slate-600 whitespace-nowrap">
                                {formatShortDate(receipt.receipt_date)}
                              </td>
                              <td className="py-2.5 px-2 text-right text-slate-700 font-medium">
                                {formatINR(receipt.total_bill_amount)}
                              </td>
                              <td className="py-2.5 px-2 text-right text-slate-500">
                                {receipt.previous_paid > 0 ? formatINR(receipt.previous_paid) : '—'}
                              </td>
                              <td className="py-2.5 px-2 text-right font-black text-[#007A33]">
                                {formatINR(receipt.amount_received)}
                              </td>
                              <td
                                className={`py-2.5 px-2.5 text-right font-bold ${
                                  receipt.remaining_balance <= 0 ? 'text-[#007A33]' : 'text-rose-700'
                                }`}
                              >
                                {receipt.remaining_balance <= 0 ? 'PAID' : formatINR(receipt.remaining_balance)}
                              </td>
                            </tr>
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  {/* Highlighted Amount Received Card */}
                  <div className="rounded-xl border-2 border-[#007A33] bg-gradient-to-r from-emerald-50/90 via-white to-orange-50/60 p-3.5 flex items-center justify-between gap-4">
                    <div className="min-w-0">
                      <span className="text-[10px] font-black uppercase tracking-widest text-[#007A33] block">
                        Total Amount Received
                      </span>
                      <p className="text-[10px] text-slate-600 font-semibold italic mt-0.5 leading-snug">
                        {amountInWords}
                      </p>
                      {receipt.notes && (
                        <p className="text-[10px] text-slate-500 mt-1">
                          <span className="font-bold text-slate-700">Note:</span> {receipt.notes}
                        </p>
                      )}
                    </div>
                    <div className="text-right flex-shrink-0">
                      <div className="text-2xl sm:text-3xl font-black text-[#007A33] tracking-tight">
                        {formatINR(receipt.amount_received)}
                      </div>
                      <div className="text-[10px] font-bold text-slate-600 mt-0.5">
                        {isSettled ? (
                          <span className="text-[#007A33]">Account Balance: ₹0 (Cleared)</span>
                        ) : (
                          <span className="text-rose-700">
                            Account Balance Due: {formatINR(effectiveBalanceAfter)}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Compact Footer & Signatory */}
                  <div className="pt-4 border-t border-dashed border-slate-300 flex items-end justify-between gap-4">
                    <div className="space-y-0.5 text-[10px] text-slate-500">
                      <p className="font-bold text-slate-700">Thank you for your prompt payment!</p>
                      <p>This is a computer-generated official receipt.</p>
                      {upiId && (
                        <p className="font-mono text-[9px] text-slate-600">
                          UPI: <span className="font-bold">{upiId}</span>
                        </p>
                      )}
                    </div>

                    <div className="text-center flex-shrink-0">
                      <div className="text-[9px] text-slate-400 mb-0.5 font-semibold">
                        For {brandName}
                      </div>
                      <div className="h-12 flex items-end justify-center mb-0.5">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src="/authorized-sign.png"
                          alt="Authorized Signature"
                          className="h-11 w-auto object-contain select-none"
                        />
                      </div>
                      <div className="w-36 border-b border-slate-500 mb-1 mx-auto" />
                      <span className="text-[9px] font-black text-slate-700 uppercase tracking-wider">
                        Authorized Signatory
                      </span>
                    </div>
                  </div>
                </div>

                {/* Bottom Brand Accent Strip */}
                <div className="h-1 w-full bg-gradient-to-r from-[#E67E22] via-[#009944] to-[#007A33]" />
              </>
            ) : (
              /* Thermal 80mm Slip Format */
              <div className="space-y-2.5 text-slate-900">
                <div className="text-center pb-2.5 border-b border-dashed border-slate-400 space-y-1">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src="/revathi-logo.png"
                    alt="Revathi Medicals"
                    className="h-12 w-auto mx-auto object-contain"
                  />
                  <h2 className="text-sm font-black uppercase leading-tight">{brandName}</h2>
                  <p className="text-[9px] font-bold text-slate-600">Your Partner in Health</p>
                  <p className="text-[10px] font-black border-t border-b border-slate-300 py-0.5 mt-1">
                    PAYMENT RECEIPT
                  </p>
                </div>

                <div className="text-[10px] space-y-0.5 pb-2 border-b border-dashed border-slate-400">
                  <div className="flex justify-between">
                    <span>Receipt:</span>
                    <span className="font-bold">{receipt.receipt_number}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>Date:</span>
                    <span>{formatDisplayDate(receipt.receipt_date)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>Customer:</span>
                    <span className="font-bold text-right">{receipt.customer_name}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>Mode:</span>
                    <span className="font-bold uppercase">{receipt.payment_mode || 'CASH'}</span>
                  </div>
                </div>

                <div className="text-[10px] pb-2 border-b border-dashed border-slate-400 space-y-1">
                  <div className="flex justify-between font-bold border-b border-slate-200 pb-0.5">
                    <span>Bill No</span>
                    <span>Paid</span>
                    <span>Bal</span>
                  </div>
                  {isMultiBill ? (
                    receipt.bill_allocations!.map((a, idx) => (
                      <div key={a.purchase_id || idx} className="flex justify-between">
                        <span>{a.bill_number}</span>
                        <span className="font-bold">{formatINR(a.paid_now)}</span>
                        <span>{a.remaining_balance <= 0 ? 'PAID' : formatINR(a.remaining_balance)}</span>
                      </div>
                    ))
                  ) : (
                    <div className="flex justify-between">
                      <span>{receipt.bill_number}</span>
                      <span className="font-bold">{formatINR(receipt.amount_received)}</span>
                      <span>{receipt.remaining_balance <= 0 ? 'PAID' : formatINR(receipt.remaining_balance)}</span>
                    </div>
                  )}
                </div>

                <div className="text-center py-2 border-b border-dashed border-slate-400">
                  <div className="text-[9px] font-bold uppercase">Amount Received</div>
                  <div className="text-xl font-black">{formatINR(receipt.amount_received)}</div>
                  <div className="text-[9px] mt-0.5">
                    {isSettled ? 'STATUS: FULLY SETTLED' : `Bal Due: ${formatINR(effectiveBalanceAfter)}`}
                  </div>
                </div>

                {receipt.notes && (
                  <p className="text-[9px] text-slate-600">Note: {receipt.notes}</p>
                )}

                <div className="text-center text-[9px] text-slate-500 pt-1">
                  <p>Thank you for your payment!</p>
                  <p>*** Computer Generated Receipt ***</p>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Modal Action Bar */}
        <div className="no-print px-4 py-3 border-t border-slate-200 bg-white flex flex-col sm:flex-row items-center justify-between gap-2.5">
          <button
            type="button"
            onClick={onClose}
            className="w-full sm:w-auto px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-xl transition-colors"
          >
            Close
          </button>

          <div className="flex items-center gap-2 w-full sm:w-auto flex-wrap justify-end">
            <button
              type="button"
              onClick={handleDownloadImage}
              disabled={isExporting}
              className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-bold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-xl transition-all"
            >
              <Download className="w-4 h-4 text-slate-600" />
              <span>{isExporting ? 'Saving...' : 'Download Image'}</span>
            </button>

            <button
              type="button"
              onClick={handlePrint}
              className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-bold text-[#007A33] bg-emerald-50 hover:bg-emerald-100 border border-[#007A33]/40 rounded-xl transition-all"
            >
              <Printer className="w-4 h-4" />
              <span>Print {formatMode === 'a5' ? 'A5 Sheet' : 'Thermal'}</span>
            </button>

            <button
              type="button"
              onClick={handleSendWhatsApp}
              disabled={isSendingWhatsApp}
              className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-bold text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 rounded-xl transition-all"
              title="Copies receipt image and opens WhatsApp Web"
            >
              <MessageCircle className="w-3.5 h-3.5 text-slate-500" />
              <span>{isSendingWhatsApp ? 'Copying...' : 'Copy + Web'}</span>
            </button>

            <button
              type="button"
              onClick={handleAutoSendReceiptBot}
              disabled={isSendingAutoBot}
              className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-black text-white bg-[#007A33] hover:bg-[#006128] rounded-xl shadow-md transition-all disabled:opacity-50"
              title="Send receipt image + text automatically via free WhatsApp bot"
            >
              <MessageCircle className="w-4 h-4" />
              <span>{isSendingAutoBot ? 'Sending Image...' : 'Auto Send (Image)'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
