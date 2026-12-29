/**
 * WhatsApp Gateway Client — 2-in-1 Automatic Failover
 * Priority 1: Shop PC (WHATSAPP_BOT_PRIMARY_URL) — ₹0, zero Render bandwidth!
 * Priority 2: Render Cloud (WHATSAPP_BOT_BACKUP_URL or WHATSAPP_BOT_URL) — 24×7 fallback when PC is off.
 */

export type BotNodeRole = 'shop-pc' | 'render' | 'single';

export interface BotNodeConfig {
  role: BotNodeRole;
  label: string;
  url: string;
  apiKey: string;
}

export interface SendMessageResponse {
  success: boolean;
  messageId?: string;
  queued?: boolean;
  queuePosition?: number;
  estimatedWaitSeconds?: number;
  activeNode?: BotNodeRole;
  error?: string;
  status?: string;
}

export interface BotNodeStatus {
  role: BotNodeRole;
  label: string;
  url: string;
  connected: boolean;
  authenticated: boolean;
  state?: string;
  phone?: string | null;
  sentToday?: number;
  dailyLimit?: number;
  queueLength?: number;
  storageMode?: string;
  qrUrl: string;
  error?: string;
}

export interface GatewayStatusResponse {
  connected: boolean;
  authenticated: boolean;
  status?: string;
  substatus?: string;
  provider?: 'free-bot';
  activeNode?: BotNodeRole;
  qrUrl?: string;
  sentToday?: number;
  dailyLimit?: number;
  queueLength?: number;
  storageMode?: string;
  nodes?: BotNodeStatus[];
  error?: string;
}

/**
 * Format phone numbers to international format with country code (defaults to 91 for India)
 */
export function formatPhoneForGateway(phone: string): string {
  let cleaned = String(phone || '').replace(/[^\d]/g, '');
  if (cleaned.length === 10) {
    cleaned = '91' + cleaned;
  } else if (cleaned.length === 11 && cleaned.startsWith('0')) {
    cleaned = '91' + cleaned.slice(1);
  }
  return cleaned;
}

function normalizeBotUrl(raw?: string): string {
  const trimmed = (raw || '').trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  // Auto-prepend https:// when user pastes a domain without scheme in Vercel env vars
  return /^localhost\b|^127\.0\.0\.1\b/i.test(trimmed)
    ? `http://${trimmed}`
    : `https://${trimmed}`;
}

/**
 * Returns configured bot nodes in strict priority order:
 * 1. Shop PC (Primary) if WHATSAPP_BOT_PRIMARY_URL is set
 * 2. Render (Backup) if WHATSAPP_BOT_BACKUP_URL is set (or fallback to WHATSAPP_BOT_URL)
 */
export function getBotNodes(): BotNodeConfig[] {
  const defaultKey = (process.env.WHATSAPP_BOT_API_KEY || '').trim();
  const primaryUrl = normalizeBotUrl(process.env.WHATSAPP_BOT_PRIMARY_URL);
  const primaryKey = (process.env.WHATSAPP_BOT_PRIMARY_API_KEY || defaultKey).trim();
  const backupUrl = normalizeBotUrl(process.env.WHATSAPP_BOT_BACKUP_URL);
  const backupKey = (process.env.WHATSAPP_BOT_BACKUP_API_KEY || defaultKey).trim();
  const legacyUrl = normalizeBotUrl(process.env.WHATSAPP_BOT_URL);

  const nodes: BotNodeConfig[] = [];
  if (primaryUrl) {
    nodes.push({ role: 'shop-pc', label: 'Shop PC (Primary)', url: primaryUrl, apiKey: primaryKey });
  }
  if (backupUrl && backupUrl !== primaryUrl) {
    nodes.push({ role: 'render', label: 'Render Cloud (Backup)', url: backupUrl, apiKey: backupKey });
  } else if (!backupUrl && legacyUrl && legacyUrl !== primaryUrl) {
    nodes.push({
      role: primaryUrl ? 'render' : 'single',
      label: primaryUrl ? 'Render Cloud (Backup)' : 'Free WhatsApp Bot',
      url: legacyUrl,
      apiKey: defaultKey,
    });
  }
  return nodes;
}

