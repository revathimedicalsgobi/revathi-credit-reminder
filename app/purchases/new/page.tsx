'use client';

import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  Plus,
  Trash2,
  User,
  ShieldCheck,
  AlertCircle,
  Sparkles,
  Users,
  UserPlus,
  CheckCircle2,
  BookmarkPlus,
  Search,
  ChevronDown,
  Check,
  X,
  Phone,
  Camera,
  Scan,
  ScanLine,
} from 'lucide-react';
import { calculatePurchaseSummary, formatINR } from '@/lib/calculations';
import { generateNewBillNumber } from '@/lib/payment-helpers';
import { isValidWhatsAppNumber, normalizeWhatsAppNumber } from '@/lib/validations';
import { maskWhatsAppNumber } from '@/lib/utils';
import { PurchaseSummaryCard } from '@/components/PurchaseSummaryCard';
import { ProcessPurchaseModal } from '@/components/ProcessPurchaseModal';
import { MedicineNameScannerModal, ScannerMode } from '@/components/MedicineNameScannerModal';
import { CustomerSearchDropdown } from '@/components/CustomerSearchDropdown';
import { VoiceBillingBar } from '@/components/VoiceBillingBar';

interface ItemRow {
  id: string;
  itemName: string;
  quantity: string;
  mrp: string;
  discount: string;
}

interface SavedCustomer {
  id: string;
  name: string;
  whatsapp_number: string;
  outstanding_balance: number;
}

