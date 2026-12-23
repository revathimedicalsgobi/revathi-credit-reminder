'use client';

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import Link from 'next/link';
import {
  ShoppingBag,
  Clock,
  CheckCircle2,
  TrendingUp,
  Search,
  PlusCircle,
  Eye,
  RefreshCw,
  Phone,
  Calendar,
  AlertTriangle,
  ArrowUpDown,
  MessageCircle,
  Edit2,
  Receipt,
  Trash2,
} from 'lucide-react';
import { Purchase, DashboardStats, PaymentMode, ReceiptDetails } from '@/lib/types';
import { formatINR } from '@/lib/calculations';
import { getPendingAgeText, getPendingDaysCount, formatShortDate, maskWhatsAppNumber } from '@/lib/utils';
import { PaymentStatusBadge } from '@/components/StatusBadge';
import { PaymentReceivedModal } from '@/components/PaymentReceivedModal';
import { ReceiptModal } from '@/components/ReceiptModal';
import { DeleteBillModal } from '@/components/DeleteBillModal';
import { BulkPaymentModal } from '@/components/BulkPaymentModal';
import { getCachedSettings } from '@/lib/settings-cache';
import { fetchFullReceipt } from '@/lib/receipt-loader';
import { buildWhatsAppReminderText, buildWhatsAppThankYouText, getWhatsAppDirectUrl } from '@/lib/whatsapp-share';

