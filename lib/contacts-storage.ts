import { createAdminClient } from '@/lib/supabase/admin';
import { formatPhoneForGateway } from '@/lib/whatsapp-gateway';
import { DEFAULT_OWNER_WHATSAPP } from '@/lib/settings-constants';

export const CONTACT_BOOK_KEY = 'CONTACT_BOOK_STORE';
export const GREETINGS_CONFIG_KEY = 'GREETINGS_CONFIG_STORE';

export type ContactGroup = 'REGULAR' | 'CREDIT' | 'VIP' | 'FAMILY';

export interface ContactBookEntry {
  id: string;
  name: string;
  whatsapp_number: string; // normalized digits with 91 prefix
  group: ContactGroup;
  send_morning_greeting: boolean;
  last_greeted_date?: string | null; // yyyy-MM-dd (IST)
  notes?: string | null;
  created_at: string;
  updated_at: string;
}

export interface GreetingsConfig {
  enabled: boolean;
  daily_cap: number; // max greetings queued per morning
  delay_min_seconds: number; // anti-ban gap min (default 30s)
  delay_max_seconds: number; // anti-ban gap max (default 40s)
  poster_image: string | null; // URL or compressed base64 data URI
  custom_footer: string;
  owner_whatsapp_number: string;
  quote_offset: number;
  last_run_date?: string | null;
  last_run_count?: number;
}

export const DEFAULT_GREETINGS_CONFIG: GreetingsConfig = {
  enabled: true,
  daily_cap: 40,
  delay_min_seconds: 30,
  delay_max_seconds: 40,
  poster_image: null,
  custom_footer: 'உங்கள் ஆரோக்கியமே எங்கள் முதல் முன்னுரிமை! 🌿',
  owner_whatsapp_number: DEFAULT_OWNER_WHATSAPP,
  quote_offset: 0,
  last_run_date: null,
  last_run_count: 0,
};

async function readSentinelJson<T>(key: string, fallback: T): Promise<{ id: string | null; value: T }> {
  const supabase = createAdminClient();
  const { data, error } = await supabase
    .from('settings')
    .select('id, display_name')
    .eq('pharmacy_name', key)
    .limit(1)
    .maybeSingle();

  if (error || !data?.display_name) {
    return { id: data?.id || null, value: fallback };
  }
  try {
    return { id: data.id, value: JSON.parse(data.display_name) as T };
  } catch {
    return { id: data.id, value: fallback };
  }
}

async function writeSentinelJson<T>(key: string, value: T, knownId?: string | null): Promise<void> {
  const supabase = createAdminClient();
  const jsonStr = JSON.stringify(value);
  let rowId = knownId || null;

  if (!rowId) {
    const { data: existing } = await supabase
      .from('settings')
      .select('id')
      .eq('pharmacy_name', key)
      .limit(1)
      .maybeSingle();
    rowId = existing?.id || null;
  }

  if (rowId) {
    const { error } = await supabase
      .from('settings')
      .update({
        display_name: jsonStr,
        updated_at: new Date().toISOString(),
      })
      .eq('id', rowId);
    if (error) throw error;
  } else {
    const { error } = await supabase.from('settings').insert({
      pharmacy_name: key,
      display_name: jsonStr,
      reminders_enabled: false,
      max_reminder_days: 1,
      updated_at: new Date().toISOString(),
    });
    if (error) throw error;
  }
}

export async function getContactBook(): Promise<ContactBookEntry[]> {
  const { value } = await readSentinelJson<ContactBookEntry[]>(CONTACT_BOOK_KEY, []);
  return Array.isArray(value) ? value : [];
}

export async function saveContactBook(contacts: ContactBookEntry[]): Promise<void> {
  await writeSentinelJson(CONTACT_BOOK_KEY, contacts);
}

export function normalizeContactPhone(phone: string): string {
  const formatted = formatPhoneForGateway(phone);
  return formatted;
}

export async function getGreetingsConfig(): Promise<GreetingsConfig> {
  const { value } = await readSentinelJson<Partial<GreetingsConfig>>(GREETINGS_CONFIG_KEY, {});
  return {
    ...DEFAULT_GREETINGS_CONFIG,
    ...(value || {}),
    owner_whatsapp_number: formatPhoneForGateway(
      value?.owner_whatsapp_number || DEFAULT_OWNER_WHATSAPP
    ),
  };
}

export async function saveGreetingsConfig(patch: Partial<GreetingsConfig>): Promise<GreetingsConfig> {
  const { id, value: current } = await readSentinelJson<Partial<GreetingsConfig>>(
    GREETINGS_CONFIG_KEY,
    {}
  );
  const next: GreetingsConfig = {
    ...DEFAULT_GREETINGS_CONFIG,
    ...(current || {}),
    ...patch,
  };
  next.daily_cap = Math.max(1, Math.min(200, Number(next.daily_cap) || 40));
  next.delay_min_seconds = Math.max(15, Math.min(120, Number(next.delay_min_seconds) || 30));
  next.delay_max_seconds = Math.max(
    next.delay_min_seconds,
    Math.min(180, Number(next.delay_max_seconds) || 40)
  );
  next.owner_whatsapp_number = formatPhoneForGateway(
    next.owner_whatsapp_number || DEFAULT_OWNER_WHATSAPP
  );
  await writeSentinelJson(GREETINGS_CONFIG_KEY, next, id);
  return next;
}

export function getTodayIstDateString(date: Date = new Date()): string {
  const ist = new Date(date.getTime() + 5.5 * 60 * 60 * 1000);
  return ist.toISOString().slice(0, 10);
}