function NewPurchaseContent() {
  const router = useRouter();
  const searchParams = useSearchParams();

  // Pharmacy Branding Settings
  const [pharmacyName, setPharmacyName] = useState('Revathi Medicals & Distributors');
  const [upiId, setUpiId] = useState<string | null>(null);
  const [paymentQrUrl, setPaymentQrUrl] = useState<string | null>(null);

  // Saved Customers List
  const [savedCustomers, setSavedCustomers] = useState<SavedCustomer[]>([]);
  const [selectedCustomerId, setSelectedCustomerId] = useState<string>('');
  const [isLoadingCustomers, setIsLoadingCustomers] = useState(true);

  // Searchable Dropdown state
  const [customerSearchQuery, setCustomerSearchQuery] = useState('');
  const [isCustomerDropdownOpen, setIsCustomerDropdownOpen] = useState(false);
  const customerDropdownRef = useRef<HTMLDivElement>(null);

  // Customer Form State
  const [billNumber, setBillNumber] = useState<string>('BILL-0001');
  const [customerName, setCustomerName] = useState(searchParams.get('name') || '');
  const [whatsappNumber, setWhatsappNumber] = useState(searchParams.get('phone') || '');
  const [sendWhatsApp, setSendWhatsApp] = useState(true);
  const [enableReminders, setEnableReminders] = useState(true);

  // Instant Save to Master state
  const [isSavingToMaster, setIsSavingToMaster] = useState(false);
  const [saveToMasterMessage, setSaveToMasterMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Item Rows State with unique IDs
  const [items, setItems] = useState<ItemRow[]>([
    { id: 'item_initial_1', itemName: '', quantity: '1', mrp: '', discount: '0' },
  ]);
  const [activeRowIndex, setActiveRowIndex] = useState(0);

  // UI state
  const [showConfirmModal, setShowConfirmModal] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Scanner Modal state (supports Dual 2-in-1 Name & MRP, Name-only, and MRP-only modes)
  const [scannerModal, setScannerModal] = useState<{ isOpen: boolean; itemIndex: number; mode: ScannerMode }>({
    isOpen: false,
    itemIndex: 0,
    mode: 'all',
  });

  const handleOpenScanner = (index: number, mode: ScannerMode = 'all') => {
    setScannerModal({ isOpen: true, itemIndex: index, mode });
  };

  const handleScannedValue = (scannedValue: string, scannedMode: ScannerMode) => {
    const targetIndex = scannerModal.itemIndex;
    if (targetIndex >= 0 && targetIndex < items.length) {
      const targetId = items[targetIndex].id;

      if (scannedMode === 'name') {
        handleItemChange(targetId, 'itemName', scannedValue);
      } else if (scannedMode === 'mrp') {
        handleItemChange(targetId, 'mrp', scannedValue);
      }

      // Auto-move cursor / focus to Quantity input box of this item row
      setTimeout(() => {
        const qtyInput = document.getElementById(`qty-input-${targetIndex}`) as HTMLInputElement | null;
        if (qtyInput) {
          qtyInput.focus();
          qtyInput.select();
        }
      }, 150);
    }
    setScannerModal((prev) => ({ ...prev, isOpen: false }));
  };

  const handleSelectBothValues = (brandName: string, mrp: string, scannedBillNumber?: string) => {
    if (scannedBillNumber && scannedBillNumber.trim()) {
      setBillNumber(scannedBillNumber.trim());
    }
    const targetIndex = scannerModal.itemIndex;
    if (targetIndex >= 0 && targetIndex < items.length) {
      const targetId = items[targetIndex].id;

      setItems((prevItems) =>
        prevItems.map((item) => {
          if (item.id === targetId) {
            return {
              ...item,
              itemName: brandName || item.itemName,
              mrp: mrp || item.mrp,
            };
          }
          return item;
        })
      );

      // Auto-move cursor / focus to Quantity input box of this item row
      setTimeout(() => {
        const qtyInput = document.getElementById(`qty-input-${targetIndex}`) as HTMLInputElement | null;
        if (qtyInput) {
          qtyInput.focus();
          qtyInput.select();
        }
      }, 150);
    }
    setScannerModal((prev) => ({ ...prev, isOpen: false }));
  };

  // Close dropdown on outside click
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (
        customerDropdownRef.current &&
        !customerDropdownRef.current.contains(event.target as Node)
      ) {
        setIsCustomerDropdownOpen(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Fetch saved customers list
  const fetchSavedCustomers = useCallback(async () => {
    try {
      setIsLoadingCustomers(true);
      const res = await fetch(`/api/customers?t=${Date.now()}`, { cache: 'no-store' });
      const data = await res.json();
      if (data?.customers) {
        setSavedCustomers(data.customers);
      }
    } catch (err) {
      console.error('Failed to load saved customers:', err);
    } finally {
      setIsLoadingCustomers(false);
    }
  }, []);

  useEffect(() => {
    fetchSavedCustomers();
  }, [fetchSavedCustomers]);

  // Auto-populate from URL query params if user clicked "+ Bill" from customer master
  useEffect(() => {
    const paramName = searchParams.get('name');
    const paramPhone = searchParams.get('phone');
    const paramId = searchParams.get('customerId');
    if (paramName && !customerName) {
      setCustomerName(paramName);
      setCustomerSearchQuery(paramName);
    }
    if (paramPhone && !whatsappNumber) setWhatsappNumber(paramPhone);
    if (paramId) setSelectedCustomerId(paramId);
  }, [searchParams, customerName, whatsappNumber]);

  // Filter saved customers based on search query
  const filteredCustomers = useMemo(() => {
    const q = customerSearchQuery.trim().toLowerCase();
    if (!q) return savedCustomers;
    return savedCustomers.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.whatsapp_number.includes(q)
    );
  }, [savedCustomers, customerSearchQuery]);

  // Select customer from searchable dropdown
  const handleSelectCustomer = (customer: { id: string; name: string; whatsapp_number: string; outstanding_balance?: number }) => {
    setSelectedCustomerId(customer.id);
    setCustomerName(customer.name);
    setWhatsappNumber(customer.whatsapp_number);
    setCustomerSearchQuery(customer.name);
    setIsCustomerDropdownOpen(false);
    setSaveToMasterMessage(null);
  };

  // Clear customer selection
  const handleClearCustomerSelection = () => {
    setSelectedCustomerId('');
    setCustomerName('');
    setWhatsappNumber('');
    setCustomerSearchQuery('');
    setIsCustomerDropdownOpen(false);
    setSaveToMasterMessage(null);
  };

  // Check if current name/phone matches an existing customer
  const matchedCustomer = useMemo(() => {
    if (!whatsappNumber.trim()) return null;
    const cleanCurrent = normalizeWhatsAppNumber(whatsappNumber);
    return savedCustomers.find(
      (c) => normalizeWhatsAppNumber(c.whatsapp_number) === cleanCurrent
    );
  }, [whatsappNumber, savedCustomers]);

  // Instant Save to Master handler
  const handleSaveToMasterNow = async () => {
    if (!customerName.trim()) {
      setSaveToMasterMessage({ type: 'error', text: 'Please enter customer name first' });
      return;
    }
    if (!isValidWhatsAppNumber(whatsappNumber)) {
      setSaveToMasterMessage({ type: 'error', text: 'Please enter a valid 10-digit WhatsApp number' });
      return;
    }

    setIsSavingToMaster(true);
    setSaveToMasterMessage(null);

    try {
      const res = await fetch('/api/customers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: customerName.trim(),
          whatsapp_number: whatsappNumber.trim(),
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error || 'Failed to save customer');
      }

      setSaveToMasterMessage({
        type: 'success',
        text: `✓ "${customerName.trim()}" saved to Customer Master!`,
      });

      // Refresh customers and select the new customer
      await fetchSavedCustomers();
      if (data?.customer?.id) {
        setSelectedCustomerId(data.customer.id);
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to save customer';
      setSaveToMasterMessage({ type: 'error', text: msg });
    } finally {
      setIsSavingToMaster(false);
    }
  };

  // Voice Assistant auto-save new customer handler
  const handleSaveNewCustomerFromVoice = async (name: string, phone: string) => {
    if (!name.trim() || !isValidWhatsAppNumber(phone)) return false;
    setIsSavingToMaster(true);
    try {
      const res = await fetch('/api/customers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: name.trim(),
          whatsapp_number: phone.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || 'Failed to save customer');
      setSaveToMasterMessage({
        type: 'success',
        text: `✓ "${name.trim()}" saved to Customer Master!`,
      });
      await fetchSavedCustomers();
      if (data?.customer?.id) {
        setSelectedCustomerId(data.customer.id);
      }
      return true;
    } catch (err: unknown) {
      console.warn('Voice save customer error:', err);
      return false;
    } finally {
      setIsSavingToMaster(false);
    }
  };

  // Fetch saved settings for branding
  useEffect(() => {
    fetch('/api/settings?t=' + Date.now(), { cache: 'no-store' })
      .then((res) => res.json())
      .then((data) => {
        if (data?.settings) {
          if (data.settings.pharmacy_name) {
            setPharmacyName(data.settings.pharmacy_name);
          }
          if (data.settings.upi_id) {
            setUpiId(data.settings.upi_id);
          }
          if (data.settings.payment_qr_url) {
            setPaymentQrUrl(data.settings.payment_qr_url);
          }
        }
      })
      .catch((err) => console.error('Failed to load settings in new purchase page:', err));

    // Auto-fetch continuous ascending series bill number
    fetch('/api/purchases/next-bill-number?t=' + Date.now(), { cache: 'no-store' })
      .then((res) => res.json())
      .then((data) => {
        if (data?.nextBillNumber) {
          setBillNumber(data.nextBillNumber);
        }
      })
      .catch((err) => console.warn('Failed to load next bill number:', err));
  }, []);

  // Real-time calculation engine with Round-off
  const calculation = useMemo(() => {
    const formatted = items.map((it) => ({
      item_name: it.itemName,
      quantity: Number(it.quantity) || 0,
      mrp: Number(it.mrp) || 0,
      discount_percent: Number(it.discount) || 0,
    }));
    return calculatePurchaseSummary(formatted);
  }, [items]);

  // Item row handlers with unique IDs
  const handleAddItem = (e?: React.MouseEvent) => {
    if (e) {
      e.preventDefault();
      e.stopPropagation();
    }
    const newId = 'item_' + Date.now() + '_' + Math.random().toString(36).substring(2, 7);
    setItems((prev) => [
      ...prev,
      { id: newId, itemName: '', quantity: '1', mrp: '', discount: '0' },
    ]);
  };

  const handleRemoveItem = (idToRemove: string, e?: React.MouseEvent) => {
    if (e) {
      e.preventDefault();
      e.stopPropagation();
    }
    if (items.length <= 1) return;
    setItems((prev) => prev.filter((it) => it.id !== idToRemove));
  };

  const handleItemChange = (id: string, field: keyof Omit<ItemRow, 'id'>, value: string) => {
    setItems((prev) =>
      prev.map((it) => (it.id === id ? { ...it, [field]: value } : it))
    );
  };

  // Validate before showing confirmation modal
  const handleOpenProcessModal = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (!customerName.trim()) {
      setFormError('Please enter customer name.');
      return;
    }

    if (!isValidWhatsAppNumber(whatsappNumber)) {
      setFormError('Please enter a valid WhatsApp number (e.g. 9876543210 or +919876543210).');
      return;
    }

    // Check items
    const validItems = items.filter((it) => it.itemName.trim() && Number(it.mrp) > 0);
    if (validItems.length === 0) {
      setFormError('Please add at least one item with a valid name and MRP.');
      return;
    }

    // Check discount percentage validity (0% to 100%)
    for (const it of items) {
      const discPercent = Number(it.discount) || 0;
      if (discPercent < 0 || discPercent > 100) {
        setFormError(`Discount percentage on "${it.itemName || 'item'}" must be between 0% and 100%.`);
        return;
      }
    }

    setShowConfirmModal(true);
  };

  // Submit purchase to backend API
  const handleProcessPurchase = async () => {
    setIsProcessing(true);
    setFormError(null);

    try {
      const payload = {
        bill_number: billNumber.trim() || undefined,
        customer_name: customerName.trim(),
        whatsapp_number: whatsappNumber.trim(),
        // Never let the server send text-only bill summary; client sends A5 bill image + caption on the bill page
        send_whatsapp: false,
        reminders_enabled: enableReminders,
        items: items
          .filter((it) => it.itemName.trim())
          .map((it) => ({
            item_name: it.itemName.trim(),
            quantity: Math.max(1, Number(it.quantity) || 1),
            mrp: Math.max(0, Number(it.mrp) || 0),
            discount: Math.min(100, Math.max(0, Number(it.discount) || 0)),
          })),
      };

      const res = await fetch('/api/purchases', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      const data = await res.json();

      if (!res.ok) {
        throw new Error(data?.error || 'Failed to process purchase.');
      }

      setShowConfirmModal(false);
      const nextQuery = sendWhatsApp ? 'created=true&autoSendBill=true' : 'created=true';
      router.push(`/purchases/${data.purchaseId}?${nextQuery}`);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'An error occurred while creating purchase.';
      setFormError(msg);
      throw err;
    } finally {
      setIsProcessing(false);
    }
  };

  // Process purchase triggered directly by conversational voice assistant ("Yes" / "ஆம்")
  const handleProcessPurchaseFromVoice = async (): Promise<{ success: boolean; error?: string }> => {
    setFormError(null);
    if (!customerName.trim()) {
      const err = 'Customer name is missing. Please enter or speak customer name.';
      setFormError(err);
      return { success: false, error: err };
    }
    if (!isValidWhatsAppNumber(whatsappNumber)) {
      const err = 'Please enter a valid 10-digit WhatsApp number (e.g. 9876543210).';
      setFormError(err);
      return { success: false, error: err };
    }
    const validItems = items.filter((it) => it.itemName.trim() && Number(it.mrp) > 0);
    if (validItems.length === 0) {
      const err = 'Please add at least one item with a valid name and MRP.';
      setFormError(err);
      return { success: false, error: err };
    }
    try {
      await handleProcessPurchase();
      return { success: true };
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Failed to process purchase';
      setFormError(msg);
      return { success: false, error: msg };
    }
  };

  return (
    <div className="space-y-8 animate-in fade-in duration-300">
      {/* Page Title */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-black text-slate-900 tracking-tight">
            Record New Sale
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
            Enter sale items, auto-calculate summary, and send WhatsApp bill reminder.
          </p>
        </div>
      </div>

      {formError && (
        <div className="p-4 bg-rose-50 border border-rose-200 rounded-2xl text-rose-700 text-xs flex items-start gap-2.5 animate-in fade-in">
          <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5" />
          <span className="font-semibold">{formError}</span>
        </div>
      )}

      {/* Grid: 2 Columns on desktop (Form on left, Live Purchase Summary Preview on right) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
        {/* Left Column: Purchase Entry Form */}
        <div className="lg:col-span-7 space-y-6">
          <form onSubmit={handleOpenProcessModal} className="space-y-6">
            {/* 1. Customer Section */}
            <div className="bg-white p-5 sm:p-6 rounded-2xl border border-slate-200 shadow-sm space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold text-slate-900 uppercase tracking-wider flex items-center gap-2">
                  <User className="w-4 h-4 text-emerald-600" />
                  Customer & Bill Details
                </h2>
              </div>

              {/* Bill Number Input */}
              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase mb-1 flex items-center justify-between">
                  <span>Bill / Invoice No.</span>
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        const res = await fetch('/api/purchases/next-bill-number?t=' + Date.now());
                        const data = await res.json();
                        if (data?.nextBillNumber) setBillNumber(data.nextBillNumber);
                      } catch {
                        setBillNumber('BILL-0001');
                      }
                    }}
                    className="text-[10px] text-emerald-600 hover:text-emerald-700 font-bold hover:underline"
                    title="Fetch next continuous sequential series number"
                  >
                    ↺ Next Series No
                  </button>
                </label>
                <div className="relative">
                  <input
                    type="text"
                    placeholder="e.g. BILL-0001"
                    value={billNumber}
                    onChange={(e) => setBillNumber(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-mono font-bold rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-emerald-500 bg-white text-slate-900"
                  />
                </div>
              </div>

              {/* Searchable Unified Customer Combobox */}
              <CustomerSearchDropdown
                selectedCustomerName={customerName}
                selectedPhone={whatsappNumber}
                onChangeCustomer={({ name, phone, id }) => {
                  setCustomerName(name);
                  if (phone) {
                    setWhatsappNumber(phone);
                  }
                  if (id) {
                    setSelectedCustomerId(id);
                  }
                  setSaveToMasterMessage(null);
                }}
                label="Customer (Search Saved or Type New)"
                placeholder="Type name or phone to search registered customers..."
              />

              {/* WhatsApp Number Input */}
              <div className="pt-1">
                <label className="block text-xs font-bold text-slate-700 uppercase mb-1 flex items-center justify-between">
                  <span>WhatsApp Number *</span>
                  <span className="text-[10px] text-slate-400 font-normal">10-digit mobile</span>
                </label>
                <div className="relative">
                  <input
                    type="tel"
                    required
                    placeholder="e.g. 9876543210"
                    value={whatsappNumber}
                    onChange={(e) => {
                      setWhatsappNumber(e.target.value);
                      setSaveToMasterMessage(null);
                    }}
                    className="w-full pl-3 pr-3 py-2.5 text-xs font-semibold rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-emerald-500 bg-white text-slate-900 shadow-2xs font-mono"
                  />
                </div>
                <span className="text-[11px] text-slate-400 mt-1 block font-mono">
                  Normalized: {whatsappNumber ? normalizeWhatsAppNumber(whatsappNumber) : '+91...'}
                </span>
              </div>

              {/* New Customer Detected Prompt & Save Button */}
              {!matchedCustomer && customerName.trim() && whatsappNumber.trim() && (
                <div className="p-3.5 bg-blue-50/70 border border-blue-200 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-3 animate-in fade-in">
                  <div className="flex items-start gap-2 text-xs text-blue-900">
                    <UserPlus className="w-4 h-4 text-blue-600 flex-shrink-0 mt-0.5" />
                    <div>
                      <span className="font-bold">New Customer: </span>
                      <span className="text-slate-700">
                        &quot;{customerName.trim()}&quot; is not saved in Customer Master.
                      </span>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={handleSaveToMasterNow}
                    disabled={isSavingToMaster}
                    className="inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 bg-blue-600 hover:bg-blue-700 active:bg-blue-800 text-white rounded-lg text-xs font-bold shadow-sm transition-all disabled:opacity-60 whitespace-nowrap"
                  >
                    {isSavingToMaster ? (
                      <span>Saving...</span>
                    ) : (
                      <>
                        <BookmarkPlus className="w-3.5 h-3.5" />
                        <span>Save to Master Now</span>
                      </>
                    )}
                  </button>
                </div>
              )}

              {/* Save Feedback Banner */}
              {saveToMasterMessage && (
                <div
                  className={`p-3 rounded-xl text-xs flex items-center gap-2 border animate-in fade-in ${
                    saveToMasterMessage.type === 'success'
                      ? 'bg-emerald-50 text-emerald-800 border-emerald-200 font-semibold'
                      : 'bg-rose-50 text-rose-700 border-rose-200'
                  }`}
                >
                  {saveToMasterMessage.type === 'success' ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 flex-shrink-0" />
                  ) : (
                    <AlertCircle className="w-4 h-4 text-rose-600 flex-shrink-0" />
                  )}
                  <span>{saveToMasterMessage.text}</span>
                </div>
              )}
            </div>

            {/* 2. Sale Items Section */}
            <div className="bg-white p-5 sm:p-6 rounded-2xl border border-slate-200 shadow-sm space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold text-slate-900 uppercase tracking-wider flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-emerald-600" />
                  Sale Items ({items.length})
                </h2>

                <button
                  type="button"
                  onClick={handleAddItem}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 active:bg-emerald-800 text-white rounded-lg text-xs font-bold transition-all shadow-sm"
                >
                  <Plus className="w-4 h-4" />
                  <span>Add Item</span>
                </button>
              </div>

              {/* Hands-Free Voice Billing Assistant */}
              <VoiceBillingBar
                items={items}
                activeRowIndex={activeRowIndex}
                setActiveRowIndex={setActiveRowIndex}
                onUpdateField={handleItemChange}
                onAddRow={handleAddItem}
                customerName={customerName}
                whatsappNumber={whatsappNumber}
                savedCustomers={savedCustomers}
                onSelectCustomer={handleSelectCustomer}
                onSetCustomerName={(name: string) => {
                  setCustomerName(name);
                  setCustomerSearchQuery(name);
                }}
                onSetWhatsappNumber={(phone: string) => {
                  setWhatsappNumber(phone);
                }}
                onSaveNewCustomer={handleSaveNewCustomerFromVoice}
                totalAmountPayable={calculation.amount_payable}
                onConfirmProcess={handleProcessPurchaseFromVoice}
              />

              {/* Items List */}
              <div className="space-y-3">
                {items.map((item, index) => {
                  const qty = Math.max(0, Number(item.quantity) || 0);
                  const mrp = Math.max(0, Number(item.mrp) || 0);
                  const discPercent = Math.min(100, Math.max(0, Number(item.discount) || 0));
                  const itemGross = qty * mrp;
                  const itemDiscountAmt = Math.round((itemGross * (discPercent / 100)) * 100) / 100;
                  const itemNet = Math.max(0, itemGross - itemDiscountAmt);
                  const isActiveVoiceRow = index === activeRowIndex;

                  return (
                    <div
                      key={item.id}
                      onClick={() => setActiveRowIndex(index)}
                      className={`p-3 sm:p-4 rounded-xl border transition-all ${
                        isActiveVoiceRow
                          ? 'border-emerald-400 bg-emerald-50/20 shadow-xs ring-2 ring-emerald-500/20'
                          : 'border-slate-200 bg-slate-50/50 hover:border-slate-300'
                      } space-y-3`}
                    >
                      <div className="grid grid-cols-12 gap-3 items-center">
                        {/* Item Name */}
                        <div className="col-span-12 sm:col-span-4">
                          <div className="flex items-center justify-between mb-1">
                            <label className="block text-[11px] font-semibold text-slate-600">
                              Item Name #{index + 1}
                            </label>
                            <button
                              type="button"
                              onClick={() => handleOpenScanner(index, 'name')}
                              className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-bold text-emerald-800 bg-emerald-100/90 hover:bg-emerald-200 active:bg-emerald-300 border border-emerald-300 rounded-md shadow-2xs transition-all cursor-pointer"
                              title="Auto-scan tablet/medicine name with camera"
                            >
                              <Camera className="w-3 h-3 text-emerald-700" />
                              <span>Scan Name</span>
                            </button>
                          </div>
                          <input
                            type="text"
                            required
                            placeholder="e.g. Paracetamol 500mg"
                            value={item.itemName}
                            onChange={(e) => handleItemChange(item.id, 'itemName', e.target.value)}
                            className="w-full px-3 py-1.5 text-sm rounded-lg border border-slate-200 focus:outline-none focus:ring-2 focus:ring-emerald-500 bg-white"
                          />
                        </div>

                        {/* Quantity (Manual) */}
                        <div className="col-span-4 sm:col-span-2">
                          <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                            Qty
                          </label>
                          <input
                            id={`qty-input-${index}`}
                            type="number"
                            min="1"
                            step="1"
                            required
                            value={item.quantity}
                            onChange={(e) => handleItemChange(item.id, 'quantity', e.target.value)}
                            className="w-full px-2.5 py-1.5 text-sm rounded-lg border border-slate-200 focus:outline-none focus:ring-2 focus:ring-emerald-500 bg-white text-center font-semibold"
                          />
                        </div>

                        {/* MRP */}
                        <div className="col-span-4 sm:col-span-3">
                          <div className="flex items-center justify-between mb-1">
                            <label className="block text-[11px] font-semibold text-slate-600">
                              MRP (₹)
                            </label>
                            <button
                              type="button"
                              onClick={() => handleOpenScanner(index, 'mrp')}
                              className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-bold text-sky-800 bg-sky-100/90 hover:bg-sky-200 active:bg-sky-300 border border-sky-300 rounded-md shadow-2xs transition-all cursor-pointer"
                              title="Auto-scan MRP price from tablet strip"
                            >
                              <ScanLine className="w-3 h-3 text-sky-700" />
                              <span>Scan MRP</span>
                            </button>
                          </div>
                          <input
                            type="number"
                            min="0"
                            step="0.01"
                            required
                            placeholder="100.00"
                            value={item.mrp}
                            onChange={(e) => handleItemChange(item.id, 'mrp', e.target.value)}
                            className="w-full px-2.5 py-1.5 text-sm rounded-lg border border-slate-200 focus:outline-none focus:ring-2 focus:ring-emerald-500 bg-white text-right font-semibold"
                          />
                        </div>

                        {/* Discount (%) with Dropdown Presets (10%, 15%, 20%) & Manual Input */}
                        <div className="col-span-4 sm:col-span-2">
                          <div className="flex items-center justify-between mb-1">
                            <label className="block text-[11px] font-semibold text-slate-600 flex items-center gap-0.5">
                              <span>Disc</span>
                              <span className="text-rose-600 font-bold">(%)</span>
                            </label>
                            <select
                              value={['0', '10', '15', '20'].includes(String(item.discount)) ? String(item.discount) : 'custom'}
                              onChange={(e) => {
                                if (e.target.value !== 'custom') {
                                  handleItemChange(item.id, 'discount', e.target.value);
                                }
                              }}
                              className="text-[10px] font-bold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded px-1 py-0.5 cursor-pointer focus:outline-none"
                              title="Choose quick preset: 10%, 15%, 20% or type manually"
                            >
                              <option value="custom">Custom</option>
                              <option value="0">0%</option>
                              <option value="10">10%</option>
                              <option value="15">15%</option>
                              <option value="20">20%</option>
                            </select>
                          </div>
                          <div className="relative">
                            <input
                              type="number"
                              min="0"
                              max="100"
                              step="0.1"
                              placeholder="0"
                              value={item.discount}
                              onChange={(e) => handleItemChange(item.id, 'discount', e.target.value)}
                              className="w-full pl-2 pr-6 py-1.5 text-sm rounded-lg border border-slate-200 focus:outline-none focus:ring-2 focus:ring-emerald-500 bg-white text-right text-rose-600 font-semibold"
                            />
                            <span className="absolute right-2 top-1/2 -translate-y-1/2 text-xs text-rose-500 font-bold pointer-events-none">
                              %
                            </span>
                          </div>
                        </div>

                        {/* Remove Action */}
                        <div className="col-span-12 sm:col-span-1 flex justify-end">
                          <button
                            type="button"
                            disabled={items.length <= 1}
                            onClick={(e) => handleRemoveItem(item.id, e)}
                            className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg disabled:opacity-30 transition-colors"
                            title="Remove Item"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>

                      {/* Row calculated subtotal */}
                      <div className="flex justify-between items-center text-xs text-slate-500 pt-2 border-t border-slate-200/60">
                        <span>Gross: {formatINR(itemGross)}</span>
                        {discPercent > 0 && (
                          <span className="text-rose-600 font-medium">
                            Discount ({discPercent}%): -{formatINR(itemDiscountAmt)}
                          </span>
                        )}
                        <span className="font-bold text-slate-800">
                          Net: {formatINR(itemNet)}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Bottom Add Row Button */}
              <div className="pt-2">
                <button
                  type="button"
                  onClick={handleAddItem}
                  className="w-full py-2.5 border-2 border-dashed border-emerald-300 hover:border-emerald-500 hover:bg-emerald-50/50 text-emerald-700 font-bold text-xs rounded-xl flex items-center justify-center gap-1.5 transition-all"
                >
                  <Plus className="w-4 h-4" />
                  <span>+ Add Another Item Row</span>
                </button>
              </div>
            </div>

            {/* 3. Delivery Option & Process CTA */}
            <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm space-y-4">
              <div className="space-y-3">
                <label className="flex items-start gap-3 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={sendWhatsApp}
                    onChange={(e) => setSendWhatsApp(e.target.checked)}
                    className="w-4 h-4 mt-0.5 text-emerald-600 rounded border-slate-300 focus:ring-emerald-500"
                  />
                  <div>
                    <span className="text-xs font-semibold text-slate-800 block">
                      Send Bill Image + Summary via WhatsApp upon confirmation
                    </span>
                    <span className="text-[11px] text-slate-400 block">
                      Always sends the A5 bill image with text caption automatically (never text-only).
                    </span>
                  </div>
                </label>

                <label className="flex items-start gap-3 cursor-pointer pt-2.5 border-t border-slate-100">
                  <input
                    type="checkbox"
                    checked={enableReminders}
                    onChange={(e) => setEnableReminders(e.target.checked)}
                    className="w-4 h-4 mt-0.5 text-emerald-600 rounded border-slate-300 focus:ring-emerald-500"
                  />
                  <div>
                    <span className="text-xs font-semibold text-slate-800 block">
                      Enable Payment Reminder Notifications for this bill
                    </span>
                    <span className="text-[11px] text-slate-400 block">
                      Enabled by default. Uncheck to disable daily &amp; bulk payment reminders for this bill.
                    </span>
                  </div>
                </label>
              </div>

              <button
                type="submit"
                className="w-full flex items-center justify-center gap-2 py-3.5 px-6 rounded-xl text-base font-extrabold text-white bg-emerald-600 hover:bg-emerald-700 active:bg-emerald-800 shadow-lg shadow-emerald-600/30 transition-all transform hover:-translate-y-0.5"
              >
                <Sparkles className="w-5 h-5" />
                <span>PROCESS SALE ({formatINR(calculation.amount_payable)})</span>
              </button>
            </div>
          </form>
        </div>

        {/* Right Column: Live Colorful Purchase Summary Card Preview */}
        <div className="lg:col-span-5 space-y-4">
          <div className="sticky top-20">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">
                Live Preview
              </span>
              <span className="text-[11px] text-emerald-600 font-semibold bg-emerald-50 px-2 py-0.5 rounded-full">
                Auto-calculated
              </span>
            </div>

            <PurchaseSummaryCard
              pharmacyName={pharmacyName}
              billNumber={billNumber}
              customerName={customerName || 'Customer'}
              whatsappNumber={whatsappNumber ? normalizeWhatsAppNumber(whatsappNumber) : ''}
              purchaseDate={new Date()}
              items={calculation.items.map((i) => ({
                itemName: i.item_name,
                quantity: i.quantity,
                mrp: i.mrp,
                discount_percent: i.discount_percent,
                discount_amount: i.discount_amount,
                grossAmount: i.gross_amount,
                netAmount: i.net_amount,
              }))}
              grossTotal={calculation.gross_total}
              totalDiscount={calculation.total_discount}
              roundOff={calculation.round_off}
              amountPayable={calculation.amount_payable}
              paymentStatus="PENDING"
              previousBalance={Number(matchedCustomer?.outstanding_balance || 0)}
              cumulativeTotal={Number(matchedCustomer?.outstanding_balance || 0) + calculation.amount_payable}
              upiId={upiId}
              paymentQrUrl={paymentQrUrl}
              showPrintButton={true}
            />
          </div>
        </div>
      </div>

      {/* Process Purchase Confirmation Modal */}
      <ProcessPurchaseModal
        isOpen={showConfirmModal}
        onClose={() => setShowConfirmModal(false)}
        onConfirm={handleProcessPurchase}
        customerName={customerName || 'Customer'}
        whatsappNumber={normalizeWhatsAppNumber(whatsappNumber)}
        amountPayable={calculation.amount_payable}
        previousBalance={Number(matchedCustomer?.outstanding_balance || 0)}
        cumulativeTotal={Number(matchedCustomer?.outstanding_balance || 0) + calculation.amount_payable}
        sendWhatsApp={sendWhatsApp}
        enableReminders={enableReminders}
        isProcessing={isProcessing}
        errorMessage={formError}
      />

      {/* Medicine / Tablet Name & MRP Camera Scanner Modal */}
      <MedicineNameScannerModal
        isOpen={scannerModal.isOpen}
        onClose={() => setScannerModal((prev) => ({ ...prev, isOpen: false }))}
        onSelectScannedValue={handleScannedValue}
        onSelectBothValues={handleSelectBothValues}
        itemIndex={scannerModal.itemIndex}
        initialMode={scannerModal.mode}
      />
    </div>
  );
}

export default function NewPurchasePage() {
  return (
    <React.Suspense
      fallback={
        <div className="py-24 text-center text-slate-400 text-sm flex flex-col items-center justify-center gap-2">
          <div className="w-8 h-8 border-3 border-emerald-500/20 border-t-emerald-600 rounded-full animate-spin" />
          <span>Loading purchase form...</span>
        </div>
      }
    >
      <NewPurchaseContent />
    </React.Suspense>
  );
}
