'use client';

import React, { useState } from 'react';
import { formatINR } from '@/lib/calculations';
import { formatShortDate, numberToIndianRupeeWords } from '@/lib/utils';
import { PaymentStatusBadge } from '@/components/StatusBadge';
import { PaymentStatus } from '@/lib/types';
import { Printer, QrCode, Download, MessageCircle, Check, ExternalLink } from 'lucide-react';

import {
  buildWhatsAppSummaryText,
  getWhatsAppDirectUrl,
  downloadReceiptAsJpeg,
  generateReceiptJpegDataUrl,
  copyReceiptImageToClipboard,
} from '@/lib/whatsapp-share';

export interface PurchaseSummaryItem {
  itemName: string;
  quantity: number;
  mrp: number;
  discount?: number;
  discount_percent?: number;
  discount_amount?: number;
  grossAmount?: number;
  netAmount: number;
}

interface PurchaseSummaryCardProps {
  pharmacyName?: string;
  billNumber?: string | null;
  customerName: string;
  whatsappNumber?: string;
  purchaseDate: string | Date;
  items: PurchaseSummaryItem[];
  grossTotal: number;
  totalDiscount: number;
  roundOff?: number;
  amountPayable: number;
  paidAmount?: number;
  balanceDue?: number;
  paymentStatus: PaymentStatus;
  upiId?: string | null;
  paymentQrUrl?: string | null;
  previousBalance?: number;
  cumulativeTotal?: number;
  dateWisePendingBills?: Array<{
    date: string | Date;
    amount: number;
  }>;
  showPrintButton?: boolean;
  showShareActions?: boolean;
  cardId?: string;
  className?: string;
}

