import { createAdminClient } from '@/lib/supabase/admin';

export const PAYMENT_REPLIES_KEY = 'PAYMENT_REPLIES_STORE';
const MAX_STORED_REPLIES = 250;

export type PaymentReplyType = 'ALREADY_PAID' | 'WILL_PAY' | 'SCREENSHOT_RECEIVED';

export interface PaymentReplyRecord {
  id: string;
  phone: string;
  customer_id?: string | null;
  customer_name: string;
  reply_type: PaymentReplyType;
  message_text?: string | null;
  total_pending_due?: number;
  has_screenshot?: boolean;
  owner_notified?: boolean;
  created_at: string;
}

export async function getPaymentReplies(): Promise<PaymentReplyRecord[]> {
  const supabase = createAdminClient();
  const { data, error } = await supabase
    .from('settings')
    .select('display_name')
    .eq('pharmacy_name', PAYMENT_REPLIES_KEY)
    .limit(1)
    .maybeSingle();

  if (error || !data?.display_name) return [];
  try {
    const parsed = JSON.parse(data.display_name);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export async function addPaymentReply(record: Omit<PaymentReplyRecord, 'id' | 'created_at'>): Promise<PaymentReplyRecord> {
  const supabase = createAdminClient();
  const entry: PaymentReplyRecord = {
    ...record,
    id: `pr_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    created_at: new Date().toISOString(),
  };

  const { data: existing } = await supabase
    .from('settings')
    .select('id, display_name')
    .eq('pharmacy_name', PAYMENT_REPLIES_KEY)
    .limit(1)
    .maybeSingle();

  let list: PaymentReplyRecord[] = [];
  if (existing?.display_name) {
    try {
      const parsed = JSON.parse(existing.display_name);
      if (Array.isArray(parsed)) list = parsed;
    } catch {
      list = [];
    }
  }

  const next = [entry, ...list].slice(0, MAX_STORED_REPLIES);
  const jsonStr = JSON.stringify(next);

  if (existing?.id) {
    await supabase
      .from('settings')
      .update({
        display_name: jsonStr,
        updated_at: new Date().toISOString(),
      })
      .eq('id', existing.id);
  } else {
    await supabase.from('settings').insert({
      pharmacy_name: PAYMENT_REPLIES_KEY,
      display_name: jsonStr,
      reminders_enabled: false,
      max_reminder_days: 1,
      updated_at: new Date().toISOString(),
    });
  }

  return entry;
}