function buildBotHeaders(apiKey: string, includeJson = false): Record<string, string> {
  const headers: Record<string, string> = {};
  if (includeJson) headers['Content-Type'] = 'application/json';
  if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`;
  return headers;
}

async function fetchNodeStatus(node: BotNodeConfig, timeoutMs: number): Promise<BotNodeStatus> {
  const qrUrl = `${node.url}/qr`;
  try {
    const res = await fetch(`${node.url}/status`, {
      method: 'GET',
      headers: buildBotHeaders(node.apiKey),
      cache: 'no-store',
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (!res.ok) {
      return {
        role: node.role,
        label: node.label,
        url: node.url,
        connected: false,
        authenticated: false,
        state: `http_${res.status}`,
        qrUrl,
        error: `${node.label} returned HTTP ${res.status}`,
      };
    }

    const data = await res.json();
    const isConnected = Boolean(data?.connected);
    return {
      role: node.role,
      label: node.label,
      url: node.url,
      connected: isConnected,
      authenticated: Boolean(data?.authenticated ?? isConnected),
      state: data?.state || (isConnected ? 'connected' : 'disconnected'),
      phone: data?.phone || null,
      sentToday: typeof data?.sentToday === 'number' ? data.sentToday : undefined,
      dailyLimit: typeof data?.dailyLimit === 'number' ? data.dailyLimit : undefined,
      queueLength: typeof data?.queueLength === 'number' ? data.queueLength : undefined,
      storageMode: data?.storageMode,
      qrUrl,
      error: isConnected ? undefined : data?.error || `Scan QR at ${qrUrl}`,
    };
  } catch (err: unknown) {
    return {
      role: node.role,
      label: node.label,
      url: node.url,
      connected: false,
      authenticated: false,
      state: 'offline',
      qrUrl,
      error: err instanceof Error ? err.message : `${node.label} offline`,
    };
  }
}

/**
 * Checks all configured bot nodes (Shop PC first, then Render backup).
 */
export async function checkWhatsAppGatewayStatus(): Promise<GatewayStatusResponse> {
  const nodes = getBotNodes();
  if (nodes.length === 0) {
    return {
      connected: false,
      authenticated: false,
      provider: 'free-bot',
      status: 'not_configured',
      nodes: [],
      error:
        'Free WhatsApp Bot is not configured. Set WHATSAPP_BOT_PRIMARY_URL (Shop PC) and/or WHATSAPP_BOT_BACKUP_URL (Render) in environment variables.',
    };
  }

  // Fast timeout on Shop PC (4s) so failover feels instant, longer on Render (15s) for wake-up
  const statuses = await Promise.all(
    nodes.map((node) => fetchNodeStatus(node, node.role === 'shop-pc' ? 4000 : 15_000))
  );

  // First connected node in priority order wins
  const active = statuses.find((s) => s.connected) || statuses[0];
  const isConnected = Boolean(active?.connected);

  return {
    connected: isConnected,
    authenticated: Boolean(active?.authenticated),
    provider: 'free-bot',
    activeNode: active?.role,
    qrUrl: active?.qrUrl,
    status: active?.state || (isConnected ? 'connected' : 'disconnected'),
    substatus: active?.phone
      ? `${active.role === 'shop-pc' ? 'PC' : active.role === 'render' ? 'Render' : 'Bot'} • +${active.phone}`
      : active?.sentToday !== undefined && active?.dailyLimit !== undefined
      ? `${active.sentToday}/${active.dailyLimit} today`
      : undefined,
    sentToday: active?.sentToday,
    dailyLimit: active?.dailyLimit,
    queueLength: active?.queueLength,
    storageMode: active?.storageMode,
    nodes: statuses,
    error: isConnected ? undefined : active?.error || 'No connected WhatsApp bot node available',
  };
}

/**
 * Dispatches payload to the first available node (Shop PC → automatic failover to Render).
 */
async function dispatchToAvailableNode(payload: Record<string, unknown>): Promise<SendMessageResponse> {
  const nodes = getBotNodes();
  if (nodes.length === 0) {
    return {
      success: false,
      error: 'Free WhatsApp Bot is not configured. Set WHATSAPP_BOT_PRIMARY_URL or WHATSAPP_BOT_URL.',
    };
  }

  const errors: string[] = [];
  const isAsyncQueue = Boolean(payload.async);

  for (const node of nodes) {
    // Quick check for Shop PC when a backup exists so failover is fast
    if (node.role === 'shop-pc' && nodes.length > 1) {
      const quickStatus = await fetchNodeStatus(node, 3500);
      if (!quickStatus.connected) {
        errors.push(`${node.label}: ${quickStatus.error || 'offline'}`);
        continue;
      }
    }

    try {
      const timeoutMs = isAsyncQueue
        ? node.role === 'shop-pc'
          ? 8000
          : 25_000
        : node.role === 'shop-pc'
        ? 30_000
        : 60_000;

      const res = await fetch(`${node.url}/send`, {
        method: 'POST',
        headers: buildBotHeaders(node.apiKey, true),
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(timeoutMs),
      });

      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.success) {
        return {
          success: true,
          messageId: String(data.messageId || `baileys_${Date.now()}`),
          queued: Boolean(data.queued),
          queuePosition: data.queuePosition,
          estimatedWaitSeconds: data.estimatedWaitSeconds,
          activeNode: node.role,
          status: data.status || (data.queued ? 'queued' : 'sent'),
        };
      }

      errors.push(`${node.label}: ${data?.error || `HTTP ${res.status}`}`);
    } catch (err: unknown) {
      errors.push(`${node.label}: ${err instanceof Error ? err.message : 'unreachable'}`);
    }
  }

  return {
    success: false,
    error: errors.join(' | ') || 'Unable to reach any free WhatsApp bot node',
  };
}

/**
 * Send an automated WhatsApp text message (with automatic Shop PC → Render failover).
 * Pass `asyncQueue: true` for bulk/cron batches so the bot enforces 30–40s gaps without Vercel timing out.
 */
export async function sendWhatsAppGatewayMessage({
  to,
  body,
  asyncQueue = false,
  source = 'api',
  delayMinSeconds,
  delayMaxSeconds,
}: {
  to: string;
  body: string;
  asyncQueue?: boolean;
  source?: string;
  delayMinSeconds?: number;
  delayMaxSeconds?: number;
}): Promise<SendMessageResponse> {
  const cleanTo = formatPhoneForGateway(to);
  if (!cleanTo || cleanTo.length < 10) {
    return {
      success: false,
      error: `Invalid recipient phone number: ${to}`,
    };
  }

  return dispatchToAvailableNode({
    to: cleanTo,
    message: body,
    async: asyncQueue,
    source,
    ...(typeof delayMinSeconds === 'number' ? { delayMinMs: Math.round(delayMinSeconds * 1000) } : {}),
    ...(typeof delayMaxSeconds === 'number' ? { delayMaxMs: Math.round(delayMaxSeconds * 1000) } : {}),
  });
}

/**
 * Send an automated WhatsApp image message (with automatic Shop PC → Render failover).
 * Pass `asyncQueue: true` for bulk/cron morning greeting batches.
 */
export async function sendWhatsAppGatewayImage({
  to,
  image,
  caption,
  asyncQueue = false,
  source = 'api',
  delayMinSeconds,
  delayMaxSeconds,
}: {
  to: string;
  image: string; // URL or base64 data URI
  caption?: string;
  asyncQueue?: boolean;
  source?: string;
  delayMinSeconds?: number;
  delayMaxSeconds?: number;
}): Promise<SendMessageResponse> {
  const cleanTo = formatPhoneForGateway(to);
  if (!cleanTo || cleanTo.length < 10) {
    return {
      success: false,
      error: `Invalid recipient phone number: ${to}`,
    };
  }

  return dispatchToAvailableNode({
    to: cleanTo,
    image,
    caption: caption || '',
    async: asyncQueue,
    source,
    ...(typeof delayMinSeconds === 'number' ? { delayMinMs: Math.round(delayMinSeconds * 1000) } : {}),
    ...(typeof delayMaxSeconds === 'number' ? { delayMaxMs: Math.round(delayMaxSeconds * 1000) } : {}),
  });
}
