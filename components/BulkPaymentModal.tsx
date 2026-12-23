'use client';

import React, { useState, useEffect, useMemo } from 'react';
import {
  X,
  CheckCircle2,
  AlertCircle,
  MessageCircle,
  Receipt,
  CheckSquare,
  Square,
  Sparkles,
  Wallet,
} from 'lucide-react';
import confetti from 'canvas-confetti';
import { formatINR, roundToTwoDecimals } from '@/lib/calculations';
import { formatShortDate } from '@/lib/utils';
import { PaymentMode, ReceiptDetails } from '@/lib/types';
import {
  buildWhatsAppPaymentReceiptText,
  getWhatsAppDirectUrl,
} from '@/lib/whatsapp-share';

export interface BulkBillItem {
  id: string;
  bill_number?: string | null;
  purchase_date: string;
  amount_payable: number;
  paid_amount?: number;
  balance_due?: number;
  payment_status: 'PENDING' | 'PARTIAL' | 'PAID';
}

interface BulkPaymentModalProps {
  isOpen: boolean;
  onClose: () => void;
  customerId: string;
  customerName: string;
  whatsappNumber?: string;
  bills: BulkBillItem[];
  initialSelectedIds?: string[];
  pharmacyName?: string;
  upiId?: string | null;
  onSuccess: (receipt: ReceiptDetails | null) => void;
}