export function PurchaseSummaryCard({
  pharmacyName = 'Revathi Medicals & Distributors',
  billNumber,
  customerName,
  whatsappNumber,
  purchaseDate,
  items,
  grossTotal,
  totalDiscount,
  roundOff = 0,
  amountPayable,
  paidAmount = 0,
  balanceDue,
  paymentStatus,
  upiId,
  paymentQrUrl,
  previousBalance = 0,
  cumulativeTotal,
  dateWisePendingBills,
  showPrintButton = true,
  showShareActions = true,
  cardId = 'purchase-summary-card-capture',
  className = '',
}: PurchaseSummaryCardProps) {
  const [isExporting, setIsExporting] = useState(false);
  const [copiedSuccess, setCopiedSuccess] = useState(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [isSendingDirect, setIsSendingDirect] = useState(false);

  const effectiveBalanceDue =
    balanceDue !== undefined ? balanceDue : Math.max(0, amountPayable - paidAmount);
  const displayTotal = paidAmount > 0 ? effectiveBalanceDue : amountPayable;
  const effectiveCumulative =
    cumulativeTotal || previousBalance + effectiveBalanceDue;

  const handlePrint = () => {
    window.print();
  };

  const handleDownloadJpeg = async () => {
    const cardEl = document.getElementById(cardId);
    if (!cardEl) return;
    try {
      setIsExporting(true);
      const safeName = (customerName || 'Customer').replace(/[^a-zA-Z0-9]/g, '_');
      await downloadReceiptAsJpeg(cardEl, `Bill_${billNumber || safeName}_${Date.now()}.jpg`);
      setToastMsg('Bill JPEG downloaded successfully!');
      setTimeout(() => setToastMsg(null), 4000);
    } catch (err) {
      console.error(err);
      setToastMsg('Failed to generate image');
    } finally {
      setIsExporting(false);
    }
  };

  const handleSendAutomatedWhatsApp = async () => {
    const phone = whatsappNumber || '';
    if (!phone) {
      setToastMsg('No phone number available for this customer');
      setTimeout(() => setToastMsg(null), 4000);
      return;
    }

    const textMsg = buildWhatsAppSummaryText({
      customerName,
      recipientPhone: phone,
      purchaseDate,
      items,
      grossTotal,
      totalDiscount,
      roundOff,
      amountPayable,
      paidAmount,
      balanceDue: effectiveBalanceDue,
      pharmacyName,
      upiId,
      previousBalance,
      cumulativeTotal,
      dateWisePendingBills,
    });

    setIsSendingDirect(true);

    try {
      const cardEl = document.getElementById(cardId);
      let imageDataUrl: string | undefined;
      if (cardEl) {
        try {
          imageDataUrl = await generateReceiptJpegDataUrl(cardEl);
        } catch (imgErr) {
          console.warn('Bill image capture fallback to text:', imgErr);
        }
      }

      const res = await fetch('/api/whatsapp/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          to: phone,
          message: textMsg,
          ...(imageDataUrl ? { image: imageDataUrl } : {}),
        }),
      });

      const data = await res.json();
      if (res.ok && data.success) {
        setToastMsg(
          imageDataUrl
            ? `Bill image + summary sent automatically to ${customerName || 'customer'}!`
            : `WhatsApp bill sent automatically to ${customerName || 'customer'}!`
        );
      } else {
        const chatUrl = getWhatsAppDirectUrl(phone, textMsg);
        window.open(chatUrl, '_blank', 'noopener,noreferrer');
        setToastMsg(`Bot issue: ${data?.error || 'Opened in WhatsApp Web'}`);
      }
    } catch {
      const chatUrl = getWhatsAppDirectUrl(phone, textMsg);
      window.open(chatUrl, '_blank', 'noopener,noreferrer');
      setToastMsg('Network error. Opened in WhatsApp Web.');
    } finally {
      setIsSendingDirect(false);
      setTimeout(() => setToastMsg(null), 5000);
    }
  };

  const handleWhatsAppWebDirect = async () => {
    const cardEl = document.getElementById(cardId);
    const phone = whatsappNumber || '';
    if (!phone) {
      setToastMsg('No WhatsApp number available for this customer');
      setTimeout(() => setToastMsg(null), 4000);
      return;
    }

    const textMsg = buildWhatsAppSummaryText({
      customerName,
      recipientPhone: phone,
      purchaseDate,
      items,
      grossTotal,
      totalDiscount,
      roundOff,
      amountPayable,
      paidAmount,
      balanceDue: effectiveBalanceDue,
      pharmacyName,
      upiId,
      previousBalance,
      cumulativeTotal,
      dateWisePendingBills,
    });

    const chatUrl = getWhatsAppDirectUrl(phone, textMsg);
    let copied = false;

    // 1. Copy invoice image to clipboard FIRST (preserves browser click gesture)
    if (cardEl) {
      try {
        setIsExporting(true);
        copied = await copyReceiptImageToClipboard(cardEl);
        if (copied) {
          setCopiedSuccess(true);
          setTimeout(() => setCopiedSuccess(false), 7000);
        } else {
          // Fallback: download JPEG if browser blocks image clipboard
          const safeName = (customerName || 'Customer').replace(/[^a-zA-Z0-9]/g, '_');
          await downloadReceiptAsJpeg(cardEl, `Bill_${billNumber || safeName}.jpg`);
        }
      } catch (e) {
        console.warn('Image copy notice:', e);
      } finally {
        setIsExporting(false);
      }
    }

    // 2. Redirect / open WhatsApp chat ready to paste image
    const opened = window.open(chatUrl, '_blank', 'noopener,noreferrer');
    if (!opened) {
      window.location.href = chatUrl;
    }

    setToastMsg(
      copied
        ? 'Invoice image copied! Press Ctrl+V (Paste) in WhatsApp.'
        : 'WhatsApp opened! Invoice image downloaded (clipboard blocked by browser).'
    );
    setTimeout(() => setToastMsg(null), 7000);
  };

  const totalQty = items.reduce((sum, i) => sum + (Number(i.quantity) || 0), 0);

  return (
    <div className="space-y-3">
      {/* Toast Notification */}
      {toastMsg && (
        <div className="no-print p-3 bg-[#007A33] text-white rounded-xl text-xs font-semibold flex items-center justify-between shadow-md">
          <div className="flex items-center gap-2">
            <MessageCircle className="w-4 h-4 text-emerald-200" />
            <span>{toastMsg}</span>
          </div>
          <button onClick={() => setToastMsg(null)} className="text-emerald-200 hover:text-white font-bold text-xs">
            ✕
          </button>
        </div>
      )}

      {/* A5 Professional Invoice Card */}
      <div
        id={cardId}
        className={`bg-white rounded-2xl border border-slate-300 shadow-lg overflow-hidden print-container a5-bill-sheet text-slate-900 ${className}`}
      >
        {/* Top Brand Accent Bar */}
        <div className="h-1.5 w-full bg-gradient-to-r from-[#007A33] via-[#009944] to-[#E67E22]" />

        {/* Professional Pharmacy Letterhead */}
        <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-3 bg-white">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-14 h-14 sm:w-16 sm:h-16 flex-shrink-0 flex items-center justify-center rounded-xl border border-slate-100 bg-white p-0.5">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/revathi-logo.png"
                alt="Revathi Medicals Logo"
                className="w-full h-full object-contain"
              />
            </div>
            <div className="min-w-0">
              <h2 className="text-base sm:text-lg font-black uppercase tracking-tight text-[#007A33] leading-tight">
                {pharmacyName}
              </h2>
              <p className="text-[11px] font-bold text-[#E67E22] tracking-wide">
                Your Partner in Health
              </p>
              <p className="text-[10px] text-slate-500 font-medium">
                Retail &amp; Wholesale Healthcare Pharmacy
              </p>
            </div>
          </div>

          <div className="text-right flex-shrink-0 space-y-1">
            <span className="inline-block px-2.5 py-0.5 rounded bg-[#007A33] text-white text-[10px] font-black uppercase tracking-widest">
              Sale Invoice
            </span>
            {billNumber && (
              <div className="font-mono text-xs font-black text-slate-900">
                {billNumber}
              </div>
            )}
            <div className="text-[10px] text-slate-500 font-semibold">
              {formatShortDate(purchaseDate)}
            </div>
            {showPrintButton && (
              <button
                onClick={handlePrint}
                type="button"
                className="no-print inline-flex items-center gap-1 px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-300 rounded-lg text-[10px] font-bold transition-colors"
                title="Print A5 Invoice"
              >
                <Printer className="w-3 h-3" />
                <span>Print A5</span>
              </button>
            )}
          </div>
        </div>

        {/* Customer & Status Bar */}
        <div className="px-4 sm:px-5 py-2.5 bg-slate-50/90 border-b border-slate-200 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <span className="text-[9px] font-bold uppercase tracking-wider text-slate-400 block">
              Bill To (Customer)
            </span>
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-sm sm:text-base font-black text-slate-900 leading-tight">
                {customerName || 'Customer'}
              </span>
              {whatsappNumber && (
                <span className="text-[11px] text-slate-600 font-mono">
                  • {whatsappNumber}
                </span>
              )}
            </div>
          </div>

          <div className="text-right flex-shrink-0">
            <span className="text-[9px] font-bold uppercase tracking-wider text-slate-400 block mb-0.5">
              Status
            </span>
            <PaymentStatusBadge status={paymentStatus} />
          </div>
        </div>

        {/* Compact Professional Itemized Table (Optimized for A5 Sheet) */}
        <div className="px-3 sm:px-5 py-3">
          <div className="border border-slate-200 rounded-xl overflow-hidden">
            <table className="w-full text-[11px] sm:text-xs border-collapse">
              <thead>
                <tr className="bg-[#007A33] text-white text-[9px] sm:text-[10px] uppercase tracking-wider font-extrabold">
                  <th className="py-2 px-2 text-center w-8">#</th>
                  <th className="py-2 px-2 text-left">Item / Medicine Description</th>
                  <th className="py-2 px-1.5 text-center w-12">Qty</th>
                  <th className="py-2 px-2 text-right w-20">MRP</th>
                  <th className="py-2 px-1.5 text-center w-14">Disc</th>
                  <th className="py-2 px-2.5 text-right w-24">Net Amt</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-150">
                {items.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="text-center py-6 text-slate-400 italic">
                      No items added yet.
                    </td>
                  </tr>
                ) : (
                  items.map((item, idx) => {
                    const qty = item.quantity || 1;
                    const mrp = item.mrp || 0;
                    const gross = item.grossAmount ?? qty * mrp;
                    const net = item.netAmount;
                    const discAmt =
                      item.discount_amount !== undefined ? item.discount_amount : item.discount || 0;
                    const discPercent =
                      item.discount_percent !== undefined
                        ? item.discount_percent
                        : gross > 0 && discAmt > 0
                        ? Math.round((discAmt / gross) * 100 * 10) / 10
                        : 0;

                    return (
                      <tr
                        key={idx}
                        className={idx % 2 === 1 ? 'bg-slate-50/60' : 'bg-white'}
                      >
                        <td className="py-2 px-2 text-center text-slate-400 font-semibold">
                          {idx + 1}
                        </td>
                        <td className="py-2 px-2 font-bold text-slate-900 leading-snug">
                          {item.itemName || `Item ${idx + 1}`}
                        </td>
                        <td className="py-2 px-1.5 text-center font-bold text-slate-800">
                          {qty}
                        </td>
                        <td className="py-2 px-2 text-right font-mono text-slate-700 whitespace-nowrap">
                          {formatINR(mrp)}
                        </td>
                        <td className="py-2 px-1.5 text-center whitespace-nowrap">
                          {discPercent > 0 ? (
                            <span className="inline-block px-1.5 py-0.5 rounded bg-orange-100 text-[#c95f0d] border border-orange-200 font-black text-[10px]">
                              {discPercent}%
                            </span>
                          ) : (
                            <span className="text-slate-300">—</span>
                          )}
                        </td>
                        <td className="py-2 px-2.5 text-right font-mono font-black text-slate-900 whitespace-nowrap">
                          {formatINR(net)}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
              {items.length > 0 && (
                <tfoot>
                  <tr className="bg-slate-100 border-t border-slate-200 text-[10px] font-bold text-slate-600">
                    <td colSpan={2} className="py-1.5 px-2.5">
                      Total Items: {items.length}
                    </td>
                    <td className="py-1.5 px-1.5 text-center text-slate-900">{totalQty}</td>
                    <td colSpan={2} className="py-1.5 px-2 text-right uppercase">
                      Gross Total:
                    </td>
                    <td className="py-1.5 px-2.5 text-right font-mono text-slate-900">
                      {formatINR(grossTotal)}
                    </td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </div>

        {/* Totals & Amount in Words Row */}
        <div className="px-4 sm:px-5 pb-3 grid grid-cols-12 gap-3 items-start">
          {/* Left: Amount in Words + Optional Savings */}
          <div className="col-span-12 sm:col-span-7 space-y-2">
            <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200">
              <span className="text-[9px] font-bold uppercase tracking-wider text-slate-400 block">
                Amount in Words
              </span>
              <p className="text-[11px] font-bold text-slate-800 italic leading-snug">
                {numberToIndianRupeeWords(displayTotal)}
              </p>
            </div>

            {totalDiscount > 0 && (
              <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-orange-50 border border-orange-200 text-[#c95f0d] text-[11px] font-black">
                <span>You Saved:</span>
                <span>{formatINR(totalDiscount)}</span>
              </div>
            )}

            {/* Compact Cumulative Balance Block */}
            {previousBalance > 0 && (
              <div className="p-2.5 rounded-xl bg-rose-50/80 border border-rose-200 text-[10px] space-y-0.5">
                <div className="font-black uppercase tracking-wide text-rose-900">
                  Account Cumulative Balance
                </div>
                <div className="flex justify-between text-rose-800">
                  <span>Previous Unpaid Credit:</span>
                  <span className="font-bold font-mono">{formatINR(previousBalance)}</span>
                </div>
                <div className="flex justify-between text-slate-700">
                  <span>This Bill {paidAmount > 0 ? 'Balance' : 'Amount'}:</span>
                  <span className="font-bold font-mono">{formatINR(effectiveBalanceDue)}</span>
                </div>
                <div className="flex justify-between font-black text-rose-950 border-t border-rose-200 pt-0.5 text-[11px]">
                  <span>Total Due:</span>
                  <span className="font-mono">{formatINR(effectiveCumulative)}</span>
                </div>
              </div>
            )}
          </div>

          {/* Right: Financial Summary Box */}
          <div className="col-span-12 sm:col-span-5 space-y-1.5 text-[11px]">
            <div className="flex justify-between text-slate-600 px-1">
              <span>Gross Total</span>
              <span className="font-mono font-semibold text-slate-800">{formatINR(grossTotal)}</span>
            </div>
            {totalDiscount > 0 && (
              <div className="flex justify-between text-[#c95f0d] font-bold px-1">
                <span>Total Discount</span>
                <span className="font-mono">-{formatINR(totalDiscount)}</span>
              </div>
            )}
            {Math.abs(roundOff) > 0.001 && (
              <div className="flex justify-between text-slate-500 px-1">
                <span>Round Off</span>
                <span className="font-mono">
                  {roundOff > 0 ? `+${formatINR(roundOff)}` : `-${formatINR(Math.abs(roundOff))}`}
                </span>
              </div>
            )}
            {paidAmount > 0 && (
              <>
                <div className="flex justify-between text-slate-700 font-bold border-t border-slate-200 pt-1 px-1">
                  <span>Bill Net Total</span>
                  <span className="font-mono">{formatINR(amountPayable)}</span>
                </div>
                <div className="flex justify-between text-[#007A33] font-bold px-1">
                  <span>Amount Paid</span>
                  <span className="font-mono">-{formatINR(paidAmount)}</span>
                </div>
              </>
            )}

            <div className="mt-1.5 rounded-xl bg-[#007A33] text-white px-3 py-2.5 flex items-center justify-between shadow-sm">
              <span className="text-[10px] font-black uppercase tracking-wider leading-tight">
                {paidAmount > 0 ? 'Balance Due' : 'Grand Total'}
              </span>
              <span className="text-lg sm:text-xl font-black font-mono tracking-tight">
                {formatINR(displayTotal)}
              </span>
            </div>
          </div>
        </div>

        {/* Footer: QR Code + Authorized Signatory */}
        <div className="px-4 sm:px-5 py-3 bg-slate-50 border-t border-slate-200 flex items-end justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            {paymentQrUrl && (
              <div className="p-1 bg-white rounded-lg border border-slate-300 shadow-xs flex-shrink-0">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={paymentQrUrl}
                  alt="UPI Payment QR"
                  className="w-16 h-16 object-contain"
                />
              </div>
            )}
            <div className="text-[10px] text-slate-600 space-y-0.5 min-w-0">
              {(upiId || paymentQrUrl) && (
                <div className="flex items-center gap-1 font-black text-[#007A33] uppercase text-[9px] tracking-wider">
                  <QrCode className="w-3 h-3" />
                  <span>Scan &amp; Pay via UPI</span>
                </div>
              )}
              {upiId && (
                <div className="font-mono font-bold text-slate-900 text-[11px] break-all">
                  {upiId}
                </div>
              )}
              <p className="text-[10px] text-slate-500 pt-0.5">
                Thank you for choosing <span className="font-bold text-slate-700">{pharmacyName}</span>!
              </p>
            </div>
          </div>

          <div className="text-center flex-shrink-0">
            <div className="text-[9px] text-slate-400 font-semibold mb-0.5">
              For {pharmacyName}
            </div>
            <div className="h-12 flex items-end justify-center mb-0.5">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/authorized-sign.png"
                alt="Authorized Signature"
                className="h-11 w-auto object-contain select-none"
              />
            </div>
            <div className="w-32 sm:w-36 border-b border-slate-500 mb-1 mx-auto" />
            <span className="text-[9px] font-black text-slate-700 uppercase tracking-wider">
              Authorized Signatory
            </span>
          </div>
        </div>

        {/* Bottom Brand Accent Bar */}
        <div className="h-1 w-full bg-gradient-to-r from-[#E67E22] via-[#009944] to-[#007A33]" />
      </div>

      {/* Share & Download Toolbar */}
      {showShareActions && (
        <div className="no-print bg-slate-50 border border-slate-200 p-3 rounded-2xl flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={handleSendAutomatedWhatsApp}
              disabled={isSendingDirect}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-[#007A33] hover:bg-[#006128] text-white rounded-xl text-xs font-bold shadow-sm transition-all disabled:opacity-50"
              title="Automatically send bill image + summary via your free WhatsApp bot"
            >
              {isSendingDirect ? (
                <div className="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
              ) : (
                <MessageCircle className="w-3.5 h-3.5" />
              )}
              <span>{isSendingDirect ? 'Sending Image...' : 'Auto Send (Image + Text)'}</span>
            </button>

            <button
              type="button"
              onClick={handleWhatsAppWebDirect}
              disabled={isExporting}
              className="inline-flex items-center gap-1.5 px-3 py-2 bg-white hover:bg-slate-100 text-slate-700 border border-slate-200 rounded-xl text-xs font-bold shadow-xs transition-all disabled:opacity-50"
              title="Copies invoice image automatically and opens WhatsApp so you can paste"
            >
              {isExporting ? (
                <div className="w-3.5 h-3.5 border-2 border-emerald-600/30 border-t-emerald-600 rounded-full animate-spin" />
              ) : (
                <ExternalLink className="w-3.5 h-3.5 text-slate-500" />
              )}
              <span>{isExporting ? 'Copying...' : 'Copy + WhatsApp Web'}</span>
            </button>

            <button
              type="button"
              onClick={handleDownloadJpeg}
              disabled={isExporting}
              className="inline-flex items-center gap-1.5 px-3 py-2 bg-white hover:bg-slate-100 text-slate-700 border border-slate-200 rounded-xl text-xs font-bold shadow-xs transition-all disabled:opacity-50"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{isExporting ? 'Generating...' : 'Download JPEG'}</span>
            </button>

            <button
              type="button"
              onClick={handlePrint}
              className="inline-flex items-center gap-1.5 px-3 py-2 bg-emerald-50 hover:bg-emerald-100 text-[#007A33] border border-[#007A33]/30 rounded-xl text-xs font-bold shadow-xs transition-all"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Print A5</span>
            </button>
          </div>

          {copiedSuccess && (
            <span className="text-xs font-semibold text-[#007A33] bg-emerald-100 px-2.5 py-1 rounded-lg flex items-center gap-1">
              <Check className="w-3.5 h-3.5" /> Copied! Press Ctrl+V in WhatsApp
            </span>
          )}
        </div>
      )}
    </div>
  );
}
