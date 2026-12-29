'use client';

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import Link from 'next/link';
import {
  Users,
  Sun,
  MessageSquareHeart,
  Plus,
  Search,
  RefreshCw,
  Trash2,
  Upload,
  Send,
  CheckCircle2,
  XCircle,
  Clock,
  Sparkles,
  Image as ImageIcon,
  Save,
  UserPlus,
  AlertCircle,
  Download,
  ShieldCheck,
  Bell,
} from 'lucide-react';
import { formatINR } from '@/lib/calculations';

type ContactGroup = 'REGULAR' | 'CREDIT' | 'VIP' | 'FAMILY';

interface ContactEntry {
  id: string;
  name: string;
  whatsapp_number: string;
  group: ContactGroup;
  send_morning_greeting: boolean;
  last_greeted_date?: string | null;
  notes?: string | null;
}

interface GreetingsConfig {
  enabled: boolean;
  daily_cap: number;
  delay_min_seconds: number;
  delay_max_seconds: number;
  poster_image: string | null;
  custom_footer: string;
  owner_whatsapp_number: string;
  quote_offset: number;
  last_run_date?: string | null;
  last_run_count?: number;
}

interface PaymentReplyRecord {
  id: string;
  phone: string;
  customer_id?: string | null;
  customer_name: string;
  reply_type: 'ALREADY_PAID' | 'WILL_PAY' | 'SCREENSHOT_RECEIVED';
  message_text?: string | null;
  total_pending_due?: number;
  has_screenshot?: boolean;
  created_at: string;
}