export default function DashboardPage() {
  const [purchases, setPurchases] = useState<Purchase[]>([]);
  const [pharmacyName, setPharmacyName] = useState('Revathi Medicals & Distributors');
  const [upiId, setUpiId] = useState<string | null>(null);
  const [stats, setStats] = useState<DashboardStats>({
    today_purchases_count: 0,
    pending_customers_count: 0,
    pending_amount: 0,
    payments_received_today_count: 0,
    payments_received_today_amount: 0,
  });
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [statusFilter, setStatusFilter] = useState<'PENDING' | 'PAID' | 'ALL'>('PENDING');
  const [searchTerm, setSearchTerm] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [sortOrder, setSortOrder] = useState<'newest' | 'oldest'>('newest');

  // Debounce search input to prevent firing API calls on every keystroke
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchTerm.trim());
    }, 300);
    return () => clearTimeout(timer);
  }, [searchTerm]);

  // Multi-bill payment modal state for Dashboard
  const [bulkModalCustomer, setBulkModalCustomer] = useState<{
    customerId: string;
    customerName: string;
    whatsappNumber: string;
    bills: Purchase[];
  } | null>(null);

  const [activePaymentModal, setActivePaymentModal] = useState<{
    purchaseId: string;
    billNumber?: string;
    customerName: string;
    whatsappNumber: string;
    amount: number;
    paidAmount?: number;
    balanceDue?: number;
    customerTotalBalance?: number;
    otherPendingBillsCount?: number;
  } | null>(null);

  const [activeReceipt, setActiveReceipt] = useState<ReceiptDetails | null>(null);
  const [isProcessingPayment, setIsProcessingPayment] = useState(false);
  const [paymentModalError, setPaymentModalError] = useState<string | null>(null);

  // Delete bill modal state
  const [deleteTarget, setDeleteTarget] = useState<Purchase | null>(null);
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
        throw new Error(data?.error || 'Failed to delete purchase');
      }
      setDeleteTarget(null);
      await fetchData();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to delete purchase';
      setDeleteError(msg);
    } finally {
      setIsDeleting(false);
    }
  };

  const fetchStats = useCallback(async () => {
    try {
      const statsRes = await fetch('/api/stats', { cache: 'no-store' });
      const statsData = await statsRes.json().catch(() => ({}));
      if (statsData?.stats) {
        setStats(statsData.stats);
      }
    } catch (err) {
      console.error('Failed to fetch stats', err);
    }
  }, []);

  const fetchPurchases = useCallback(async () => {
    try {
      const filterParam = statusFilter === 'ALL' ? '' : `status=${statusFilter}`;
      const searchParam = debouncedSearch ? `&search=${encodeURIComponent(debouncedSearch)}` : '';
      const purchasesRes = await fetch(`/api/purchases?${filterParam}${searchParam}`, { cache: 'no-store' });
      const purchasesData = await purchasesRes.json().catch(() => ({}));
      if (purchasesData?.purchases) {
        setPurchases(purchasesData.purchases);
      }
    } catch (err) {
      console.error('Failed to fetch purchases', err);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [statusFilter, debouncedSearch]);

  const fetchData = useCallback(async () => {
    await Promise.all([fetchStats(), fetchPurchases()]);
  }, [fetchStats, fetchPurchases]);

  useEffect(() => {
    fetchStats();
  }, [fetchStats]);

  useEffect(() => {
    fetchPurchases();
  }, [fetchPurchases]);

  // Load cached pharmacy settings (avoids redundant network requests)
  useEffect(() => {
    getCachedSettings().then((settings) => {
      if (settings) {
        if (settings.pharmacy_name) setPharmacyName(settings.pharmacy_name);
        if (settings.upi_id) setUpiId(settings.upi_id);
      }
    });
  }, []);

  const [sendingMap, setSendingMap] = useState<Record<string, boolean>>({});
  const [toastMessage, setToastMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);


  const showToast = (type: 'success' | 'error', text: string) => {
    setToastMessage({ type, text });
    setTimeout(() => setToastMessage(null), 5000);
  };

  const handleSendManualReminder = async (purchase: Purchase) => {
    const phone = purchase.customer?.whatsapp_number || '';
    const customerName = purchase.customer?.name || 'Customer';
    const pendingDays = getPendingDaysCount(purchase.purchase_date);
    const balanceDue = purchase.balance_due !== undefined ? purchase.balance_due : Number(purchase.amount_payable);

    const reminderText = buildWhatsAppReminderText({
      customerName,
      recipientPhone: phone,
      purchaseDate: purchase.purchase_date,
      pendingDays,
      amountPending: balanceDue,
      totalBillAmount: Number(purchase.amount_payable),
      paidAmount: Number(purchase.paid_amount || 0),
      pharmacyName,
      upiId,
    });

    setSendingMap((prev) => ({ ...prev, [purchase.id]: true }));

    try {
      const res = await fetch('/api/whatsapp/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          to: phone,
          message: reminderText,
        }),
      });

      const data = await res.json();
      if (res.ok && data.success) {
        showToast('success', `✅ WhatsApp reminder sent automatically to ${customerName}!`);
      } else {
        showToast('error', `❌ Failed to send WhatsApp reminder: ${data?.error || 'Gateway error'}`);
      }
    } catch (err: any) {
      showToast('error', `❌ Network error sending WhatsApp reminder: ${err?.message || 'Please check connection'}`);
    } finally {
      setSendingMap((prev) => ({ ...prev, [purchase.id]: false }));
    }
  };

  const handleSendManualThankYou = async (purchase: Purchase) => {
    const phone = purchase.customer?.whatsapp_number || '';
    const customerName = purchase.customer?.name || 'Customer';

    let totalCustomerBalance = 0;
    let otherPendingCount = 0;
    if (purchase.customer_id) {
      const custPurchases = purchases.filter((p) => p.customer_id === purchase.customer_id);
      for (const cp of custPurchases) {
        const bal = cp.balance_due !== undefined ? cp.balance_due : (cp.payment_status === 'PAID' ? 0 : Number(cp.amount_payable));
        if (bal > 0) {
          totalCustomerBalance += bal;
          if (cp.id !== purchase.id) otherPendingCount++;
        }
      }
    }

    const thankYouText = buildWhatsAppThankYouText({
      customerName,
      recipientPhone: phone,
      amountReceived: Number(purchase.paid_amount || purchase.amount_payable),
      totalBillAmount: Number(purchase.amount_payable),
      remainingBalance: purchase.balance_due,
      isPartial: purchase.payment_status === 'PARTIAL',
      totalOutstandingBalance: totalCustomerBalance > 0 ? totalCustomerBalance : (purchase.balance_due || 0),
      otherPendingBillsCount: otherPendingCount,
      pharmacyName,
      upiId,
    });

    setSendingMap((prev) => ({ ...prev, [purchase.id]: true }));

    try {
      const res = await fetch('/api/whatsapp/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          to: phone,
          message: thankYouText,
        }),
      });

      const data = await res.json();
      if (res.ok && data.success) {
        showToast('success', `✅ Thank-you receipt sent automatically to ${customerName}!`);
      } else {
        showToast('error', `❌ Failed to send Thank-You receipt: ${data?.error || 'Gateway error'}`);
      }
    } catch (err: any) {
      showToast('error', `❌ Network error sending Thank-You receipt: ${err?.message || 'Please check connection'}`);
    } finally {
      setSendingMap((prev) => ({ ...prev, [purchase.id]: false }));
    }
  };

  const handleManualRefresh = () => {
    setRefreshing(true);
    fetchData();
  };

  const handleOpenPaymentModal = (purchase: Purchase) => {
    setPaymentModalError(null);
    let totalCustBal = 0;
    let otherCount = 0;
    if (purchase.customer_id) {
      const custPurchases = purchases.filter((p) => p.customer_id === purchase.customer_id);
      for (const cp of custPurchases) {
        const bal = cp.balance_due !== undefined ? cp.balance_due : (cp.payment_status === 'PAID' ? 0 : Number(cp.amount_payable));
        if (bal > 0) {
          totalCustBal += bal;
          if (cp.id !== purchase.id) otherCount++;
        }
      }
    }

    setActivePaymentModal({
      purchaseId: purchase.id,
      billNumber: purchase.bill_number || `BILL-${purchase.id.slice(0, 4).toUpperCase()}`,
      customerName: purchase.customer?.name || 'Customer',
      whatsappNumber: purchase.customer?.whatsapp_number || '',
      amount: Number(purchase.amount_payable),
      paidAmount: Number(purchase.paid_amount || 0),
      balanceDue: purchase.balance_due,
      customerTotalBalance: totalCustBal,
      otherPendingBillsCount: otherCount,
    });
  };

  const handleConfirmPaymentReceived = async (paymentData: { amount: number; payment_mode: PaymentMode; notes?: string }) => {
    if (!activePaymentModal) return;
    setIsProcessingPayment(true);
    setPaymentModalError(null);

    const targetId = activePaymentModal.purchaseId;

    try {
      const res = await fetch(`/api/purchases/${targetId}/payment-received`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(paymentData),
      });
      const data = await res.json();

      if (!res.ok) {
        throw new Error(data?.error || 'Failed to record payment');
      }

      setActivePaymentModal(null);
      await fetchData();
      return data;
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Error updating payment status';
      setPaymentModalError(msg);
      throw err;
    } finally {
      setIsProcessingPayment(false);
    }
  };


  const sortedPurchases = useMemo(() => {
    return [...purchases].sort((a, b) => {
      const timeA = new Date(a.purchase_date).getTime();
      const timeB = new Date(b.purchase_date).getTime();
      return sortOrder === 'newest' ? timeB - timeA : timeA - timeB;
    });
  }, [purchases, sortOrder]);

  // Group pending bill counts per customer so multi-bill payment button shows automatically
  const pendingBillsByCustomer = useMemo(() => {
    const map = new Map<string, Purchase[]>();
    for (const p of purchases) {
      if (!p.customer_id) continue;
      if (p.payment_status === 'PENDING' || p.payment_status === 'PARTIAL') {
        const list = map.get(p.customer_id) || [];
        list.push(p);
        map.set(p.customer_id, list);
      }
    }
    return map;
  }, [purchases]);

  return (
    <div className="space-y-8 animate-in fade-in duration-300">
      {/* Toast Alert */}
      {toastMessage && (
        <div
          className={`fixed top-20 right-4 z-50 p-4 rounded-2xl shadow-xl border text-xs font-bold flex items-center gap-2.5 animate-in slide-in-from-top-4 duration-200 ${
            toastMessage.type === 'success'
              ? 'bg-emerald-50 text-emerald-900 border-emerald-300 shadow-emerald-500/20'
              : 'bg-rose-50 text-rose-900 border-rose-300 shadow-rose-500/20'
          }`}
        >
          {toastMessage.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-600 flex-shrink-0" />
          ) : (
            <AlertTriangle className="w-4 h-4 text-rose-600 flex-shrink-0" />
          )}
          <span>{toastMessage.text}</span>
        </div>
      )}

      {/* Top Banner */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-black text-slate-900 tracking-tight">
            Dashboard
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
            Monitor customer credit sales, pending & partial payments, and automated WhatsApp follow-ups.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            onClick={handleManualRefresh}
            disabled={refreshing}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-50 border border-slate-200 rounded-xl shadow-sm transition-all disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>

          <Link
            href="/purchases/new"
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-bold text-white bg-emerald-600 hover:bg-emerald-700 active:bg-emerald-800 rounded-xl shadow-md shadow-emerald-600/30 transition-all transform hover:-translate-y-0.5"
          >
            <PlusCircle className="w-4 h-4" />
            <span>New Sale</span>
          </Link>
        </div>
      </div>

      {/* KPI Stats Grid */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-6">
        <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm relative overflow-hidden group hover:border-emerald-300 transition-colors">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">
              Today&apos;s Sales
            </span>
            <div className="w-9 h-9 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center">
              <ShoppingBag className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-3">
            <div className="text-2xl sm:text-3xl font-black text-slate-900">
              {stats.today_purchases_count}
            </div>
            <p className="text-[11px] text-slate-400 mt-0.5">Recorded today</p>
          </div>
        </div>

        <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm relative overflow-hidden group hover:border-amber-300 transition-colors">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">
              Pending Customers
            </span>
            <div className="w-9 h-9 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center">
              <Clock className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-3">
            <div className="text-2xl sm:text-3xl font-black text-amber-600">
              {stats.pending_customers_count}
            </div>
            <p className="text-[11px] text-slate-400 mt-0.5">Awaiting balance</p>
          </div>
        </div>

        <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm relative overflow-hidden group hover:border-rose-300 transition-colors">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">
              Pending Amount
            </span>
            <div className="w-9 h-9 rounded-xl bg-rose-50 text-rose-600 flex items-center justify-center">
              <AlertTriangle className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-3">
            <div className="text-2xl sm:text-3xl font-black text-rose-600">
              {formatINR(stats.pending_amount)}
            </div>
            <p className="text-[11px] text-slate-400 mt-0.5">Total uncollected</p>
          </div>
        </div>

        <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm relative overflow-hidden group hover:border-emerald-300 transition-colors">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">
              Received Today
            </span>
            <div className="w-9 h-9 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center">
              <TrendingUp className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-3">
            <div className="text-2xl sm:text-3xl font-black text-emerald-600">
              {formatINR(stats.payments_received_today_amount)}
            </div>
            <p className="text-[11px] text-emerald-700/70 mt-0.5 font-medium">
              {stats.payments_received_today_count} payments collected
            </p>
          </div>
        </div>
      </div>

      {/* Main Section */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
        {/* Table Control Header & Filters */}
        <div className="p-4 sm:p-6 border-b border-slate-200/80 flex flex-col md:flex-row md:items-center justify-between gap-4 bg-slate-50/50">
          <div className="flex items-center p-1 bg-slate-200/60 rounded-xl max-w-fit">
            <button
              onClick={() => setStatusFilter('PENDING')}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all ${
                statusFilter === 'PENDING'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Pending & Partial
            </button>
            <button
              onClick={() => setStatusFilter('PAID')}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all ${
                statusFilter === 'PAID'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Paid Recently
            </button>
            <button
              onClick={() => setStatusFilter('ALL')}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all ${
                statusFilter === 'ALL'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              All Sales
            </button>
          </div>

          <div className="flex items-center gap-3">
            <div className="relative flex-1 sm:w-64">
              <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                placeholder="Search customer, phone..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="w-full pl-9 pr-3 py-1.5 text-xs rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-emerald-500 bg-white"
              />
            </div>

            <button
              onClick={() => setSortOrder(sortOrder === 'newest' ? 'oldest' : 'newest')}
              title={`Sort: ${sortOrder === 'newest' ? 'Newest first' : 'Oldest first'}`}
              className="p-2 rounded-xl border border-slate-200 hover:bg-white text-slate-600 transition-colors"
            >
              <ArrowUpDown className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Content View */}
        {loading ? (
          <div className="py-16 text-center text-slate-400 text-sm flex flex-col items-center justify-center gap-2">
            <div className="w-8 h-8 border-3 border-emerald-500/20 border-t-emerald-600 rounded-full animate-spin" />
            <span>Loading sales...</span>
          </div>
        ) : sortedPurchases.length === 0 ? (
          <div className="py-16 text-center px-4">
            <div className="w-12 h-12 rounded-full bg-slate-100 text-slate-400 flex items-center justify-center mx-auto mb-3">
              <ShoppingBag className="w-6 h-6" />
            </div>
            <h3 className="text-sm font-bold text-slate-800">No sales found</h3>
            <p className="text-xs text-slate-400 mt-1 max-w-sm mx-auto">
              {searchTerm
                ? 'No matching customer records for your search query.'
                : statusFilter === 'PENDING'
                ? 'Great news! There are no pending payments at the moment.'
                : 'No sales recorded yet.'}
            </p>
            <div className="mt-4">
              <Link
                href="/purchases/new"
                className="inline-flex items-center gap-1.5 px-4 py-2 bg-emerald-600 text-white rounded-xl text-xs font-bold hover:bg-emerald-700 shadow-sm"
              >
                <PlusCircle className="w-3.5 h-3.5" />
                <span>Create New Sale</span>
              </Link>
            </div>
          </div>
        ) : (
          <div>
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 text-[11px] uppercase tracking-wider text-slate-500 font-bold border-b border-slate-200">
                  <tr>
                    <th className="py-3.5 px-6">Customer</th>
                    <th className="py-3.5 px-4">Bill No</th>
                    <th className="py-3.5 px-4">WhatsApp</th>
                    <th className="py-3.5 px-4">Sale Date</th>
                    <th className="py-3.5 px-4">Bill Amount</th>
                    <th className="py-3.5 px-4">Pending Due</th>
                    <th className="py-3.5 px-4">Status</th>
                    <th className="py-3.5 px-6 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {sortedPurchases.map((purchase) => {
                    const isPending = purchase.payment_status === 'PENDING' || purchase.payment_status === 'PARTIAL';
                    const pendingAge = getPendingAgeText(purchase.purchase_date);
                    const paidAmt = Number(purchase.paid_amount || 0);
                    const balDue = purchase.balance_due !== undefined ? purchase.balance_due : (isPending ? Number(purchase.amount_payable) : 0);

                    return (
                      <tr
                        key={purchase.id}
                        className="hover:bg-slate-50/80 transition-colors group"
                      >
                        <td className="py-4 px-6 font-semibold text-slate-900">
                          {purchase.customer_id ? (
                            <Link
                              href={`/customers/${purchase.customer_id}`}
                              className="hover:text-emerald-600 hover:underline inline-flex items-center gap-1.5"
                              title="View Customer Statement"
                            >
                              <span>{purchase.customer?.name || 'Customer'}</span>
                            </Link>
                          ) : (
                            <span>{purchase.customer?.name || 'Customer'}</span>
                          )}
                        </td>
                        <td className="py-4 px-4 font-mono font-bold text-xs text-slate-800 whitespace-nowrap">
                          <span className="bg-slate-100 px-2 py-0.5 rounded border border-slate-200">
                            {purchase.bill_number || `BILL-${purchase.id.slice(0, 4).toUpperCase()}`}
                          </span>
                        </td>
                        <td className="py-4 px-4 text-xs font-mono text-slate-600">
                          {maskWhatsAppNumber(purchase.customer?.whatsapp_number || '')}
                        </td>
                        <td className="py-4 px-4 text-xs text-slate-600">
                          {formatShortDate(purchase.purchase_date)}
                        </td>
                        <td className="py-4 px-4 text-xs font-semibold text-slate-700 whitespace-nowrap">
                          {formatINR(purchase.amount_payable)}
                        </td>
                        <td className="py-4 px-4 text-xs">
                          {isPending ? (
                            <div>
                              <span className="font-bold text-slate-900 text-sm block">
                                {formatINR(balDue)}
                              </span>
                              {paidAmt > 0 ? (
                                <span className="text-[10px] text-emerald-700 font-bold">
                                  Paid: {formatINR(paidAmt)}
                                </span>
                              ) : (
                                <span className="text-[10px] text-amber-700 font-semibold">
                                  {pendingAge}
                                </span>
                              )}
                            </div>
                          ) : (
                            <span className="text-emerald-700 font-bold text-xs">✓ Settled</span>
                          )}
                        </td>
                        <td className="py-4 px-4">
                          <PaymentStatusBadge status={purchase.payment_status} />
                        </td>
                        <td className="py-4 px-6 text-right">
                          <div className="flex items-center justify-end gap-1.5">
                            <Link
                              href={`/purchases/${purchase.id}`}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg text-xs font-semibold transition-colors"
                              title="View Sale Bill Summary"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              <span>View</span>
                            </Link>

                            <Link
                              href={`/purchases/${purchase.id}/edit`}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-white hover:bg-slate-100 text-slate-700 border border-slate-200 rounded-lg text-xs font-semibold transition-colors"
                              title="Edit Bill Details"
                            >
                              <Edit2 className="w-3.5 h-3.5 text-slate-500" />
                              <span>Edit</span>
                            </Link>

                            <button
                              type="button"
                              onClick={() => setDeleteTarget(purchase)}
                              className="inline-flex items-center gap-1 px-2 py-1.5 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 rounded-lg text-xs font-semibold transition-colors cursor-pointer"
                              title="Delete this Sale Bill"
                            >
                              <Trash2 className="w-3.5 h-3.5 text-rose-600" />
                              <span>Delete</span>
                            </button>

                            {isPending ? (
                              <>
                                <button
                                  onClick={() => handleSendManualReminder(purchase)}
                                  disabled={sendingMap[purchase.id]}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-300 rounded-lg text-xs font-bold transition-all disabled:opacity-50"
                                  title="Send WhatsApp Reminder automatically"
                                >
                                  {sendingMap[purchase.id] ? (
                                    <div className="w-3.5 h-3.5 border-2 border-emerald-600/30 border-t-emerald-600 rounded-full animate-spin" />
                                  ) : (
                                    <MessageCircle className="w-3.5 h-3.5 text-emerald-600" />
                                  )}
                                  <span>{sendingMap[purchase.id] ? 'Sending...' : 'Reminder'}</span>
                                </button>

                                <button
                                  onClick={() => handleOpenPaymentModal(purchase)}
                                  className="inline-flex items-center gap-1 px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 active:bg-emerald-800 text-white rounded-lg text-xs font-bold shadow-sm transition-all"
                                >
                                  <CheckCircle2 className="w-3.5 h-3.5" />
                                  <span>Pay</span>
                                </button>
                                {(pendingBillsByCustomer.get(purchase.customer_id)?.length || 0) > 1 && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const custBills = pendingBillsByCustomer.get(purchase.customer_id) || [];
                                      setBulkModalCustomer({
                                        customerId: purchase.customer_id,
                                        customerName: purchase.customer?.name || 'Customer',
                                        whatsappNumber: purchase.customer?.whatsapp_number || '',
                                        bills: custBills,
                                      });
                                    }}
                                    className="inline-flex items-center gap-1 px-2 py-1.5 bg-[#E67E22]/10 hover:bg-[#E67E22]/20 text-[#b85a08] border border-[#E67E22]/40 rounded-lg text-[11px] font-bold transition-all"
                                    title="Pay multiple pending bills for this customer together"
                                  >
                                    <span>All ({pendingBillsByCustomer.get(purchase.customer_id)?.length})</span>
                                  </button>
                                )}
                              </>
                            ) : (
                              <>
                                <button
                                  type="button"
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
                                        customer_name: purchase.customer?.name || 'Customer',
                                        whatsapp_number: purchase.customer?.whatsapp_number || '',
                                        payment_mode: String(lastPay?.payment_mode || 'CASH'),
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
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-white hover:bg-slate-100 text-slate-700 border border-slate-200 rounded-lg text-xs font-semibold transition-colors cursor-pointer"
                                  title="View Printable Payment Receipt Slip"
                                >
                                  <Receipt className="w-3.5 h-3.5 text-emerald-600" />
                                  <span>Receipt</span>
                                </button>

                                <button
                                  onClick={() => handleSendManualThankYou(purchase)}
                                  disabled={sendingMap[purchase.id]}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-300 rounded-lg text-xs font-bold transition-all disabled:opacity-50"
                                  title="Send WhatsApp Thank-You receipt automatically"
                                >
                                  {sendingMap[purchase.id] ? (
                                    <div className="w-3.5 h-3.5 border-2 border-emerald-600/30 border-t-emerald-600 rounded-full animate-spin" />
                                  ) : (
                                    <MessageCircle className="w-3.5 h-3.5 text-emerald-600" />
                                  )}
                                  <span>{sendingMap[purchase.id] ? 'Sending...' : 'Thank-You'}</span>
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

            <div className="md:hidden divide-y divide-slate-100">
              {sortedPurchases.map((purchase) => {
                const isPending = purchase.payment_status === 'PENDING' || purchase.payment_status === 'PARTIAL';
                const pendingAge = getPendingAgeText(purchase.purchase_date);
                const paidAmt = Number(purchase.paid_amount || 0);
                const balDue = purchase.balance_due !== undefined ? purchase.balance_due : (isPending ? Number(purchase.amount_payable) : 0);

                return (
                  <div key={purchase.id} className="p-4 space-y-3 bg-white">
                    <div className="flex items-start justify-between">
                      <div>
                        {purchase.customer_id ? (
                          <Link
                            href={`/customers/${purchase.customer_id}`}
                            className="font-bold text-slate-900 text-base hover:text-emerald-700 hover:underline block"
                          >
                            {purchase.customer?.name || 'Customer'}
                          </Link>
                        ) : (
                          <h4 className="font-bold text-slate-900 text-base">
                            {purchase.customer?.name || 'Customer'}
                          </h4>
                        )}
                        <div className="flex items-center gap-2 text-xs text-slate-500 mt-0.5 font-mono">
                          <Phone className="w-3 h-3 text-slate-400" />
                          <span>{maskWhatsAppNumber(purchase.customer?.whatsapp_number || '')}</span>
                        </div>
                      </div>
                      <PaymentStatusBadge status={purchase.payment_status} />
                    </div>

                    <div className="flex items-center justify-between text-xs text-slate-600 bg-slate-50 p-2.5 rounded-xl">
                      <div className="flex items-center gap-1.5">
                        <Calendar className="w-3.5 h-3.5 text-slate-400" />
                        <span>{formatShortDate(purchase.purchase_date)}</span>
                      </div>
                      {isPending && (
                        <div className="font-bold text-amber-700">
                          {paidAmt > 0 ? `Paid: ${formatINR(paidAmt)}` : pendingAge}
                        </div>
                      )}
                    </div>

                    <div className="flex items-center justify-between pt-1">
                      <div>
                        <span className="text-[11px] text-slate-400 uppercase font-semibold block">
                          {isPending ? 'Balance Due' : 'Amount Settled'}
                        </span>
                        <span className={`text-lg font-extrabold ${isPending ? 'text-rose-700' : 'text-slate-900'}`}>
                          {formatINR(isPending ? balDue : purchase.amount_payable)}
                        </span>
                      </div>

                      <div className="flex items-center gap-1.5 flex-wrap justify-end">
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
                          className="px-2 py-1.5 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 rounded-lg text-xs font-semibold flex items-center gap-1 cursor-pointer"
                          title="Delete Bill"
                        >
                          <Trash2 className="w-3 h-3 text-rose-600" />
                          <span>Delete</span>
                        </button>

                        {isPending ? (
                          <>
                            <button
                              onClick={() => handleSendManualReminder(purchase)}
                              disabled={sendingMap[purchase.id]}
                              className="px-2.5 py-1.5 bg-emerald-50 text-emerald-800 border border-emerald-300 rounded-lg text-xs font-bold flex items-center gap-1 disabled:opacity-50"
                              title="Send Reminder on WhatsApp automatically"
                            >
                              {sendingMap[purchase.id] ? (
                                <div className="w-3 h-3 border-2 border-emerald-600/30 border-t-emerald-600 rounded-full animate-spin" />
                              ) : (
                                <MessageCircle className="w-3 h-3 text-emerald-600" />
                              )}
                              <span>{sendingMap[purchase.id] ? 'Sending...' : 'Reminder'}</span>
                            </button>

                            <button
                              onClick={() => handleOpenPaymentModal(purchase)}
                              className="px-2.5 py-1.5 bg-emerald-600 text-white rounded-lg text-xs font-bold shadow-sm"
                            >
                              Pay
                            </button>
                          </>
                        ) : (
                          <button
                            onClick={() => handleSendManualThankYou(purchase)}
                            disabled={sendingMap[purchase.id]}
                            className="px-2.5 py-1.5 bg-emerald-50 text-emerald-800 border border-emerald-300 rounded-lg text-xs font-bold flex items-center gap-1 disabled:opacity-50"
                            title="Send Thank-You on WhatsApp automatically"
                          >
                            {sendingMap[purchase.id] ? (
                              <div className="w-3 h-3 border-2 border-emerald-600/30 border-t-emerald-600 rounded-full animate-spin" />
                            ) : (
                              <MessageCircle className="w-3 h-3 text-emerald-600" />
                            )}
                            <span>{sendingMap[purchase.id] ? 'Sending...' : 'Thank-You'}</span>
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

      {activePaymentModal && (
        <PaymentReceivedModal
          isOpen={true}
          onClose={() => setActivePaymentModal(null)}
          onConfirm={handleConfirmPaymentReceived}
          customerName={activePaymentModal.customerName}
          whatsappNumber={activePaymentModal.whatsappNumber}
          billNumber={activePaymentModal.billNumber}
          amountPayable={activePaymentModal.amount}
          paidAmount={activePaymentModal.paidAmount || 0}
          balanceDue={activePaymentModal.balanceDue}
          customerTotalBalance={activePaymentModal.customerTotalBalance}
          otherPendingBillsCount={activePaymentModal.otherPendingBillsCount}
          pharmacyName={pharmacyName}
          isProcessing={isProcessingPayment}
          errorMessage={paymentModalError}
          onShowReceipt={(rcp) => setActiveReceipt(rcp)}
        />
      )}

      {/* Multi-Bill Payment Modal from Dashboard */}
      {bulkModalCustomer && (
        <BulkPaymentModal
          isOpen={Boolean(bulkModalCustomer)}
          onClose={() => setBulkModalCustomer(null)}
          customerId={bulkModalCustomer.customerId}
          customerName={bulkModalCustomer.customerName}
          whatsappNumber={bulkModalCustomer.whatsappNumber}
          bills={bulkModalCustomer.bills}
          pharmacyName={pharmacyName}
          upiId={upiId}
          onSuccess={async (rcp) => {
            setBulkModalCustomer(null);
            await fetchData();
            showToast('success', 'Multi-bill payment recorded successfully!');
            if (rcp) setActiveReceipt(rcp);
          }}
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
          billNumber={deleteTarget.bill_number || undefined}
          customerName={deleteTarget.customer?.name}
          amount={Number(deleteTarget.amount_payable || 0)}
          error={deleteError}
        />
      )}

    </div>
  );
}

