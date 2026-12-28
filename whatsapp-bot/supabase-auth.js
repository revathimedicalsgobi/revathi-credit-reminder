import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { BufferJSON, initAuthCreds, proto } from '@whiskeysockets/baileys';

const SESSION_KEY = 'WHATSAPP_BOT_SESSION';
const GZIP_PREFIX = 'gz:';

// Volatile/high-churn categories that don't affect sending reminders or auto-replies.
// Excluding `message-secret` cuts session size by >50% and eliminates constant uploads.
const NON_PERSISTED_CATEGORIES = new Set(['message-secret']);
const MAX_IN_MEMORY_MESSAGE_SECRETS = 200;

// Throttling limits to keep Render free-tier bandwidth under a few MB per month
const CREDS_DEBOUNCE_MS = 10_000;       // 10s debounce for creds updates
const KEYS_DEBOUNCE_MS = 60_000;        // 60s debounce for signal key updates
const MIN_CREDS_INTERVAL_MS = 60_000;   // At most 1 background creds save per minute
const MIN_KEYS_INTERVAL_MS = 300_000;   // At most 1 background keys save per 5 minutes

function serializeState(creds, keysStore) {
  const cleanKeys = {};
  for (const [category, entries] of Object.entries(keysStore || {})) {
    if (NON_PERSISTED_CATEGORIES.has(category)) continue;
    if (entries && typeof entries === 'object' && Object.keys(entries).length > 0) {
      cleanKeys[category] = entries;
    }
  }
  const rawJson = JSON.stringify({ creds, keys: cleanKeys }, BufferJSON.replacer);
  const hash = crypto.createHash('sha1').update(rawJson).digest('hex');
  const compressed = zlib.gzipSync(Buffer.from(rawJson, 'utf8'), { level: 6 }).toString('base64');
  return {
    payload: `${GZIP_PREFIX}${compressed}`,
    hash,
    rawBytes: rawJson.length,
    gzBytes: compressed.length + GZIP_PREFIX.length,
  };
}

function deserializeState(rawValue) {
  if (!rawValue || typeof rawValue !== 'string') return null;
  let jsonStr = rawValue;
  if (rawValue.startsWith(GZIP_PREFIX)) {
    const buf = Buffer.from(rawValue.slice(GZIP_PREFIX.length), 'base64');
    jsonStr = zlib.gunzipSync(buf).toString('utf8');
  }
  const parsed = JSON.parse(jsonStr, BufferJSON.reviver);
  if (!parsed || typeof parsed !== 'object') return null;

  const keys = parsed.keys && typeof parsed.keys === 'object' ? { ...parsed.keys } : {};
  // Drop any historical bloated categories on load so the very next save shrinks the DB row
  for (const cat of NON_PERSISTED_CATEGORIES) {
    delete keys[cat];
  }
  return {
    creds: parsed.creds || null,
    keys,
  };
}

/**
 * Stores Baileys auth state (creds + signal keys) inside Supabase `settings` table
 * under sentinel pharmacy_name = 'WHATSAPP_BOT_SESSION'.
 * Optimized with gzip compression, bloat-key filtering, SHA-1 dedupe, and strict
 * save throttling so Render Free tier bandwidth stays tiny (~<20 MB/month).
 */