export default function ContactsAndGreetingsPage() {
  const [activeTab, setActiveTab] = useState<'contacts' | 'greetings' | 'replies'>('contacts');
  const [contacts, setContacts] = useState<ContactEntry[]>([]);
  const [stats, setStats] = useState({ total: 0, greetingEnabled: 0, credit: 0, vip: 0, regular: 0, family: 0 });
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [groupFilter, setGroupFilter] = useState<string>('ALL');

  // Add contact form
  const [showAddForm, setShowAddForm] = useState(false);
  const [newName, setNewName] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [newGroup, setNewGroup] = useState<ContactGroup>('REGULAR');
  const [newNotes, setNewNotes] = useState('');

  // Bulk import
  const [showImport, setShowImport] = useState(false);
  const [importText, setImportText] = useState('');
  const [syncing, setSyncing] = useState(false);

  // Greetings config
  const [config, setConfig] = useState<GreetingsConfig | null>(null);
  const [todayQuote, setTodayQuote] = useState('');
  const [previewCaption, setPreviewCaption] = useState('');
  const [totalQuotes, setTotalQuotes] = useState(35);
  const [savingConfig, setSavingConfig] = useState(false);
  const [sendingTest, setSendingTest] = useState(false);
  const [sendingBatch, setSendingBatch] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Customer replies
  const [replies, setReplies] = useState<PaymentReplyRecord[]>([]);
  const [loadingReplies, setLoadingReplies] = useState(false);

  // Toast
  const [toast, setToast] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const showToast = (type: 'success' | 'error', text: string) => {
    setToast({ type, text });
    setTimeout(() => setToast(null), 5000);
  };

  const loadContacts = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/contacts', { cache: 'no-store' });
      const data = await res.json();
      if (data?.contacts) setContacts(data.contacts);
      if (data?.stats) setStats(data.stats);
    } catch {
      showToast('error', 'Failed to load contacts');
    } finally {
      setLoading(false);
    }
  }, []);

  const loadGreetings = useCallback(async () => {
    try {
      const res = await fetch('/api/greetings/config', { cache: 'no-store' });
      const data = await res.json();
      if (data?.config) setConfig(data.config);
      if (data?.todayQuote?.quote) setTodayQuote(data.todayQuote.quote);
      if (data?.previewCaption) setPreviewCaption(data.previewCaption);
      if (data?.totalQuotes) setTotalQuotes(data.totalQuotes);
    } catch {
      showToast('error', 'Failed to load greetings config');
    }
  }, []);

  const loadReplies = useCallback(async () => {
    setLoadingReplies(true);
    try {
      const res = await fetch('/api/whatsapp/incoming-event', { cache: 'no-store' });
      const data = await res.json();
      if (data?.replies) setReplies(data.replies);
    } catch {
      showToast('error', 'Failed to load replies');
    } finally {
      setLoadingReplies(false);
    }
  }, []);

  useEffect(() => {
    loadContacts();
    loadGreetings();
    loadReplies();
  }, [loadContacts, loadGreetings, loadReplies]);

  const filteredContacts = useMemo(() => {
    return contacts.filter((c) => {
      if (groupFilter !== 'ALL' && c.group !== groupFilter) return false;
      if (search.trim()) {
        const q = search.toLowerCase();
        return (
          c.name.toLowerCase().includes(q) ||
          c.whatsapp_number.includes(q) ||
          (c.notes || '').toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [contacts, groupFilter, search]);

  const handleAddContact = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await fetch('/api/contacts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: newName,
          phone: newPhone,
          group: newGroup,
          notes: newNotes,
          send_morning_greeting: true,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to add contact');
      setNewName('');
      setNewPhone('');
      setNewNotes('');
      setShowAddForm(false);
      showToast('success', 'Contact added successfully!');
      loadContacts();
    } catch (err: unknown) {
      showToast('error', err instanceof Error ? err.message : 'Failed to add contact');
    }
  };

  const handleSyncFromBilling = async () => {
    setSyncing(true);
    try {
      const res = await fetch('/api/contacts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'syncFromCustomers' }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Sync failed');
      showToast('success', `Synced! Added ${data.added} new contacts (${data.skipped} already existed).`);
      loadContacts();
    } catch (err: unknown) {
      showToast('error', err instanceof Error ? err.message : 'Sync failed');
    } finally {
      setSyncing(false);
    }
  };

  const handleBulkImport = async () => {
    const lines = importText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    const parsed = lines
      .map((line) => {
        const parts = line.split(/[,\t|]/).map((p) => p.trim());
        if (parts.length < 2) return null;
        return { name: parts[0], phone: parts[1], group: parts[2] || 'REGULAR' };
      })
      .filter(Boolean);

    if (parsed.length === 0) {
      showToast('error', 'Format: Name, PhoneNumber (one per line)');
      return;
    }

    try {
      const res = await fetch('/api/contacts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ contacts: parsed }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Import failed');
      setImportText('');
      setShowImport(false);
      showToast('success', `Imported ${data.added} added, ${data.updated} updated, ${data.skipped} skipped.`);
      loadContacts();
    } catch (err: unknown) {
      showToast('error', err instanceof Error ? err.message : 'Import failed');
    }
  };

  const toggleGreeting = async (contact: ContactEntry) => {
    try {
      const res = await fetch(`/api/contacts/${contact.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ send_morning_greeting: !contact.send_morning_greeting }),
      });
      if (!res.ok) throw new Error('Update failed');
      setContacts((prev) =>
        prev.map((c) =>
          c.id === contact.id ? { ...c, send_morning_greeting: !c.send_morning_greeting } : c
        )
      );
      setStats((s) => ({
        ...s,
        greetingEnabled: s.greetingEnabled + (contact.send_morning_greeting ? -1 : 1),
      }));
    } catch {
      showToast('error', 'Failed to update contact toggle');
    }
  };

  const deleteContact = async (contact: ContactEntry) => {
    if (!confirm(`Delete ${contact.name} from Contact Book?`)) return;
    try {
      const res = await fetch(`/api/contacts/${contact.id}`, { method: 'DELETE' });
      if (!res.ok) throw new Error('Delete failed');
      showToast('success', `Removed ${contact.name}`);
      loadContacts();
    } catch {
      showToast('error', 'Failed to delete contact');
    }
  };

  // Client-side resize + compress uploaded Brand Promotional Poster (keeps DB/bandwidth tiny!)
  const handlePosterFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const maxWidth = 960;
        const scale = img.width > maxWidth ? maxWidth / img.width : 1;
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.82);
        setConfig((prev) => (prev ? { ...prev, poster_image: dataUrl } : prev));
        showToast('success', `Poster ready (${Math.round(dataUrl.length / 1024)} KB). Click "Save Greetings Settings"!`);
      };
      img.onerror = () => {
        showToast('error', 'Could not read image file. Please select a valid JPG or PNG poster.');
      };
      img.src = String(reader.result);
    };
    reader.onerror = () => {
      showToast('error', 'Failed to load image file.');
    };
    reader.readAsDataURL(file);
  };

  const handleSaveConfig = async () => {
    if (!config) return;
    setSavingConfig(true);
    try {
      const res = await fetch('/api/greetings/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(config),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to save config');
      setConfig(data.config);
      showToast('success', 'Morning Greetings & Poster settings saved!');
      loadGreetings();
    } catch (err: unknown) {
      showToast('error', err instanceof Error ? err.message : 'Save failed');
    } finally {
      setSavingConfig(false);
    }
  };

  const handleSendTestGreeting = async () => {
    if (!config?.owner_whatsapp_number) return;
    setSendingTest(true);
    try {
      const res = await fetch('/api/cron/morning-greetings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          testPhone: config.owner_whatsapp_number,
          testName: 'Owner Test',
        }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        showToast('success', `Test Morning Greeting + Poster sent to +${config.owner_whatsapp_number}!`);
      } else {
        showToast('error', data.error || 'Failed to send test greeting');
      }
    } catch (err: unknown) {
      showToast('error', err instanceof Error ? err.message : 'Network error');
    } finally {
      setSendingTest(false);
    }
  };

  const handleSendTodayBatch = async () => {
    if (
      !confirm(
        `Start queueing today's Morning Greetings (up to ${config?.daily_cap || 40} contacts) with 30–40s anti-ban gap between each customer?`
      )
    )
      return;
    setSendingBatch(true);
    try {
      const res = await fetch('/api/cron/morning-greetings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ manualRun: true, force: true }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        showToast(
          'success',
          data.queued > 0
            ? `Queued ${data.queued} greetings! Bot sends 1 every 30–40s (~${data.estimatedMinutes} min total).`
            : data.message || 'No pending contacts left today.'
        );
        loadContacts();
        loadGreetings();
      } else {
        showToast('error', data.error || 'Failed to queue morning greetings');
      }
    } catch (err: unknown) {
      showToast('error', err instanceof Error ? err.message : 'Network error');
    } finally {
      setSendingBatch(false);
    }
  };

  const exportCsv = () => {
    const header = 'Name,WhatsApp,Group,MorningGreeting,LastGreeted\n';
    const rows = contacts
      .map(
        (c) =>
          `"${c.name.replace(/"/g, '""')}",${c.whatsapp_number},${c.group},${
            c.send_morning_greeting ? 'YES' : 'NO'
          },${c.last_greeted_date || ''}`
      )
      .join('\n');
    const blob = new Blob([header + rows], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'revathi_contacts.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="max-w-6xl mx-auto space-y-6 pb-14 animate-in fade-in duration-300">
      {/* Toast */}
      {toast && (
        <div
          className={`fixed bottom-5 right-5 z-50 px-4 py-3 rounded-xl shadow-xl border text-xs font-bold flex items-center gap-2 ${
            toast.type === 'success'
              ? 'bg-emerald-900 text-white border-emerald-700'
              : 'bg-rose-900 text-white border-rose-700'
          }`}
        >
          {toast.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-300" />
          ) : (
            <XCircle className="w-4 h-4 text-rose-300" />
          )}
          <span>{toast.text}</span>
        </div>
      )}

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-black text-slate-900 tracking-tight flex items-center gap-2">
            <MessageSquareHeart className="w-7 h-7 text-emerald-600" />
            <span>Contact Book & Morning Greetings</span>
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 mt-1">
            Daily Tamil motivational quotes + Brand Promotional Poster at 10:00 AM with safe 30–40s anti-ban gap, plus customer payment replies.
          </p>
        </div>

        <div className="flex items-center gap-2 text-xs font-bold text-emerald-800 bg-emerald-50 border border-emerald-200 px-3.5 py-2 rounded-xl">
          <ShieldCheck className="w-4 h-4 text-emerald-600" />
          <span>30–40s Safe Gap Enabled</span>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex items-center gap-2 border-b border-slate-200 overflow-x-auto pb-0.5">
        {[
          { id: 'contacts', label: `Contact Book (${stats.total})`, icon: Users },
          { id: 'greetings', label: 'Daily Greetings & Poster', icon: Sun },
          { id: 'replies', label: `Payment Replies (${replies.length})`, icon: Bell },
        ].map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id as any)}
              className={`flex items-center gap-2 px-4 py-2.5 text-xs sm:text-sm font-bold border-b-2 transition-colors whitespace-nowrap ${
                active
                  ? 'border-emerald-600 text-emerald-700 bg-emerald-50/40 rounded-t-xl'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* TAB 1: CONTACT BOOK */}
      {activeTab === 'contacts' && (
        <div className="space-y-5">
          {/* Stats */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm">
              <span className="text-[11px] font-bold text-slate-500 uppercase">Total Contacts</span>
              <span className="text-2xl font-black text-slate-900 block mt-1">{stats.total}</span>
            </div>
            <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm">
              <span className="text-[11px] font-bold text-slate-500 uppercase">Greeting Active</span>
              <span className="text-2xl font-black text-emerald-700 block mt-1">{stats.greetingEnabled}</span>
            </div>
            <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm">
              <span className="text-[11px] font-bold text-slate-500 uppercase">Credit Customers</span>
              <span className="text-2xl font-black text-amber-600 block mt-1">{stats.credit}</span>
            </div>
            <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm">
              <span className="text-[11px] font-bold text-slate-500 uppercase">VIP / Regular</span>
              <span className="text-2xl font-black text-slate-800 block mt-1">{stats.vip + stats.regular}</span>
            </div>
          </div>

          {/* Toolbar */}
          <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <button
                onClick={() => {
                  setShowAddForm((v) => !v);
                  setShowImport(false);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-sm"
              >
                <Plus className="w-4 h-4" />
                <span>Add Contact</span>
              </button>

              <button
                onClick={handleSyncFromBilling}
                disabled={syncing}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-teal-50 hover:bg-teal-100 text-teal-800 border border-teal-200 text-xs font-bold disabled:opacity-50"
              >
                <UserPlus className={`w-4 h-4 ${syncing ? 'animate-spin' : ''}`} />
                <span>Sync Billing Customers</span>
              </button>

              <button
                onClick={() => {
                  setShowImport((v) => !v);
                  setShowAddForm(false);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold"
              >
                <Upload className="w-4 h-4" />
                <span>Bulk Import</span>
              </button>

              <button
                onClick={exportCsv}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white hover:bg-slate-50 text-slate-600 border border-slate-200 text-xs font-bold"
              >
                <Download className="w-4 h-4" />
                <span>CSV</span>
              </button>
            </div>

            <div className="flex items-center gap-2">
              <select
                value={groupFilter}
                onChange={(e) => setGroupFilter(e.target.value)}
                className="px-3 py-2 text-xs rounded-xl border border-slate-200 bg-slate-50 font-semibold"
              >
                <option value="ALL">All Groups</option>
                <option value="REGULAR">Regular</option>
                <option value="CREDIT">Credit</option>
                <option value="VIP">VIP</option>
                <option value="FAMILY">Family</option>
              </select>

              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search name / phone..."
                  className="pl-8 pr-3 py-2 text-xs rounded-xl border border-slate-200 bg-slate-50 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>
            </div>
          </div>

          {/* Add Contact Form */}
          {showAddForm && (
            <form
              onSubmit={handleAddContact}
              className="bg-emerald-50/60 p-5 rounded-2xl border border-emerald-200 grid grid-cols-1 sm:grid-cols-5 gap-3"
            >
              <input
                type="text"
                required
                placeholder="Customer Name *"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                className="px-3 py-2 text-xs rounded-xl border border-slate-200 bg-white"
              />
              <input
                type="tel"
                required
                placeholder="10-digit WhatsApp *"
                value={newPhone}
                onChange={(e) => setNewPhone(e.target.value)}
                className="px-3 py-2 text-xs rounded-xl border border-slate-200 bg-white font-mono"
              />
              <select
                value={newGroup}
                onChange={(e) => setNewGroup(e.target.value as ContactGroup)}
                className="px-3 py-2 text-xs rounded-xl border border-slate-200 bg-white"
              >
                <option value="REGULAR">Regular</option>
                <option value="CREDIT">Credit</option>
                <option value="VIP">VIP</option>
                <option value="FAMILY">Family</option>
              </select>
              <input
                type="text"
                placeholder="Notes (optional)"
                value={newNotes}
                onChange={(e) => setNewNotes(e.target.value)}
                className="px-3 py-2 text-xs rounded-xl border border-slate-200 bg-white"
              />
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold"
              >
                Save Contact
              </button>
            </form>
          )}

          {/* Bulk Import */}
          {showImport && (
            <div className="bg-slate-50 p-5 rounded-2xl border border-slate-200 space-y-3">
              <p className="text-xs font-bold text-slate-700">
                Paste contacts (one per line): <code className="bg-white px-1.5 py-0.5 rounded border">Name, PhoneNumber, Group</code>
              </p>
              <textarea
                rows={5}
                value={importText}
                onChange={(e) => setImportText(e.target.value)}
                placeholder={'Ravi, 9876543210, REGULAR\nKumar, 9500123456, VIP'}
                className="w-full px-3 py-2 text-xs font-mono rounded-xl border border-slate-200 bg-white"
              />
              <button
                onClick={handleBulkImport}
                className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold"
              >
                Import Contacts
              </button>
            </div>
          )}

          {/* List */}
          <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
            {loading ? (
              <div className="py-16 text-center text-xs text-slate-400">Loading contacts...</div>
            ) : filteredContacts.length === 0 ? (
              <div className="py-16 text-center space-y-2">
                <Users className="w-8 h-8 text-slate-300 mx-auto" />
                <p className="text-sm font-bold text-slate-600">No contacts yet</p>
                <p className="text-xs text-slate-400">
                  Click <strong>&ldquo;Sync Billing Customers&rdquo;</strong> to import all your existing customers in 1 click!
                </p>
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {filteredContacts.map((c) => (
                  <div
                    key={c.id}
                    className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50/70"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-sm text-slate-900 truncate">{c.name}</span>
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-600">
                          {c.group}
                        </span>
                      </div>
                      <div className="flex items-center gap-3 text-xs text-slate-500 mt-0.5 font-mono">
                        <span>+{c.whatsapp_number}</span>
                        {c.last_greeted_date && (
                          <span className="text-[11px] font-sans text-emerald-700">
                            Last greeted: {c.last_greeted_date}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => toggleGreeting(c)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors ${
                          c.send_morning_greeting
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100'
                            : 'bg-slate-100 text-slate-500 border-slate-200 hover:bg-slate-200'
                        }`}
                      >
                        {c.send_morning_greeting ? '☀️ Greeting ON' : 'Muted'}
                      </button>

                      <button
                        onClick={() => deleteContact(c)}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50"
                        title="Delete contact"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: MORNING GREETINGS & PROMOTIONAL POSTER */}
      {activeTab === 'greetings' && !config && (
        <div className="bg-white p-12 rounded-2xl border border-slate-200 shadow-sm text-center space-y-3">
          <Sun className="w-8 h-8 text-amber-400 mx-auto" />
          <p className="text-sm font-bold text-slate-700">Loading Greetings Settings...</p>
          <button
            onClick={loadGreetings}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Retry</span>
          </button>
        </div>
      )}

      {activeTab === 'greetings' && config && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Left: Config & Poster Upload */}
          <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm space-y-5">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h2 className="text-sm font-black uppercase tracking-wider text-slate-900 flex items-center gap-2">
                <Sun className="w-4 h-4 text-amber-500" />
                Daily Morning Greeting Settings
              </h2>
              <label className="flex items-center gap-2 text-xs font-bold cursor-pointer">
                <input
                  type="checkbox"
                  checked={config.enabled}
                  onChange={(e) => setConfig({ ...config, enabled: e.target.checked })}
                  className="w-4 h-4 text-emerald-600 rounded"
                />
                <span>{config.enabled ? 'Enabled' : 'Paused'}</span>
              </label>
            </div>

            {/* Promotional Poster Upload */}
            <div className="space-y-2">
              <label className="block text-xs font-bold text-slate-700">
                Brand Promotional Poster (Attached every morning)
              </label>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                onChange={handlePosterFileChange}
                className="hidden"
              />
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 text-xs font-bold"
                >
                  <ImageIcon className="w-4 h-4" />
                  <span>{config.poster_image ? 'Change Poster Image' : 'Upload Brand Poster'}</span>
                </button>
                {config.poster_image && (
                  <button
                    type="button"
                    onClick={() => setConfig({ ...config, poster_image: null })}
                    className="px-3 py-2 rounded-xl bg-rose-50 text-rose-700 border border-rose-200 text-xs font-bold"
                  >
                    Remove
                  </button>
                )}
              </div>
              <span className="text-[11px] text-slate-400 block">
                Auto-resized to max 960px JPEG for super-fast sending and low bandwidth.
              </span>
            </div>

            {/* Owner Alert Number */}
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Owner Alert WhatsApp Number (for Payment Screenshots & Replies)
              </label>
              <input
                type="tel"
                value={config.owner_whatsapp_number}
                onChange={(e) => setConfig({ ...config, owner_whatsapp_number: e.target.value })}
                className="w-full px-3 py-2 text-xs font-mono rounded-xl border border-slate-200"
              />
            </div>

            {/* Anti-Ban Safety Limits */}
            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">Daily Max</label>
                <input
                  type="number"
                  min={1}
                  max={100}
                  value={config.daily_cap}
                  onChange={(e) => setConfig({ ...config, daily_cap: Number(e.target.value) || 40 })}
                  className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">Min Gap (sec)</label>
                <input
                  type="number"
                  min={20}
                  max={120}
                  value={config.delay_min_seconds}
                  onChange={(e) =>
                    setConfig({ ...config, delay_min_seconds: Number(e.target.value) || 30 })
                  }
                  className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">Max Gap (sec)</label>
                <input
                  type="number"
                  min={30}
                  max={180}
                  value={config.delay_max_seconds}
                  onChange={(e) =>
                    setConfig({ ...config, delay_max_seconds: Number(e.target.value) || 40 })
                  }
                  className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200"
                />
              </div>
            </div>

            {/* Footer */}
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Brand Greeting Footer (Tamil / English)
              </label>
              <input
                type="text"
                value={config.custom_footer}
                onChange={(e) => setConfig({ ...config, custom_footer: e.target.value })}
                className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200"
              />
            </div>

            <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl flex items-start gap-2 text-[11px] text-amber-900">
              <AlertCircle className="w-4 h-4 text-amber-600 flex-shrink-0 mt-0.5" />
              <span>
                30–40s randomized gap drastically lowers ban risk. Keep daily cap safe (20–40/day) and use opted-in contacts only. Schedule cron at <strong>10:00 AM IST (04:30 UTC)</strong> calling <code className="bg-white px-1 rounded">/api/cron/morning-greetings</code>.
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-2">
              <button
                onClick={handleSaveConfig}
                disabled={savingConfig}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-sm disabled:opacity-50"
              >
                <Save className="w-4 h-4" />
                <span>{savingConfig ? 'Saving...' : 'Save Greetings Settings'}</span>
              </button>

              <button
                onClick={handleSendTestGreeting}
                disabled={sendingTest}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold disabled:opacity-50"
              >
                <Send className="w-4 h-4" />
                <span>{sendingTest ? 'Sending...' : 'Send Test to Owner'}</span>
              </button>

              <button
                onClick={handleSendTodayBatch}
                disabled={sendingBatch}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold disabled:opacity-50"
              >
                <Sparkles className="w-4 h-4" />
                <span>{sendingBatch ? 'Queueing...' : 'Send Today Batch Now'}</span>
              </button>
            </div>
          </div>

          {/* Right: Live WhatsApp Preview */}
          <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h2 className="text-sm font-black uppercase tracking-wider text-slate-900">
                Today&rsquo;s WhatsApp Preview
              </h2>
              <span className="text-[11px] font-bold text-emerald-700 bg-emerald-50 px-2.5 py-0.5 rounded-full">
                {totalQuotes} Rotating Tamil Quotes
              </span>
            </div>

            <div className="bg-[#e5ddd5] rounded-2xl p-4 space-y-2">
              <div className="bg-white rounded-xl overflow-hidden shadow-sm max-w-sm">
                {config.poster_image ? (
                  /* eslint-disable-next-line @next/next/no-img-element */
                  <img
                    src={config.poster_image}
                    alt="Brand Promotional Poster"
                    className="w-full max-h-72 object-cover"
                  />
                ) : (
                  <div className="h-36 bg-slate-100 flex flex-col items-center justify-center text-slate-400 text-xs gap-1">
                    <ImageIcon className="w-6 h-6" />
                    <span>Upload your Brand Promotional Poster</span>
                  </div>
                )}
                <div className="p-3 text-xs text-slate-800 whitespace-pre-wrap leading-relaxed font-sans">
                  {previewCaption || todayQuote}
                </div>
              </div>
            </div>

            {config.last_run_date && (
              <p className="text-xs text-slate-500">
                Last batch run: <strong>{config.last_run_date}</strong> ({config.last_run_count || 0} greetings queued)
              </p>
            )}
          </div>
        </div>
      )}

      {/* TAB 3: CUSTOMER PAYMENT REPLIES */}
      {activeTab === 'replies' && (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="p-4 border-b border-slate-100 flex items-center justify-between">
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                Incoming Customer Replies (1 - Already Paid / 2 - I will Pay / Screenshots)
              </h2>
              <p className="text-xs text-slate-500">
                Actual payment screenshot photos are also forwarded directly to your owner WhatsApp (+{config?.owner_whatsapp_number || '919698455732'}).
              </p>
            </div>
            <button
              onClick={loadReplies}
              className="p-2 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-600"
            >
              <RefreshCw className={`w-4 h-4 ${loadingReplies ? 'animate-spin' : ''}`} />
            </button>
          </div>

          {replies.length === 0 ? (
            <div className="py-16 text-center text-xs text-slate-400 space-y-1">
              <Clock className="w-7 h-7 mx-auto text-slate-300" />
              <p className="font-bold text-slate-600">No customer replies yet</p>
              <p>When customers reply 1 (Already Paid), 2 (I will Pay), or send a payment screenshot, it appears here!</p>
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {replies.map((r) => (
                <div key={r.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      {r.customer_id ? (
                        <Link
                          href={`/customers/${r.customer_id}`}
                          className="font-bold text-sm text-emerald-700 hover:underline"
                        >
                          {r.customer_name}
                        </Link>
                      ) : (
                        <span className="font-bold text-sm text-slate-900">{r.customer_name}</span>
                      )}
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold ${
                          r.reply_type === 'SCREENSHOT_RECEIVED'
                            ? 'bg-emerald-100 text-emerald-800'
                            : r.reply_type === 'ALREADY_PAID'
                            ? 'bg-blue-100 text-blue-800'
                            : 'bg-amber-100 text-amber-800'
                        }`}
                      >
                        {r.reply_type === 'SCREENSHOT_RECEIVED'
                          ? '📸 Screenshot Received'
                          : r.reply_type === 'ALREADY_PAID'
                          ? '✅ Already Paid (Asked Screenshot)'
                          : '🕒 I will Pay'}
                      </span>
                    </div>
                    <p className="text-xs text-slate-500 font-mono">
                      +{r.phone}
                      {r.total_pending_due ? ` • Pending: ${formatINR(r.total_pending_due)}` : ''}
                      {r.message_text ? ` • "${r.message_text}"` : ''}
                    </p>
                  </div>
                  <span className="text-[11px] text-slate-400 whitespace-nowrap">
                    {new Date(r.created_at).toLocaleString('en-IN')}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
