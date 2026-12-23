export interface CachedSettings {
  pharmacy_name?: string;
  display_name?: string;
  logo_url?: string | null;
  payment_qr_url?: string | null;
  upi_id?: string | null;
  timezone?: string;
  reminders_enabled?: boolean;
  max_reminder_days?: number;
  reminder_frequency?: string;
}

let cachedSettings: CachedSettings | null = null;
let cachedAt = 0;
let inFlightPromise: Promise<CachedSettings | null> | null = null;
const CACHE_TTL_MS = 60_000; // 60 seconds

export async function getCachedSettings(forceRefresh = false): Promise<CachedSettings | null> {
  const now = Date.now();
  if (!forceRefresh && cachedSettings && now - cachedAt < CACHE_TTL_MS) {
    return cachedSettings;
  }

  if (!forceRefresh && inFlightPromise) {
    return inFlightPromise;
  }

  inFlightPromise = fetch('/api/settings', {
    cache: forceRefresh ? 'no-store' : 'default',
  })
    .then((res) => res.json())
    .then((data) => {
      if (data?.settings) {
        cachedSettings = data.settings;
        cachedAt = Date.now();
        return cachedSettings;
      }
      return cachedSettings;
    })
    .catch(() => cachedSettings)
    .finally(() => {
      inFlightPromise = null;
    });

  return inFlightPromise;
}

export function invalidateSettingsCache(updated?: CachedSettings | null) {
  if (updated) {
    cachedSettings = updated;
    cachedAt = Date.now();
  } else {
    cachedSettings = null;
    cachedAt = 0;
  }
}