export function BulkPaymentModal({
  isOpen,
  onClose,
  customerId,
  customerName,
  whatsappNumber,
  bills,
  initialSelectedIds,
  pharmacyName = 'Revathi Medicals & Distributors',
  upiId,
  onSuccess,
}: BulkPaymentModalProps) {
  const pendingBills = useMemo(
    () =>
      bills
        .filter((b) => {
          const bal =
            b.balance_due !== undefined
              ? Number(b.balance_due)
              : b.payment_status === 'PAID'
              ? 0
              : roundToTwoDecimals(Math.max(0, Number(b.amount_payable) - Number(b.paid_amount || 0)));
          return bal > 0 && b.payment_status !== 'PAID';
        })
        .sort((a, b) => new Date(a.purchase_date).getTime() - new Date(b.purchase_date).getTime()),
    [bills]
  );

  const [selectedMap, setSelectedMap] = useState<Record<string, boolean>>({});
  const [amountMap, setAmountMap] = useState<Record<string, string>>({});
  const [lumpSumInput, setLumpSumInput] = useState<string>('');
  const [paymentMode, setPaymentMode] = useState<PaymentMode>('CASH');
  const [notes, setNotes] = useState<string>('');
  const [isProcessing, setIsProcessing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const getBillBalance = (b: BulkBillItem): number => {
    if (b.balance_due !== undefined) return roundToTwoDecimals(Math.max(0, Number(b.balance_due)));
    return roundToTwoDecimals(Math.max(0, Number(b.amount_payable) - Number(b.paid_amount || 0)));
  };

  useEffect(() => {
    if (!isOpen) return;
    const initSelected: Record<string, boolean> = {};
    const initAmounts: Record<string, string> = {};
    const preselectedSet =
      initialSelectedIds && initialSelectedIds.length > 0
        ? new Set(initialSelectedIds)
        : null;

    for (const b of pendingBills) {
      const bal = getBillBalance(b);
      initAmounts[b.id] = String(bal);
      initSelected[b.id] = preselectedSet ? preselectedSet.has(b.id) : true;
    }
    setSelectedMap(initSelected);
    setAmountMap(initAmounts);
    setLumpSumInput('');
    setPaymentMode('CASH');
    setNotes('');
    setErrorMsg(null);
  }, [isOpen, pendingBills, initialSelectedIds]);

  const totals = useMemo(() => {
    let selectedCount = 0;
    let totalDueAll = 0;
    let totalSelectedDue = 0;
    let totalPayingNow = 0;

    for (const b of pendingBills) {
      const bal = getBillBalance(b);
      totalDueAll += bal;
      if (selectedMap[b.id]) {
        selectedCount++;
        totalSelectedDue += bal;
        const entered = roundToTwoDecimals(Math.max(0, Number(amountMap[b.id]) || 0));
        totalPayingNow += Math.min(entered, bal);
      }
    }

    totalDueAll = roundToTwoDecimals(totalDueAll);
    totalSelectedDue = roundToTwoDecimals(totalSelectedDue);
    totalPayingNow = roundToTwoDecimals(totalPayingNow);
    const totalRemainingAfter = roundToTwoDecimals(Math.max(0, totalDueAll - totalPayingNow));

    return {
      selectedCount,
      totalDueAll,
      totalSelectedDue,
      totalPayingNow,
      totalRemainingAfter,
      allCleared: totalRemainingAfter <= 0 && totalPayingNow > 0,
    };
  }, [pendingBills, selectedMap, amountMap]);

  if (!isOpen) return null;

  const allSelected = pendingBills.length > 0 && pendingBills.every((b) => selectedMap[b.id]);

  const toggleAll = () => {
    const next: Record<string, boolean> = {};
    const nextVal = !allSelected;
    for (const b of pendingBills) {
      next[b.id] = nextVal;
    }
    setSelectedMap(next);
    setErrorMsg(null);
  };

  const toggleBill = (id: string) => {
    setSelectedMap((prev) => ({ ...prev, [id]: !prev[id] }));
    setErrorMsg(null);
  };

  const handleAmountChange = (id: string, val: string, maxBal: number) => {
    setAmountMap((prev) => ({ ...prev, [id]: val }));
    const num = Number(val);
    if (!isNaN(num) && num > 0 && !selectedMap[id]) {
      setSelectedMap((prev) => ({ ...prev, [id]: true }));
    }
    if (!isNaN(num) && num > maxBal) {
      setErrorMsg(`Entered amount exceeds bill balance (${formatINR(maxBal)}).`);
    } else {
      setErrorMsg(null);
    }
  };

  // Auto-allocate lump sum across oldest bills first (FIFO)
  const handleAutoAllocate = () => {
    let remaining = roundToTwoDecimals(Number(lumpSumInput) || 0);
    if (remaining <= 0) {
      setErrorMsg('Enter a lump sum amount greater than 0 to auto-allocate.');
      return;
    }

    const nextSelected: Record<string, boolean> = {};
    const nextAmounts: Record<string, string> = {};

    for (const b of pendingBills) {
      const bal = getBillBalance(b);
      if (remaining > 0) {
        const pay = roundToTwoDecimals(Math.min(remaining, bal));
        nextSelected[b.id] = true;
        nextAmounts[b.id] = String(pay);
        remaining = roundToTwoDecimals(Math.max(0, remaining - pay));
      } else {
        nextSelected[b.id] = false;
        nextAmounts[b.id] = String(bal);
      }
    }

    setSelectedMap(nextSelected);
    setAmountMap(nextAmounts);
    setErrorMsg(null);
  };

  const buildPayload = () => {
    const selectedBills: Array<{ purchase_id: string; amount: number }> = [];
    for (const b of pendingBills) {
      if (!selectedMap[b.id]) continue;
      const bal = getBillBalance(b);
      const amt = roundToTwoDecimals(Number(amountMap[b.id]) || 0);
      if (amt <= 0) {
        setErrorMsg(`Please enter a valid amount for ${b.bill_number || 'selected bill'}.`);
        return null;
      }
      if (amt > bal) {
        setErrorMsg(`Amount for ${b.bill_number || 'bill'} cannot exceed balance ${formatINR(bal)}.`);
        return null;
      }
      selectedBills.push({ purchase_id: b.id, amount: amt });
    }

    if (selectedBills.length === 0) {
      setErrorMsg('Please tick at least one bill to record payment.');
      return null;
    }

    return {
      customer_id: customerId,
      bills: selectedBills,
      payment_mode: paymentMode,
      notes: notes.trim() || undefined,
    };
  };

  const submitPayment = async (action: 'only' | 'receipt' | 'whatsapp') => {
    setErrorMsg(null);
    const payload = buildPayload();
    if (!payload) return;

    setIsProcessing(true);
    try {
      const res = await fetch('/api/payments/bulk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...payload,
          send_whatsapp: action === 'whatsapp',
        }),
      });
      const data = await res.json();

      if (!res.ok) {
        throw new Error(data?.error || 'Failed to record multi-bill payment');
      }

      if (totals.allCleared) {
        try {
          confetti({ particleCount: 90, spread: 75, origin: { y: 0.6 } });
        } catch {}
      }

      if (action === 'whatsapp' && whatsappNumber && data.receipt && !data.whatsapp?.success) {
        const msgText = buildWhatsAppPaymentReceiptText({
          receiptNumber: data.receipt.receipt_number,
          receiptDate: data.receipt.receipt_date,
          billNumber: data.receipt.bill_number,
          customerName: data.receipt.customer_name,
          recipientPhone: whatsappNumber,
          amountReceived: data.receipt.amount_received,
          totalBillAmount: data.receipt.total_bill_amount,
          previousPaid: data.receipt.previous_paid,
          remainingBalance: data.receipt.remaining_balance,
          paymentMode: data.receipt.payment_mode,
          pharmacyName,
          upiId,
          notes: data.receipt.notes,
          isMultiBill: data.receipt.is_multi_bill,
          billAllocations: data.receipt.bill_allocations,
          totalOutstandingBalance: data.receipt.total_outstanding_balance,
        });
        window.open(getWhatsAppDirectUrl(whatsappNumber, msgText), '_blank', 'noopener,noreferrer');
      }

      onSuccess(action === 'receipt' || action === 'whatsapp' ? data.receipt : null);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Payment processing failed');
    } finally {
      setIsProcessing(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/65 backdrop-blur-sm animate-in fade-in duration-150">
      <div
        className="bg-white rounded-3xl max-w-2xl w-full shadow-2xl border border-slate-200 flex flex-col max-h-[92vh] overflow-hidden"
        role="dialog"
        aria-modal="true"
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between bg-gradient-to-r from-[#007A33]/5 via-white to-[#E67E22]/5">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#007A33] text-white flex items-center justify-center shadow-sm">
              <Wallet className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base sm:text-lg font-black text-slate-900">
                Bill-Wise Multi-Payment Entry
              </h3>
              <p className="text-xs text-slate-500">
                Customer: <span className="font-bold text-slate-800">{customerName}</span> • Total Pending:{' '}
                <span className="font-bold text-rose-700">{formatINR(totals.totalDueAll)}</span>
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            disabled={isProcessing}
            className="p-1.5 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 disabled:opacity-50"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
          {/* Quick Lump-Sum Auto-Allocate Bar */}
          <div className="p-3 bg-emerald-50/70 border border-emerald-200 rounded-2xl flex flex-col sm:flex-row sm:items-center gap-2.5">
            <div className="flex items-center gap-1.5 text-xs font-bold text-emerald-900 whitespace-nowrap">
              <Sparkles className="w-4 h-4 text-[#E67E22]" />
              <span>Quick Lump-Sum Split:</span>
            </div>
            <div className="flex items-center gap-2 flex-1">
              <div className="relative flex-1">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs font-bold text-slate-400">₹</span>
                <input
                  type="number"
                  min="1"
                  max={totals.totalDueAll}
                  step="0.01"
                  value={lumpSumInput}
                  onChange={(e) => setLumpSumInput(e.target.value)}
                  placeholder="Enter total received (oldest first)"
                  className="w-full pl-7 pr-3 py-1.5 text-xs font-bold bg-white rounded-xl border border-emerald-300 focus:outline-none focus:ring-2 focus:ring-[#007A33]"
                />
              </div>
              <button
                type="button"
                onClick={handleAutoAllocate}
                className="px-3 py-1.5 bg-[#007A33] hover:bg-[#006128] text-white rounded-xl text-xs font-bold whitespace-nowrap transition-colors"
              >
                Auto Fill
              </button>
            </div>
          </div>

          {/* Select All Header */}
          <div className="flex items-center justify-between px-1">
            <button
              type="button"
              onClick={toggleAll}
              className="inline-flex items-center gap-2 text-xs font-bold text-slate-700 hover:text-[#007A33] transition-colors"
            >
              {allSelected ? (
                <CheckSquare className="w-4 h-4 text-[#007A33]" />
              ) : (
                <Square className="w-4 h-4 text-slate-400" />
              )}
              <span>{allSelected ? 'Clear All Selection' : `Select All Pending (${pendingBills.length})`}</span>
            </button>

            <span className="text-[11px] font-semibold text-slate-500">
              {totals.selectedCount} of {pendingBills.length} selected
            </span>
          </div>

          {/* Bills List with Checkboxes */}
          <div className="border border-slate-200 rounded-2xl divide-y divide-slate-100 overflow-hidden bg-white">
            {pendingBills.map((bill) => {
              const bal = getBillBalance(bill);
              const isChecked = Boolean(selectedMap[bill.id]);
              const paidAmt = Number(bill.paid_amount || 0);
              const enteredVal = amountMap[bill.id] ?? String(bal);
              const enteredNum = roundToTwoDecimals(Math.max(0, Number(enteredVal) || 0));
              const isPartialEntry = isChecked && enteredNum > 0 && enteredNum < bal;

              return (
                <div
                  key={bill.id}
                  className={`p-3 sm:p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-colors ${
                    isChecked ? 'bg-emerald-50/45' : 'bg-white hover:bg-slate-50'
                  }`}
                >
                  <div
                    className="flex items-start gap-3 flex-1 cursor-pointer select-none"
                    onClick={() => toggleBill(bill.id)}
                  >
                    <input
                      type="checkbox"
                      checked={isChecked}
                      onChange={() => {}}
                      className="mt-0.5 w-4 h-4 accent-[#007A33] rounded cursor-pointer flex-shrink-0"
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-mono font-black text-xs text-slate-900 bg-slate-100 px-2 py-0.5 rounded border border-slate-200">
                          {bill.bill_number || `BILL-${bill.id.slice(0, 4).toUpperCase()}`}
                        </span>
                        <span className="text-[11px] text-slate-500 font-medium">
                          {formatShortDate(bill.purchase_date)}
                        </span>
                        {bill.payment_status === 'PARTIAL' && (
                          <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-orange-100 text-orange-800 border border-orange-200">
                            Partial
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-500 mt-1 flex items-center gap-3 flex-wrap">
                        <span>Total: {formatINR(bill.amount_payable)}</span>
                        {paidAmt > 0 && <span className="text-emerald-700 font-semibold">Paid: {formatINR(paidAmt)}</span>}
                        <span className="text-rose-700 font-bold">Due: {formatINR(bal)}</span>
                      </div>
                    </div>
                  </div>

                  {/* Per-Bill Amount Input */}
                  <div className="flex items-center gap-2 sm:w-44 justify-end">
                    <div className="relative flex-1">
                      <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-xs font-bold text-slate-400">
                        ₹
                      </span>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        max={bal}
                        disabled={!isChecked}
                        value={isChecked ? enteredVal : ''}
                        placeholder={isChecked ? '' : String(bal)}
                        onChange={(e) => handleAmountChange(bill.id, e.target.value, bal)}
                        className={`w-full pl-6 pr-2 py-1.5 text-xs font-black text-right rounded-lg border focus:outline-none focus:ring-2 focus:ring-[#007A33] ${
                          isChecked
                            ? isPartialEntry
                              ? 'border-orange-400 bg-orange-50/40 text-slate-900'
                              : 'border-emerald-400 bg-white text-slate-900'
                            : 'border-slate-200 bg-slate-50 text-slate-400'
                        }`}
                      />
                    </div>
                    {isChecked && enteredNum !== bal && (
                      <button
                        type="button"
                        onClick={() => setAmountMap((prev) => ({ ...prev, [bill.id]: String(bal) }))}
                        className="text-[10px] font-bold text-[#007A33] hover:underline whitespace-nowrap"
                        title="Fill full balance"
                      >
                        Full
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Payment Mode & Notes */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-bold text-slate-600 uppercase mb-1">
                Payment Mode
              </label>
              <select
                value={paymentMode}
                onChange={(e) => setPaymentMode(e.target.value as PaymentMode)}
                className="w-full px-3 py-2 text-xs font-semibold text-slate-800 rounded-xl border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-[#007A33]"
              >
                <option value="CASH">Cash</option>
                <option value="UPI">UPI (GPay / PhonePe / Paytm)</option>
                <option value="CARD">Card / POS Machine</option>
                <option value="NETBANKING">Bank Transfer</option>
                <option value="OTHER">Other</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-600 uppercase mb-1">
                Remarks / Reference (Optional)
              </label>
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="e.g. GPay ref / Paid at counter"
                className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-[#007A33]"
              />
            </div>
          </div>

          {/* Live Summary Banner */}
          <div className="p-4 rounded-2xl bg-gradient-to-r from-[#007A33]/10 via-emerald-50 to-[#E67E22]/10 border border-emerald-200 grid grid-cols-3 gap-2 text-center">
            <div>
              <span className="text-[10px] font-bold uppercase text-slate-500 block">Selected Bills</span>
              <span className="text-lg font-black text-slate-900">{totals.selectedCount}</span>
            </div>
            <div className="border-x border-emerald-200/80 px-2">
              <span className="text-[10px] font-bold uppercase text-[#007A33] block">Receiving Now</span>
              <span className="text-lg sm:text-xl font-black text-[#007A33]">{formatINR(totals.totalPayingNow)}</span>
            </div>
            <div>
              <span className="text-[10px] font-bold uppercase text-slate-500 block">Balance Left</span>
              <span className={`text-lg font-black ${totals.totalRemainingAfter > 0 ? 'text-rose-700' : 'text-emerald-700'}`}>
                {totals.totalRemainingAfter > 0 ? formatINR(totals.totalRemainingAfter) : '₹0'}
              </span>
            </div>
          </div>

          {errorMsg && (
            <div className="p-3 bg-rose-50 text-rose-700 rounded-xl text-xs flex items-start gap-2 border border-rose-200">
              <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex flex-col sm:flex-row items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            disabled={isProcessing}
            className="w-full sm:w-auto px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-200/70 rounded-xl"
          >
            Cancel
          </button>

          <button
            type="button"
            onClick={() => submitPayment('only')}
            disabled={isProcessing || totals.selectedCount === 0}
            className="w-full sm:w-auto px-4 py-2 text-xs font-bold text-slate-800 bg-white border border-slate-300 hover:bg-slate-100 rounded-xl disabled:opacity-50"
          >
            {isProcessing ? 'Saving...' : 'Save Payment Only'}
          </button>

          <button
            type="button"
            onClick={() => submitPayment('receipt')}
            disabled={isProcessing || totals.selectedCount === 0}
            className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-bold text-[#007A33] bg-emerald-100 hover:bg-emerald-200 border border-emerald-300 rounded-xl disabled:opacity-50"
          >
            <Receipt className="w-3.5 h-3.5" />
            <span>Save + Receipt</span>
          </button>

          <button
            type="button"
            onClick={() => submitPayment('whatsapp')}
            disabled={isProcessing || totals.selectedCount === 0}
            className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-[#007A33] hover:bg-[#006128] rounded-xl shadow-md disabled:opacity-50"
          >
            {isProcessing ? (
              <>
                <div className="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                <span>Processing...</span>
              </>
            ) : (
              <>
                <MessageCircle className="w-3.5 h-3.5" />
                <span>Save + WhatsApp</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
