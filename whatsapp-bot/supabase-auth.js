import { createClient } from '@supabase/supabase-js';
import { BufferJSON, initAuthCreds, proto } from '@whiskeysockets/baileys';

const SESSION_KEY = 'WHATSAPP_BOT_SESSION';

/**
 * Stores Baileys auth state (creds + signal keys) inside Supabase `settings` table
 * under sentinel pharmacy_name = 'WHATSAPP_BOT_SESSION'.
 * Survives Render Free tier restarts/redeploys so you only scan QR ONCE!
 */
export async function useSupabaseAuthState({ supabaseUrl, serviceRoleKey }) {
  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });

  // Load existing session JSON if present
  let stored = { creds: null, keys: {} };
  try {
    const { data, error } = await supabase
      .from('settings')
      .select('id, display_name')
      .eq('pharmacy_name', SESSION_KEY)
      .limit(1)
      .maybeSingle();

    if (error) {
      console.warn('[SUPABASE AUTH] Load warning:', error.message);
    } else if (data?.display_name) {
      const parsed = JSON.parse(data.display_name, BufferJSON.reviver);
      if (parsed && typeof parsed === 'object') {
        stored = {
          creds: parsed.creds || null,
          keys: parsed.keys && typeof parsed.keys === 'object' ? parsed.keys : {},
        };
        console.log('[SUPABASE AUTH] Restored saved WhatsApp session from Supabase!');
      }
    }
  } catch (err) {
    console.warn('[SUPABASE AUTH] Parse warning (starting fresh):', err?.message || err);
  }

  let rowId = null;
  const creds = stored.creds || initAuthCreds();
  const keysStore = stored.keys || {};

  // Pre-fetch row ID once to keep saves fast
  try {
    const { data } = await supabase
      .from('settings')
      .select('id')
      .eq('pharmacy_name', SESSION_KEY)
      .limit(1)
      .maybeSingle();
    if (data?.id) rowId = data.id;
  } catch {}

  let saveTimer = null;
  let isSaving = false;
  let pendingFlush = false;

  async function persistNow() {
    if (isSaving) {
      pendingFlush = true;
      return;
    }
    isSaving = true;
    try {
      const serialized = JSON.stringify({ creds, keys: keysStore }, BufferJSON.replacer);

      if (!rowId) {
        const { data: existing } = await supabase
          .from('settings')
          .select('id')
          .eq('pharmacy_name', SESSION_KEY)
          .limit(1)
          .maybeSingle();
        if (existing?.id) rowId = existing.id;
      }

      if (rowId) {
        const { error } = await supabase
          .from('settings')
          .update({
            display_name: serialized,
            updated_at: new Date().toISOString(),
          })
          .eq('id', rowId);
        if (error) console.error('[SUPABASE AUTH] Update error:', error.message);
      } else {
        const { data, error } = await supabase
          .from('settings')
          .insert({
            pharmacy_name: SESSION_KEY,
            display_name: serialized,
            updated_at: new Date().toISOString(),
          })
          .select('id')
          .single();
        if (error) {
          console.error('[SUPABASE AUTH] Insert error:', error.message);
        } else if (data?.id) {
          rowId = data.id;
        }
      }
    } catch (err) {
      console.error('[SUPABASE AUTH] Save failed:', err?.message || err);
    } finally {
      isSaving = false;
      if (pendingFlush) {
        pendingFlush = false;
        persistNow();
      }
    }
  }

  function scheduleSave() {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      saveTimer = null;
      persistNow();
    }, 1500);
  }

  async function clearSession() {
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    try {
      await supabase.from('settings').delete().eq('pharmacy_name', SESSION_KEY);
      rowId = null;
      console.log('[SUPABASE AUTH] Cleared logged-out WhatsApp session.');
    } catch (err) {
      console.warn('[SUPABASE AUTH] Clear warning:', err?.message || err);
    }
  }

  const state = {
    creds,
    keys: {
      get: async (type, ids) => {
        const result = {};
        const bucket = keysStore[type] || {};
        for (const id of ids) {
          let value = bucket[id];
          if (type === 'app-state-sync-key' && value) {
            value = proto.Message.AppStateSyncKeyData.fromObject(value);
          }
          result[id] = value;
        }
        return result;
      },
      set: async (data) => {
        for (const category in data) {
          if (!keysStore[category]) keysStore[category] = {};
          for (const id in data[category]) {
            const value = data[category][id];
            if (value) {
              keysStore[category][id] = value;
            } else {
              delete keysStore[category][id];
            }
          }
        }
        scheduleSave();
      },
    },
  };

  return {
    state,
    saveCreds: async () => {
      scheduleSave();
    },
    flush: async () => {
      if (saveTimer) {
        clearTimeout(saveTimer);
        saveTimer = null;
      }
      await persistNow();
    },
    clearSession,
  };
}
