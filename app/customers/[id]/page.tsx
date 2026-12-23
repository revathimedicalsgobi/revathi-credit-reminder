'use client';

import React, { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import {
  ArrowLeft,
  Printer,
  MessageCircle,
  PlusCircle,
  CheckCircle2,
  Calendar,
  AlertCircle,
  RefreshCw,
  Phone,
  FileText,
  Eye,
  Edit2,
  X,
  Clock,
  Sparkles,
  Receipt,
  User,
  Trash2,
} from 'lucide-react';
import { formatINR } from '@/lib/calculations';
import { PaymentMode, ReceiptDetails } from '@/lib/types';
import { getPendingAgeText, getPendingDaysCount, formatDisplayDate, formatShortDate, maskWhatsAppNumber } from '@/lib/utils';
import { PaymentStatusBadge } from '@/components/StatusBadge';
import { PaymentReceivedModal } from '@/components/PaymentReceivedModal';
import { ReceiptModal } from '@/components/ReceiptModal';
import { DeleteBillModal } from '@/components/DeleteBillModal';
import { BulkPaymentModal } from '@/components/BulkPaymentModal';
import { getCachedSettings } from '@/lib/settings-cache';
import { fetchFullReceipt } from '@/lib/receipt-loader';
import {
  buildWhatsAppReminderText,
  buildWhatsAppCustomerStatementText,
  buildWhatsAppThankYouText,
  getWhatsAppDirectUrl,
} from '@/lib/whatsapp-share';

interface CustomerStatementData {
  customer: {
    id: string;
    name: string;
    whatsapp_number: string;
    created_at: string;
    updated_at: string;
  };
  purchases: Array<{
    id: string;
    bill_number?: string | null;
    purchase_date: string;
    gross_total: number;
    total_discount: number;
    amount_payable: number;
    paid_amount?: number;
    balance_due?: number;
    payment_status: 'PENDING' | 'PARTIAL' | 'PAID';
    payment_received_at: string | null;
    items: Array<{
      id: string;
      item_name: string;
      quantity: number;
      mrp: number;
      discount: number;
      gross_amount: number;
      net_amount: number;
    }>;
    payments?: Array<{
      id: string;
      purchase_id: string;
      amount: number;
      payment_mode?: string;
      receipt_number?: string | null;
      notes?: string | null;
      paid_at: string;
    }>;
  }>;
  summary: {
    total_purchases_count: number;
    total_gross: number;
    total_discount: number;
    total_billed: number;
    total_paid: number;
    outstanding_balance: number;
    pending_bills_count: number;
    settled_bills_count: number;
    first_purchase_date: string | null;
    latest_purchase_date: string | null;
  };
}

export default function CustomerStatementDetailPage() {
  const params = useParams();
  const router = useRouter();
  const customerId = params.id as string;

  const [statement, setStatement] = useState<CustomerStatementData | null>(null);
  const [pharmacyName, setPharmacyName] = useState('Revathi Medicals & Distributors');
  const [upiId, setUpiId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Status Filter on Ledger
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'PENDING' | 'PAID'>('ALL');

  // Edit Customer Modal
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [editName, setEditName] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [isSavingCustomer, setIsSavingCustomer] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);

  // Payment Received Modal
  const [activePaymentModal, setActivePaymentModal] = useState<{
    purchaseId: string;
    billNumber?: string;
    amount: number;
    paidAmount?: number;
    balanceDue?: number;
  } | null>(null);
  const [isProcessingPayment, setIsProcessingPayment] = useState(false);
  const [paymentModalError, setPaymentModalError] = useState<string | null>(null);
  const [activeReceipt, setActiveReceipt] = useState<ReceiptDetails | null>(null);

  // Multi-bill selection & Bulk Payment Modal
  const [selectedBillIds, setSelectedBillIds] = useState<string[]>([]);
  const [showBulkPaymentModal, setShowBulkPaymentModal] = useState(false);

  // Delete modal state
  const [deleteTarget, setDeleteTarget] = useState<CustomerStatementData['purchases'][0] | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setIsDeleting(true);
    setDeleteError(null);
    try {
      const res = await fetch(`/api/purchases/${deleteTarget.id}`, {
        method: 'DELETE',
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error || 'Failed to delete bill');
      }
      setDeleteTarget(null);
      await fetchCustomerStatement();
      showToast('success', 'Bill deleted successfully');
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to delete bill';
      setDeleteError(msg);
    } finally {
      setIsDeleting(false);
    }
  };

  const fetchCustomerStatement = useCallback(async () => {
    try {
      setLoading(true);
      const res = await fetch(`/api/customers/${customerId}?t=${Date.now()}`, { cache: 'no-store' });
      const data = await res.json();

      if (!res.ok || !data.customer) {
        throw new Error(data?.error || 'Customer statement not found');
      }

      setStatement(data);
      setEditName(data.customer.name);
      setEditPhone(data.customer.whatsapp_number);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to load customer statement';
      setError(msg);
    } finally {
      setLoading(false);
    }
  }, [customerId]);

  useEffect(() => {
    fetchCustomerStatement();
  }, [fetchCustomerStatement]);

  useEffect(() => {
    getCachedSettings().then((settings) => {
      if (settings) {
        if (settings.pharmacy_name) setPharmacyName(settings.pharmacy_name);
        if (settings.upi_id) setUpiId(settings.upi_id);
      }
    });
  }, []);

  const handleUpdateCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editName.trim() || !editPhone.trim()) return;

    setIsSavingCustomer(true);
    setEditError(null);

    try {
      const res = await fetch(`/api/customers/${customerId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: editName.trim(),
          whatsapp_number: editPhone.trim(),
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error || 'Failed to update customer');
      }

      setIsEditModalOpen(false);
      fetchCustomerStatement();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Error updating customer';
      setEditError(msg);
    } finally {
      setIsSavingCustomer(false);
    }
  };

  const [isSendingStatement, setIsSendingStatement] = useState(false);
  const [sendingSingleMap, setSendingSingleMap] = useState<Record<string, boolean>>({});
  const [toastMessage, setToastMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const showToast = (type: 'success' | 'error', text: string) => {
    setToastMessage({ type, text });
    setTimeout(() => setToastMessage(null), 5000);
  };

  const handleSendWhatsAppStatement = async () => {
    if (!statement) return;
    const pendingBills = statement.purchases
      .filter((p) => p.payment_status !== 'PAID')
      .map((p) => ({
        date: p.purchase_date,
        amount: Number(p.balance_due !== undefined ? p.balance_due : p.amount_payable),
      }));

    const text = buildWhatsAppCustomerStatementText({
      customerName: statement.customer.name,
      recipientPhone: statement.customer.whatsapp_number,
      totalPurchasesCount: statement.summary.total_purchases_count,
      totalBilled: statement.summary.total_billed,
      totalPaid: statement.summary.total_paid,
      outstandingBalance: statement.summary.outstanding_balance,
      pendingBills,
      pharmacyName,
      upiId,
    });

    setIsSendingStatement(true);

    try {
      const res = await fetch('/api/whatsapp/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          to: statement.customer.whatsapp_number,
          message: text,
        }),
      });

      const data = await res.json();
      if (res.ok && data.success) {
        showToast('success', `✅ Full account statement sent automatically to ${statement.customer.name}!`);
      } else {
        showToast('error', `❌ Failed: ${data?.error || 'Gateway error'}`);
      }
    } catch (err: any) {
      showToast('error', `❌ Network error: ${err?.message || 'Please check connection'}`);
    } finally {
      setIsSendingStatement(false);
    }
  };

  const handleSendSingleReminder = async (purchase: CustomerStatementData['purchases'][0]) => {
    if (!statement) return;
    const pendingDays = getPendingDaysCount(purchase.purchase_date);
    const balanceDue = purchase.balance_due !== undefined ? purchase.balance_due : Number(purchase.amount_payable);

    const reminderText = buildWhatsAppReminderText({
      customerName: statement.customer.name,
      recipientPhone: statement.customer.whatsapp_number,
      purchaseDate: purchase.purchase_date,
      pendingDays,
      amountPending: balanceDue,
      totalBillAmount: Number(purchase.amount_payable),
      paidAmount: Number(purchase.paid_amount || 0),
      pharmacyName,
      upiId,
    });

    setSendingSingleMap((prev) => ({ ...prev, [purchase.id]: true }));

    try {
      const res = await fetch('/api/whatsapp/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          to: statement.customer.whatsapp_number,
          message: reminderText,
        }),
      });

      const data = await res.json();
      if (res.ok && data.success) {
        showToast('success', `✅ WhatsApp reminder sent automatically to ${statement.customer.name}!`);
      } else {
        showToast('error', `❌ Failed: ${data?.error || 'Gateway error'}`);
      }
    } catch (err: any) {
      showToast('error', `❌ Network error: ${err?.message || 'Please check connection'}`);
    } finally {
      setSendingSingleMap((prev) => ({ ...prev, [purchase.id]: false }));
    }
  };

  const handleSendThankYou = async (purchase: CustomerStatementData['purchases'][0]) => {
    if (!statement) return;
    const text = buildWhatsAppThankYouText({
      customerName: statement.customer.name,
      recipientPhone: statement.customer.whatsapp_number,
      amountReceived: Number(purchase.paid_amount || purchase.amount_payable),
      totalBillAmount: Number(purchase.amount_payable),
      remainingBalance: purchase.balance_due,
      isPartial: purchase.payment_status === 'PARTIAL',
      totalOutstandingBalance: statement.summary.outstanding_balance,
      otherPendingBillsCount: Math.max(0, statement.summary.pending_bills_count - 1),
      pharmacyName,
      upiId,
    });

    setSendingSingleMap((prev) => ({ ...prev, [purchase.id]: true }));

    try {
      const res = await fetch('/api/whatsapp/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          to: statement.customer.whatsapp_number,
          message: text,
        }),
      });

      const data = await res.json();
      if (res.ok && data.success) {
        showToast('success', `✅ Thank-you receipt sent automatically to ${statement.customer.name}!`);
      } else {
        showToast('error', `❌ Failed: ${data?.error || 'Gateway error'}`);
      }
    } catch (err: any) {
      showToast('error', `❌ Network error: ${err?.message || 'Please check connection'}`);
    } finally {
      setSendingSingleMap((prev) => ({ ...prev, [purchase.id]: false }));
    }
  };

  const handleConfirmPaymentReceived = async (paymentData: { amount: number; payment_mode: PaymentMode; notes?: string }) => {
    if (!activePaymentModal) return;
    setIsProcessingPayment(true);
    setPaymentModalError(null);

    try {
      const res = await fetch(`/api/purchases/${activePaymentModal.purchaseId}/payment-received`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(paymentData),
      });
      const data = await res.json();

      if (!res.ok) {
        throw new Error(data?.error || 'Failed to record payment');
      }

      setActivePaymentModal(null);
      await fetchCustomerStatement();
      return data;
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Error updating payment status';
      setPaymentModalError(msg);
      throw err;
    } finally {
      setIsProcessingPayment(false);
    }
  };


  if (loading) {
    return (
      <div className="py-24 text-center text-slate-400 text-sm flex flex-col items-center justify-center gap-2">
        <div className="w-8 h-8 border-3 border-emerald-500/20 border-t-emerald-600 rounded-full animate-spin" />
        <span>Loading customer account statement...</span>
      </div>
    );
  }

  if (error || !statement) {
    return (
      <div className="max-w-xl mx-auto py-12 text-center space-y-4">
        <div className="w-12 h-12 rounded-full bg-rose-50 text-rose-600 flex items-center justify-center mx-auto">
          <AlertCircle className="w-6 h-6" />
        </div>
        <h2 className="text-lg font-bold text-slate-900">Customer Not Found</h2>
        <p className="text-xs text-slate-500">{error || 'The requested customer statement could not be retrieved.'}</p>
        <Link
          href="/customers"
          className="inline-flex items-center gap-2 px-4 py-2 bg-slate-900 text-white text-xs font-semibold rounded-xl"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>Back to Customers</span>
        </Link>
      </div>
    );
  }

  const filteredPurchases = statement.purchases.filter((p) => {
    if (statusFilter === 'ALL') return true;
    if (statusFilter === 'PENDING') return p.payment_status === 'PENDING' || p.payment_status === 'PARTIAL';
    return p.payment_status === 'PAID';
  });

  const hasOutstanding = statement.summary.outstanding_balance > 0;

  const pendingBillIds = statement.purchases
    .filter((p) => (p.payment_status === 'PENDING' || p.payment_status === 'PARTIAL') && Number(p.balance_due ?? p.amount_payable) > 0)
    .map((p) => p.id);

  const visiblePendingIds = filteredPurchases
    .filter((p) => (p.payment_status === 'PENDING' || p.payment_status === 'PARTIAL') && Number(p.balance_due ?? p.amount_payable) > 0)
    .map((p) => p.id);

  const allVisiblePendingSelected =
    visiblePendingIds.length > 0 && visiblePendingIds.every((id) => selectedBillIds.includes(id));

  const toggleBillSelection = (id: string) => {
    setSelectedBillIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const toggleSelectAllPending = () => {
    if (allVisiblePendingSelected) {
      setSelectedBillIds((prev) => prev.filter((id) => !visiblePendingIds.includes(id)));
    } else {
      setSelectedBillIds((prev) => Array.from(new Set([...prev, ...visiblePendingIds])));
    }
  };

  const selectedPendingTotal = statement.purchases
    .filter((p) => selectedBillIds.includes(p.id))
    .reduce((sum, p) => sum + Number(p.balance_due !== undefined ? p.balance_due : p.amount_payable), 0);

  // Group all customer payments by receipt_number so multi-bill receipts show ONCE with every bill included
  const consolidatedReceipts = (() => {
    const groups = new Map<
      string,
      {
        receipt_number: string;
        paid_at: string;
        payment_mode: string;
        notes?: string | null;
        total_amount: number;
        bills: Array<{ purchase_id: string; bill_number: string; amount: number }>;
      }
    >();

    for (const p of statement.purchases) {
      const billNo = p.bill_number || `BILL-${p.id.slice(0, 4).toUpperCase()}`;
      for (const pay of p.payments || []) {
        const rcpNo = pay.receipt_number || `RCP-${p.id.slice(0, 4).toUpperCase()}`;
        const existing = groups.get(rcpNo);
        if (existing) {
          existing.total_amount = Math.round((existing.total_amount + Number(pay.amount || 0)) * 100) / 100;
          if (!existing.bills.some((b) => b.purchase_id === p.id)) {
            existing.bills.push({
              purchase_id: p.id,
              bill_number: billNo,
              amount: Number(pay.amount || 0),
            });
          }
          if (new Date(pay.paid_at).getTime() > new Date(existing.paid_at).getTime()) {
            existing.paid_at = pay.paid_at;
          }
        } else {
          groups.set(rcpNo, {
            receipt_number: rcpNo,
            paid_at: pay.paid_at,
            payment_mode: pay.payment_mode || 'CASH',
            notes: pay.notes || null,
            total_amount: Math.round(Number(pay.amount || 0) * 100) / 100,
            bills: [{ purchase_id: p.id, bill_number: billNo, amount: Number(pay.amount || 0) }],
          });
        }
      }
    }

    return Array.from(groups.values()).sort(
      (a, b) => new Date(b.paid_at).getTime() - new Date(a.paid_at).getTime()
    );
  })();

  const handleExportCSV = () => {
    if (!statement) return;
    const rows = [
      ['Date', 'Bill No', 'Items', 'Gross Total (INR)', 'Discount (INR)', 'Net Amount (INR)', 'Paid Amount (INR)', 'Pending Due (INR)', 'Payment Status'],
      ...statement.purchases.map((p) => [
        formatShortDate(p.purchase_date),
        p.bill_number || `BILL-${p.id.slice(0, 4).toUpperCase()}`,
        (p.items || []).map((i) => `${i.item_name} (x${i.quantity})`).join('; '),
        p.gross_total,
        p.total_discount,
        p.amount_payable,
        p.paid_amount || 0,
        p.balance_due || 0,
        p.payment_status,
      ]),
    ];
    const csvContent = 'data:text/csv;charset=utf-8,' + rows.map((e) => e.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n');
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute('download', `Statement_${statement.customer.name.replace(/[^a-zA-Z0-9]/g, '_')}_${Date.now()}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  return (
    <div className="space-y-8 animate-in fade-in duration-300 pb-20">
      {/* Toast Notification */}
      {toastMessage && (
        <div
          className={`fixed top-20 right-4 z-50 p-3.5 rounded-2xl shadow-xl border text-xs font-bold flex items-center gap-2 no-print animate-in slide-in-from-top-3 duration-200 ${
            toastMessage.type === 'success'
              ? 'bg-emerald-50 text-emerald-900 border-emerald-300'
              : 'bg-rose-50 text-rose-900 border-rose-300'
          }`}
        >
          {toastMessage.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-600 flex-shrink-0" />
          ) : (
            <AlertCircle className="w-4 h-4 text-rose-600 flex-shrink-0" />
          )}
          <span>{toastMessage.text}</span>
        </div>
      )}

      {/* Top Header & Breadcrumb */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 no-print">
        <div className="flex items-center gap-3">
          <Link
            href="/customers"
            className="p-2 rounded-xl border border-slate-200 hover:bg-white text-slate-600 transition-colors"
            title="Back to Customer Master"
          >
            <ArrowLeft className="w-4 h-4" />
          </Link>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight">
                {statement.customer.name}
              </h1>
              <button
                onClick={() => {
                  setEditError(null);
                  setIsEditModalOpen(true);
                }}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition-colors"
                title="Edit Customer Details"
              >
                <Edit2 className="w-3.5 h-3.5" />
              </button>
            </div>
            <p className="text-xs text-slate-500 mt-0.5 flex items-center gap-3">
              <span className="flex items-center gap-1 font-mono">
                <Phone className="w-3 h-3 text-slate-400" />
                {maskWhatsAppNumber(statement.customer.whatsapp_number)}
              </span>
              <span>•</span>
              <span>Customer since {formatShortDate(statement.customer.created_at)}</span>
            </p>
          </div>
        </div>

        {/* Action Buttons */}
        <div className="flex items-center flex-wrap gap-2.5">
          <button
            onClick={handleExportCSV}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-50 border border-slate-200 rounded-xl shadow-sm transition-all cursor-pointer"
            title="Download Statement as CSV Spreadsheet"
          >
            <FileText className="w-3.5 h-3.5 text-slate-600" />
            <span>Export CSV</span>
          </button>

          <button
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-50 border border-slate-200 rounded-xl shadow-sm transition-all"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>Print Statement</span>
          </button>

          <button
            onClick={handleSendWhatsAppStatement}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-300 rounded-xl shadow-sm transition-all"
            title="Open WhatsApp Web with complete account statement"
          >
            <MessageCircle className="w-3.5 h-3.5 text-emerald-600" />
            <span>WhatsApp Statement</span>
          </button>

          {hasOutstanding && (
            <button
              type="button"
              onClick={() => {
                if (selectedBillIds.length === 0) {
                  setSelectedBillIds(pendingBillIds);
                }
                setShowBulkPaymentModal(true);
              }}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-[#007A33] hover:bg-[#006128] active:bg-[#004e20] rounded-xl shadow-md shadow-emerald-700/25 transition-all"
              title="Select multiple pending bills and record payment together"
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>Multi-Bill Payment{selectedBillIds.length > 0 ? ` (${selectedBillIds.length})` : ''}</span>
            </button>
          )}

          <Link
            href={`/purchases/new?customerId=${statement.customer.id}&name=${encodeURIComponent(statement.customer.name)}&phone=${encodeURIComponent(statement.customer.whatsapp_number)}`}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 active:bg-emerald-800 rounded-xl shadow-md shadow-emerald-600/30 transition-all transform hover:-translate-y-0.5"
          >
            <PlusCircle className="w-4 h-4" />
            <span>+ New Bill</span>
          </Link>
        </div>
      </div>

      {/* Account Statement Banner & KPI Cards */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        {/* Outstanding Balance Banner */}
        <div
          className={`md:col-span-2 p-5 rounded-2xl border transition-all ${
            hasOutstanding
              ? 'bg-rose-50/70 border-rose-200'
              : 'bg-emerald-50/70 border-emerald-200'
          }`}
        >
          <div className="flex items-center justify-between">
            <span
              className={`text-xs font-bold uppercase tracking-wider ${
                hasOutstanding ? 'text-rose-700' : 'text-emerald-700'
              }`}
            >
              Current Outstanding Balance
            </span>
            <span
              className={`px-2.5 py-0.5 rounded-full text-xs font-extrabold ${
                hasOutstanding
                  ? 'bg-rose-100 text-rose-800'
                  : 'bg-emerald-100 text-emerald-800'
              }`}
            >
              {hasOutstanding ? `${statement.summary.pending_bills_count} Bills Pending` : '✓ Account Settled'}
            </span>
          </div>
          <div className="mt-2">
            <div
              className={`text-3xl sm:text-4xl font-black ${
                hasOutstanding ? 'text-rose-700' : 'text-emerald-700'
              }`}
            >
              {formatINR(statement.summary.outstanding_balance)}
            </div>
            <p className="text-xs text-slate-500 mt-1">
              {hasOutstanding
                ? `Total credit awaiting payment for ${statement.customer.name}`
                : `All transactions are fully paid. Thank you!`}
            </p>
          </div>
        </div>

        {/* Total Billed */}
        <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm flex flex-col justify-between">
          <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">
            Total Billed (Lifetime)
          </span>
          <div className="mt-2">
            <div className="text-2xl font-black text-slate-900">
              {formatINR(statement.summary.total_billed)}
            </div>
            <p className="text-[11px] text-slate-400 mt-0.5">
              Across {statement.summary.total_purchases_count} total invoices
            </p>
          </div>
        </div>

        {/* Total Paid */}
        <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm flex flex-col justify-between">
          <span className="text-xs font-bold text-emerald-700 uppercase tracking-wider">
            Total Paid (Received)
          </span>
          <div className="mt-2">
            <div className="text-2xl font-black text-emerald-600">
              {formatINR(statement.summary.total_paid)}
            </div>
            <p className="text-[11px] text-emerald-700/70 mt-0.5 font-medium">
              {statement.summary.settled_bills_count} settled bills
            </p>
          </div>
        </div>
      </div>

      {/* Statement Ledger Table */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
        {/* Ledger Header & Filter */}
        <div className="p-4 sm:p-6 border-b border-slate-200/80 flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-slate-50/50">
          <div>
            <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <Receipt className="w-4 h-4 text-emerald-600" />
              <span>Transaction Statement Ledger</span>
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Itemized history of all sales, discounts, and payments.
            </p>
          </div>

          <div className="flex items-center p-1 bg-slate-200/60 rounded-xl no-print">
            <button
              onClick={() => setStatusFilter('ALL')}
              className={`px-3 py-1 rounded-lg text-xs font-bold transition-all ${
                statusFilter === 'ALL'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              All ({statement.summary.total_purchases_count})
            </button>
            <button
              onClick={() => setStatusFilter('PENDING')}
              className={`px-3 py-1 rounded-lg text-xs font-bold transition-all ${
                statusFilter === 'PENDING'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Pending & Partial ({statement.summary.pending_bills_count})
            </button>
            <button
              onClick={() => setStatusFilter('PAID')}
              className={`px-3 py-1 rounded-lg text-xs font-bold transition-all ${
                statusFilter === 'PAID'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Paid ({statement.summary.settled_bills_count})
            </button>
          </div>
        </div>

        {/* Statement Content */}
        {filteredPurchases.length === 0 ? (
          <div className="py-12 text-center text-slate-400 text-xs">
            No bills found matching the selected filter.
          </div>
        ) : (
          <div>
            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 text-[11px] uppercase tracking-wider text-slate-500 font-bold border-b border-slate-200">
                  <tr>
                    <th className="py-3.5 pl-4 pr-2 w-10 no-print">
                      {visiblePendingIds.length > 0 && (
                        <input
                          type="checkbox"
                          checked={allVisiblePendingSelected}
                          onChange={toggleSelectAllPending}
                          title="Select all pending bills for multi-bill payment"
                          className="w-4 h-4 accent-[#007A33] rounded cursor-pointer"
                        />
                      )}
                    </th>
                    <th className="py-3.5 px-4">Bill Date</th>
                    <th className="py-3.5 px-4">Bill No</th>
                    <th className="py-3.5 px-4">Items Summary</th>
                    <th className="py-3.5 px-4">Gross Total</th>
                    <th className="py-3.5 px-4">Discount</th>
                    <th className="py-3.5 px-4">Net Amount</th>
                    <th className="py-3.5 px-4">Pending Due</th>
                    <th className="py-3.5 px-4">Status</th>
                    <th className="py-3.5 px-6 text-right no-print">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredPurchases.map((purchase) => {
                    const isPending = purchase.payment_status === 'PENDING' || purchase.payment_status === 'PARTIAL';
                    const pendingAge = getPendingAgeText(purchase.purchase_date);
                    const paidAmt = Number(purchase.paid_amount || 0);
                    const balDue = purchase.balance_due !== undefined ? purchase.balance_due : (isPending ? Number(purchase.amount_payable) : 0);

                    return (
                      <tr
                        key={purchase.id}
                        className={`transition-colors ${
                          selectedBillIds.includes(purchase.id)
                            ? 'bg-emerald-50/70'
                            : 'hover:bg-slate-50/80'
                        }`}
                      >
                        <td className="py-4 pl-4 pr-2 w-10 no-print">
                          {isPending && balDue > 0 ? (
                            <input
                              type="checkbox"
                              checked={selectedBillIds.includes(purchase.id)}
                              onChange={() => toggleBillSelection(purchase.id)}
                              className="w-4 h-4 accent-[#007A33] rounded cursor-pointer"
                              title="Tick to include in multi-bill payment"
                            />
                          ) : (
                            <span className="inline-block w-4 h-4 text-center text-emerald-500 text-xs">✓</span>
                          )}
                        </td>
                        <td className="py-4 px-4 text-xs text-slate-900 font-semibold whitespace-nowrap">
                          {formatDisplayDate(purchase.purchase_date)}
                        </td>
                        <td className="py-4 px-4 font-mono font-bold text-xs text-slate-800 whitespace-nowrap">
                          <span className="bg-slate-100 px-2 py-0.5 rounded border border-slate-200">
                            {purchase.bill_number || `BILL-${purchase.id.slice(0, 4).toUpperCase()}`}
                          </span>
                        </td>
                        <td className="py-4 px-4 text-xs text-slate-700 max-w-xs">
                          {purchase.items && purchase.items.length > 0 ? (
                            <div className="space-y-0.5">
                              {purchase.items.map((i) => (
                                <div key={i.id} className="truncate">
                                  <span className="font-semibold text-slate-900">{i.item_name}</span>{' '}
                                  <span className="text-slate-500">× {i.quantity}</span>
                                </div>
                              ))}
                            </div>
                          ) : (
                            <span className="text-slate-400 italic">Bill #{purchase.id.slice(0, 8)}</span>
                          )}
                        </td>
                        <td className="py-4 px-4 text-xs text-slate-600 font-mono whitespace-nowrap">
                          {formatINR(purchase.gross_total)}
                        </td>
                        <td className="py-4 px-4 text-xs font-mono text-emerald-700 whitespace-nowrap">
                          {Number(purchase.total_discount) > 0 ? formatINR(purchase.total_discount) : '—'}
                        </td>
                        <td className="py-4 px-4 font-bold text-slate-700 whitespace-nowrap text-xs">
                          {formatINR(purchase.amount_payable)}
                        </td>
                        <td className="py-4 px-4 whitespace-nowrap">
                          {isPending ? (
                            <div>
                              <span className="font-black text-slate-900 text-sm block">
                                {formatINR(balDue)}
                              </span>
                              {paidAmt > 0 && (
                                <span className="text-[10px] text-emerald-700 font-bold">
                                  Paid: {formatINR(paidAmt)}
                                </span>
                              )}
                            </div>
                          ) : (
                            <span className="text-emerald-700 font-bold text-xs">✓ Settled</span>
                          )}
                        </td>
                        <td className="py-4 px-4 whitespace-nowrap">
                          <PaymentStatusBadge status={purchase.payment_status} />
                        </td>
                        <td className="py-4 px-6 text-right no-print">
                          <div className="flex items-center justify-end gap-1.5">
                            <Link
                              href={`/purchases/${purchase.id}`}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg text-xs font-semibold"
                              title="View Full Bill & Summary Card"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              <span>View</span>
                            </Link>

                            <Link
                              href={`/purchases/${purchase.id}/edit`}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-white hover:bg-slate-100 text-slate-700 border border-slate-200 rounded-lg text-xs font-semibold"
                              title="Edit Bill Details"
                            >
                              <Edit2 className="w-3.5 h-3.5 text-slate-500" />
                              <span>Edit</span>
                            </Link>

                            <button
                              type="button"
                              onClick={() => setDeleteTarget(purchase)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 rounded-lg text-xs font-semibold cursor-pointer"
                              title="Delete Bill permanently"
                            >
                              <Trash2 className="w-3.5 h-3.5 text-rose-600" />
                              <span>Delete</span>
                            </button>

                            {isPending ? (
                              <>
                                <button
                                  onClick={() => handleSendSingleReminder(purchase)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-300 rounded-lg text-xs font-bold"
                                  title="Send Reminder on WhatsApp"
                                >
                                  <MessageCircle className="w-3.5 h-3.5 text-emerald-600" />
                                  <span>Reminder</span>
                                </button>

                                <button
                                  onClick={() =>
                                    setActivePaymentModal({
                                      purchaseId: purchase.id,
                                      billNumber: purchase.bill_number || `BILL-${purchase.id.slice(0, 4).toUpperCase()}`,
                                      amount: Number(purchase.amount_payable),
                                      paidAmount: Number(purchase.paid_amount || 0),
                                      balanceDue: purchase.balance_due,
                                    })
                                  }
                                  className="inline-flex items-center gap-1 px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold shadow-sm"
                                >
                                  <CheckCircle2 className="w-3.5 h-3.5" />
                                  <span>Pay</span>
                                </button>
                              </>
                            ) : (
                              <>
                                <button
                                  onClick={async () => {
                                    const lastPay =
                                      purchase.payments && purchase.payments.length > 0
                                        ? purchase.payments[purchase.payments.length - 1]
                                        : null;
                                    const fullReceipt = await fetchFullReceipt({
                                      receiptNumber: lastPay?.receipt_number,
                                      purchaseId: purchase.id,
                                      paidAt: lastPay?.paid_at,
                                      fallback: {
                                        receipt_number: lastPay?.receipt_number || `RCP-${purchase.id.slice(0, 4).toUpperCase()}`,
                                        receipt_date: lastPay?.paid_at || purchase.payment_received_at || purchase.purchase_date,
                                        purchase_id: purchase.id,
                                        bill_number: purchase.bill_number || `BILL-${purchase.id.slice(0, 4).toUpperCase()}`,
                                        customer_name: statement.customer.name,
                                        whatsapp_number: statement.customer.whatsapp_number,
                                        payment_mode: lastPay?.payment_mode || 'CASH',
                                        amount_received: Number(lastPay?.amount || purchase.paid_amount || purchase.amount_payable),
                                        total_bill_amount: Number(purchase.amount_payable),
                                        previous_paid: 0,
                                        new_total_paid: Number(purchase.paid_amount || purchase.amount_payable),
                                        remaining_balance: Number(purchase.balance_due || 0),
                                        pharmacy_name: pharmacyName,
                                        notes: lastPay?.notes || null,
                                      },
                                    });
                                    setActiveReceipt(fullReceipt);
                                  }}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-white hover:bg-slate-100 text-slate-800 border border-slate-200 rounded-lg text-xs font-semibold"
                                  title="View Official Payment Receipt Slip"
                                >
                                  <Receipt className="w-3.5 h-3.5 text-emerald-600" />
                                  <span>Receipt</span>
                                </button>

                                <button
                                  onClick={() => handleSendThankYou(purchase)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-300 rounded-lg text-xs font-bold"
                                  title="Send Thank-You on WhatsApp"
                                >
                                  <MessageCircle className="w-3.5 h-3.5 text-emerald-600" />
                                  <span>Thank-You</span>
                                </button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Cards */}
            <div className="md:hidden divide-y divide-slate-100">
              {filteredPurchases.map((purchase) => {
                const isPending = purchase.payment_status === 'PENDING' || purchase.payment_status === 'PARTIAL';
                const pendingAge = getPendingAgeText(purchase.purchase_date);
                const paidAmt = Number(purchase.paid_amount || 0);
                const balDue = purchase.balance_due !== undefined ? purchase.balance_due : (isPending ? Number(purchase.amount_payable) : 0);

                return (
                  <div
                    key={purchase.id}
                    className={`p-4 space-y-3 transition-colors ${
                      selectedBillIds.includes(purchase.id) ? 'bg-emerald-50/60' : 'bg-white'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-start gap-2.5">
                        {isPending && balDue > 0 && (
                          <input
                            type="checkbox"
                            checked={selectedBillIds.includes(purchase.id)}
                            onChange={() => toggleBillSelection(purchase.id)}
                            className="mt-0.5 w-4 h-4 accent-[#007A33] rounded cursor-pointer no-print"
                          />
                        )}
                        <div>
                          <div className="text-xs font-bold text-slate-900">
                            {formatDisplayDate(purchase.purchase_date)}
                          </div>
                          <div className="text-[11px] text-slate-500 font-mono">
                            {purchase.bill_number || `BILL-${purchase.id.slice(0, 4).toUpperCase()}`}
                          </div>
                        </div>
                      </div>
                      <PaymentStatusBadge status={purchase.payment_status} />
                    </div>

                    {purchase.items && purchase.items.length > 0 && (
                      <div className="bg-slate-50 p-2.5 rounded-xl text-xs space-y-1">
                        {purchase.items.map((i) => (
                          <div key={i.id} className="flex justify-between">
                            <span className="font-semibold text-slate-800">
                              {i.item_name} × {i.quantity}
                            </span>
                            <span className="font-mono text-slate-600">{formatINR(i.net_amount)}</span>
                          </div>
                        ))}
                      </div>
                    )}

                    <div className="flex items-center justify-between pt-1">
                      <div>
                        <span className="text-[10px] text-slate-400 uppercase font-semibold block">
                          {isPending ? 'Balance Due' : 'Net Settled'}
                        </span>
                        <span className={`text-lg font-black ${isPending ? 'text-rose-700' : 'text-slate-900'}`}>
                          {formatINR(isPending ? balDue : purchase.amount_payable)}
                        </span>
                        {paidAmt > 0 && isPending && (
                          <span className="text-[10px] text-emerald-700 font-semibold block">
                            (Paid: {formatINR(paidAmt)})
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5 flex-wrap justify-end no-print">
                        <Link
                          href={`/purchases/${purchase.id}`}
                          className="px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg text-xs font-semibold"
                        >
                          View
                        </Link>

                        <Link
                          href={`/purchases/${purchase.id}/edit`}
                          className="px-2.5 py-1.5 bg-white hover:bg-slate-100 text-slate-700 border border-slate-200 rounded-lg text-xs font-semibold"
                        >
                          Edit
                        </Link>

                        <button
                          type="button"
                          onClick={() => setDeleteTarget(purchase)}
                          className="px-2 py-1.5 bg-rose-50 text-rose-700 border border-rose-200 rounded-lg text-xs font-semibold flex items-center gap-1 cursor-pointer"
                          title="Delete Bill"
                        >
                          <Trash2 className="w-3 h-3 text-rose-600" />
                          <span>Delete</span>
                        </button>

                        {isPending ? (
                          <>
                            <button
                              onClick={() => handleSendSingleReminder(purchase)}
                              className="px-2.5 py-1.5 bg-emerald-50 text-emerald-800 border border-emerald-300 rounded-lg text-xs font-bold flex items-center gap-1"
                            >
                              <MessageCircle className="w-3 h-3 text-emerald-600" />
                              <span>Reminder</span>
                            </button>

                            <button
                              onClick={() =>
                                setActivePaymentModal({
                                  purchaseId: purchase.id,
                                  amount: Number(purchase.amount_payable),
                                  paidAmount: Number(purchase.paid_amount || 0),
                                  balanceDue: purchase.balance_due,
                                })
                              }
                              className="px-2.5 py-1.5 bg-emerald-600 text-white rounded-lg text-xs font-bold shadow-sm"
                            >
                              Pay
                            </button>
                          </>
                        ) : (
                          <button
                            onClick={() => handleSendThankYou(purchase)}
                            className="px-2.5 py-1.5 bg-emerald-50 text-emerald-800 border border-emerald-300 rounded-lg text-xs font-bold flex items-center gap-1"
                          >
                            <MessageCircle className="w-3 h-3 text-emerald-600" />
                            <span>Thank-You</span>
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Consolidated Payment Receipts History (Grouped by Receipt No) */}
      {consolidatedReceipts.length > 0 && (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden no-print">
          <div className="p-4 sm:p-5 border-b border-slate-200/80 bg-slate-50/50 flex items-center justify-between gap-2">
            <div>
              <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                <Receipt className="w-4 h-4 text-[#007A33]" />
                <span>Payment Receipts History ({consolidatedReceipts.length})</span>
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Multi-bill &amp; single-bill payments grouped by exact Receipt Number.
              </p>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-[10px] uppercase tracking-wider text-slate-500 font-bold border-b border-slate-200">
                <tr>
                  <th className="py-3 px-5">Receipt No</th>
                  <th className="py-3 px-4">Date &amp; Time</th>
                  <th className="py-3 px-4">Bills Covered</th>
                  <th className="py-3 px-4">Mode</th>
                  <th className="py-3 px-4 text-right">Total Received</th>
                  <th className="py-3 px-5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {consolidatedReceipts.map((rcp) => (
                  <tr key={rcp.receipt_number} className="hover:bg-emerald-50/40 transition-colors">
                    <td className="py-3.5 px-5 font-mono font-black text-slate-900 whitespace-nowrap">
                      {rcp.receipt_number}
                    </td>
                    <td className="py-3.5 px-4 text-slate-600 whitespace-nowrap">
                      {formatDisplayDate(rcp.paid_at)}
                    </td>
                    <td className="py-3.5 px-4">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        {rcp.bills.map((b) => (
                          <span
                            key={b.purchase_id}
                            className="font-mono font-bold text-[10px] bg-slate-100 border border-slate-200 text-slate-800 px-2 py-0.5 rounded"
                          >
                            {b.bill_number} ({formatINR(b.amount)})
                          </span>
                        ))}
                      </div>
                    </td>
                    <td className="py-3.5 px-4 whitespace-nowrap">
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-[#007A33] uppercase">
                        {rcp.payment_mode}
                      </span>
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono font-black text-sm text-[#007A33] whitespace-nowrap">
                      {formatINR(rcp.total_amount)}
                    </td>
                    <td className="py-3.5 px-5 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={async () => {
                          const fullReceipt = await fetchFullReceipt({
                            receiptNumber: rcp.receipt_number,
                            purchaseId: rcp.bills[0]?.purchase_id,
                            paidAt: rcp.paid_at,
                            fallback: {
                              receipt_number: rcp.receipt_number,
                              receipt_date: rcp.paid_at,
                              purchase_id: rcp.bills[0]?.purchase_id || '',
                              bill_number:
                                rcp.bills.length === 1
                                  ? rcp.bills[0].bill_number
                                  : `${rcp.bills.length} Bills (${rcp.bills.map((b) => b.bill_number).join(', ')})`,
                              customer_name: statement.customer.name,
                              whatsapp_number: statement.customer.whatsapp_number,
                              payment_mode: rcp.payment_mode,
                              amount_received: rcp.total_amount,
                              total_bill_amount: rcp.total_amount,
                              previous_paid: 0,
                              new_total_paid: rcp.total_amount,
                              remaining_balance: 0,
                              pharmacy_name: pharmacyName,
                              notes: rcp.notes || null,
                            },
                          });
                          setActiveReceipt(fullReceipt);
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-emerald-50 hover:bg-emerald-100 text-[#007A33] border border-[#007A33]/30 rounded-lg text-xs font-bold transition-colors"
                      >
                        <Receipt className="w-3.5 h-3.5" />
                        <span>View Receipt</span>
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Edit Customer Modal */}
      {isEditModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm animate-in fade-in duration-200">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl border border-slate-100 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <h3 className="text-lg font-bold text-slate-900 flex items-center gap-2">
                <Edit2 className="w-5 h-5 text-emerald-600" />
                Edit Customer Details
              </h3>
              <button
                onClick={() => setIsEditModalOpen(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleUpdateCustomer} className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase mb-1">
                  Customer Name *
                </label>
                <input
                  type="text"
                  required
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  className="w-full px-3.5 py-2 text-sm rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase mb-1">
                  WhatsApp Mobile Number *
                </label>
                <input
                  type="tel"
                  required
                  value={editPhone}
                  onChange={(e) => setEditPhone(e.target.value)}
                  className="w-full px-3.5 py-2 text-sm rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>

              {editError && (
                <div className="p-3 bg-rose-50 text-rose-700 rounded-xl text-xs border border-rose-200">
                  {editError}
                </div>
              )}

              <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setIsEditModalOpen(false)}
                  disabled={isSavingCustomer}
                  className="px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-xl"
                >
                  Cancel
                </button>

                <button
                  type="submit"
                  disabled={isSavingCustomer}
                  className="px-4 py-2 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 rounded-xl shadow-md disabled:opacity-60"
                >
                  {isSavingCustomer ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Sticky Multi-Bill Selection Action Bar */}
      {selectedBillIds.length > 0 && (
        <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-40 w-[94%] max-w-xl bg-slate-900 text-white rounded-2xl px-4 py-3 shadow-2xl border border-slate-700 flex items-center justify-between gap-3 no-print animate-in slide-in-from-bottom-4 duration-200">
          <div className="min-w-0">
            <div className="text-xs font-bold text-emerald-400">
              {selectedBillIds.length} {selectedBillIds.length === 1 ? 'Bill' : 'Bills'} Selected
            </div>
            <div className="text-sm font-black tracking-tight">
              Total Due: {formatINR(selectedPendingTotal)}
            </div>
          </div>
          <div className="flex items-center gap-2 flex-shrink-0">
            <button
              type="button"
              onClick={() => setSelectedBillIds([])}
              className="px-3 py-1.5 text-xs font-semibold text-slate-300 hover:text-white hover:bg-slate-800 rounded-xl transition-colors"
            >
              Clear
            </button>
            <button
              type="button"
              onClick={() => setShowBulkPaymentModal(true)}
              className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#009944] hover:bg-[#007A33] text-white rounded-xl text-xs font-black shadow-lg transition-colors"
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>Pay Selected</span>
            </button>
          </div>
        </div>
      )}

      {/* Bulk Multi-Bill Payment Modal */}
      {showBulkPaymentModal && (
        <BulkPaymentModal
          isOpen={showBulkPaymentModal}
          onClose={() => setShowBulkPaymentModal(false)}
          customerId={statement.customer.id}
          customerName={statement.customer.name}
          whatsappNumber={statement.customer.whatsapp_number}
          bills={statement.purchases}
          initialSelectedIds={selectedBillIds}
          pharmacyName={pharmacyName}
          upiId={upiId}
          onSuccess={async (rcp) => {
            setShowBulkPaymentModal(false);
            setSelectedBillIds([]);
            await fetchCustomerStatement();
            showToast('success', 'Multi-bill payment recorded successfully!');
            if (rcp) setActiveReceipt(rcp);
          }}
        />
      )}

      {/* Payment Received Modal */}
      {activePaymentModal && (
        <PaymentReceivedModal
          isOpen={true}
          onClose={() => setActivePaymentModal(null)}
          onConfirm={handleConfirmPaymentReceived}
          customerName={statement.customer.name}
          whatsappNumber={statement.customer.whatsapp_number}
          billNumber={activePaymentModal.billNumber}
          amountPayable={activePaymentModal.amount}
          paidAmount={activePaymentModal.paidAmount || 0}
          balanceDue={activePaymentModal.balanceDue}
          customerTotalBalance={statement.summary.outstanding_balance}
          otherPendingBillsCount={Math.max(0, statement.summary.pending_bills_count - 1)}
          pharmacyName={pharmacyName}
          isProcessing={isProcessingPayment}
          errorMessage={paymentModalError}
          onShowReceipt={(rcp) => setActiveReceipt(rcp)}
        />
      )}

      {/* Official Payment Receipt Slip Modal */}
      {activeReceipt && (
        <ReceiptModal
          isOpen={Boolean(activeReceipt)}
          onClose={() => setActiveReceipt(null)}
          receipt={activeReceipt}
          pharmacyName={pharmacyName}
          upiId={upiId}
        />
      )}

      {/* Delete Bill Confirmation Modal */}
      {deleteTarget && (
        <DeleteBillModal
          isOpen={Boolean(deleteTarget)}
          onClose={() => setDeleteTarget(null)}
          onConfirm={handleConfirmDelete}
          isDeleting={isDeleting}
          billNumber={deleteTarget.bill_number || `BILL-${deleteTarget.id.slice(0, 4).toUpperCase()}`}
          customerName={statement.customer.name}
          amount={Number(deleteTarget.amount_payable || 0)}
          error={deleteError}
        />
      )}

    </div>
  );
}