export async function useSupabaseAuthState({ supabaseUrl, serviceRoleKey }) {
  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });

  // Single SELECT fetch (avoids downloading the session row twice on startup)
  let rowId = null;
  let stored = { creds: null, keys: {} };
  let lastSavedHash = null;

  try {
    const { data, error } = await supabase
      .from('settings')
      .select('id, display_name')
      .eq('pharmacy_name', SESSION_KEY)
      .limit(1)
      .maybeSingle();

    if (error) {
      console.warn('[SUPABASE AUTH] Load warning:', error.message);
    } else if (data) {
      rowId = data.id || null;
      if (data.display_name) {
        const parsed = deserializeState(data.display_name);
        if (parsed) {
          stored = parsed;
          const initial = serializeState(stored.creds || {}, stored.keys);
          // Only cache hash if the stored row is already gzipped (forces one-time shrink of old raw rows)
          if (data.display_name.startsWith(GZIP_PREFIX)) {
            lastSavedHash = initial.hash;
          }
          console.log(
            `[SUPABASE AUTH] Restored saved WhatsApp session (compressed ~${Math.round(
              initial.gzBytes / 1024
            )} KB, stored ${Math.round(data.display_name.length / 1024)} KB)!`
          );
        }
      }
    }
  } catch (err) {
    console.warn('[SUPABASE AUTH] Parse warning (starting fresh):', err?.message || err);
  }

  const creds = stored.creds || initAuthCreds();
  const keysStore = stored.keys || {};

  let saveTimer = null;
  let isSaving = false;
  let pendingFlush = false;
  let lastSaveAt = 0;
  let lastPayloadBytes = 0;
  let totalSaves = 0;
  let dirtyCreds = false;
  let dirtyKeys = false;

  async function persistNow({ force = false } = {}) {
    if (isSaving) {
      if (force) pendingFlush = true;
      return;
    }

    const { payload, hash, rawBytes, gzBytes } = serializeState(creds, keysStore);
    if (!force && hash === lastSavedHash) {
      dirtyCreds = false;
      dirtyKeys = false;
      return;
    }

    isSaving = true;
    try {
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
            display_name: payload,
            updated_at: new Date().toISOString(),
          })
          .eq('id', rowId);
        if (error) {
          console.error('[SUPABASE AUTH] Update error:', error.message);
          return;
        }
      } else {
        const { data, error } = await supabase
          .from('settings')
          .insert({
            pharmacy_name: SESSION_KEY,
            display_name: payload,
            updated_at: new Date().toISOString(),
          })
          .select('id')
          .single();
        if (error) {
          console.error('[SUPABASE AUTH] Insert error:', error.message);
          return;
        }
        if (data?.id) rowId = data.id;
      }

      lastSavedHash = hash;
      lastSaveAt = Date.now();
      lastPayloadBytes = gzBytes;
      totalSaves += 1;
      dirtyCreds = false;
      dirtyKeys = false;
      console.log(
        `[SUPABASE AUTH] Saved session #${totalSaves} (${Math.round(gzBytes / 1024)} KB gzipped, ${Math.round(
          rawBytes / 1024
        )} KB raw)`
      );
    } catch (err) {
      console.error('[SUPABASE AUTH] Save failed:', err?.message || err);
    } finally {
      isSaving = false;
      if (pendingFlush) {
        pendingFlush = false;
        persistNow({ force: true });
      }
    }
  }

  function scheduleSave(kind = 'keys') {
    if (kind === 'creds') {
      dirtyCreds = true;
    } else {
      dirtyKeys = true;
    }

    const debounceMs = dirtyCreds ? CREDS_DEBOUNCE_MS : KEYS_DEBOUNCE_MS;
    const minIntervalMs = dirtyCreds ? MIN_CREDS_INTERVAL_MS : MIN_KEYS_INTERVAL_MS;
    const elapsed = Date.now() - lastSaveAt;
    const waitMs = Math.max(debounceMs, elapsed < minIntervalMs ? minIntervalMs - elapsed : 0);

    if (saveTimer) {
      // If creds became dirty while waiting on a longer keys timer, reschedule sooner
      if (kind === 'creds') {
        clearTimeout(saveTimer);
        saveTimer = null;
      } else {
        return;
      }
    }

    saveTimer = setTimeout(() => {
      saveTimer = null;
      persistNow();
    }, waitMs);
  }

  async function clearSession() {
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    dirtyCreds = false;
    dirtyKeys = false;
    lastSavedHash = null;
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
        let shouldPersist = false;

        for (const category in data) {
          if (!keysStore[category]) keysStore[category] = {};
          const catData = data[category];
          const isVolatile = NON_PERSISTED_CATEGORIES.has(category);

          for (const id in catData) {
            const value = catData[id];
            if (value) {
              keysStore[category][id] = value;
            } else {
              delete keysStore[category][id];
            }
          }

          if (isVolatile) {
            // Bound volatile in-memory cache so RAM never grows indefinitely
            const allIds = Object.keys(keysStore[category]);
            if (allIds.length > MAX_IN_MEMORY_MESSAGE_SECRETS) {
              const dropCount = allIds.length - MAX_IN_MEMORY_MESSAGE_SECRETS;
              for (let i = 0; i < dropCount; i++) {
                delete keysStore[category][allIds[i]];
              }
            }
          } else {
            shouldPersist = true;
          }
        }

        if (shouldPersist) {
          scheduleSave('keys');
        }
      },
    },
  };

  return {
    state,
    saveCreds: async () => {
      scheduleSave('creds');
    },
    flush: async () => {
      if (saveTimer) {
        clearTimeout(saveTimer);
        saveTimer = null;
      }
      await persistNow({ force: false });
    },
    clearSession,
    getMetrics: () => ({
      totalSaves,
      lastSessionSizeKb: lastPayloadBytes ? Math.round(lastPayloadBytes / 1024) : null,
    }),
  };
}
