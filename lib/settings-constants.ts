/**
 * Internal sentinel rows stored inside the Supabase `settings` table.
 * Excluded from pharmacy branding queries so real shop settings always load.
 */
export const INTERNAL_SETTINGS_KEYS = [
  'STOCK_REQUESTS_STORE',
  'WHATSAPP_BOT_SESSION',
  'CONTACT_BOOK_STORE',
  'GREETINGS_CONFIG_STORE',
  'PAYMENT_REPLIES_STORE',
] as const;

export const DEFAULT_OWNER_WHATSAPP = '919698455732';

/**
 * PostgREST `not.in` filter string for excluding internal sentinel rows.
 */
export const INTERNAL_SETTINGS_NOT_IN = `(${INTERNAL_SETTINGS_KEYS.map((k) => `"${k}"`).join(',')})`;
