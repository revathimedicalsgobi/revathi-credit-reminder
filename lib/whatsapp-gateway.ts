/**
 * WhatsApp Gateway Client (100% Free Self-Hosted Baileys Bot)
 * Enables automated direct WhatsApp message & image dispatching via your own free bot.
 */

export interface SendMessageResponse {
  success: boolean;
  messageId?: string;
  error?: string;
  status?: string;
}

export interface GatewayStatusResponse {
  connected: boolean;
  authenticated: boolean;
  status?: string;
  substatus?: string;
  provider?: 'free-bot';
  qrUrl?: string;
  sentToday?: number;
  dailyLimit?: number;
  queueLength?: number;
  storageMode?: string;
  error?: string;
}

/**
 * Format phone numbers to international format with country code (defaults to 91 for India)
 */
export function formatPhoneForGateway(phone: string): string {
  let cleaned = phone.replace(/[^\d]/g, '');
  if (cleaned.length === 10) {
    cleaned = '91' + cleaned;
  } else if (cleaned.length === 11 && cleaned.startsWith('0')) {
    cleaned = '91' + cleaned.slice(1);
  }
  return cleaned;
}

function getFreeBotConfig() {
  const botUrl = (process.env.WHATSAPP_BOT_URL || '').trim().replace(/\/+$/, '');
  const apiKey = (process.env.WHATSAPP_BOT_API_KEY || '').trim();
  return { botUrl, apiKey };
}

function buildBotHeaders(apiKey: string, includeJson = false): Record<string, string> {
  const headers: Record<string, string> = {};
  if (includeJson) headers['Content-Type'] = 'application/json';
  if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`;
  return headers;
}

/**
 * Check if the Free Self-Hosted Baileys Bot is online and connected
 */
export async function checkWhatsAppGatewayStatus(): Promise<GatewayStatusResponse> {
  const { botUrl, apiKey } = getFreeBotConfig();

  if (!botUrl) {
    return {
      connected: false,
      authenticated: false,
      provider: 'free-bot',
      status: 'not_configured',
      error: 'Free WhatsApp Bot is not configured. Set WHATSAPP_BOT_URL (and WHATSAPP_BOT_API_KEY) in environment variables.',
    };
  }

  try {
    const res = await fetch(`${botUrl}/status`, {
      method: 'GET',
      headers: buildBotHeaders(apiKey),
      cache: 'no-store',
      signal: AbortSignal.timeout(15_000),
    });

    if (!res.ok) {
      return {
        connected: false,
        authenticated: false,
        provider: 'free-bot',
        qrUrl: `${botUrl}/qr`,
        status: 'error',
        error: `Free WhatsApp bot returned HTTP ${res.status}`,
      };
    }

    const data = await res.json();
    const isConnected = Boolean(data?.connected);
    const sentToday = typeof data?.sentToday === 'number' ? data.sentToday : undefined;
    const dailyLimit = typeof data?.dailyLimit === 'number' ? data.dailyLimit : undefined;

    return {
      connected: isConnected,
      authenticated: Boolean(data?.authenticated ?? isConnected),
      provider: 'free-bot',
      qrUrl: `${botUrl}/qr`,
      status: data?.state || (isConnected ? 'connected' : 'disconnected'),
      substatus: data?.phone
        ? `+${data.phone}`
        : sentToday !== undefined && dailyLimit !== undefined
        ? `${sentToday}/${dailyLimit} today`
        : undefined,
      sentToday,
      dailyLimit,
      queueLength: typeof data?.queueLength === 'number' ? data.queueLength : undefined,
      storageMode: data?.storageMode,
      error: isConnected ? undefined : data?.error || `Bot not linked. Scan QR at ${botUrl}/qr`,
    };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Free WhatsApp bot is offline or waking up';
    return {
      connected: false,
      authenticated: false,
      provider: 'free-bot',
      qrUrl: `${botUrl}/qr`,
      status: 'offline',
      error: msg,
    };
  }
}

/**
 * Send an automated WhatsApp text message directly via the Free Self-Hosted Baileys Bot
 */
export async function sendWhatsAppGatewayMessage({
  to,
  body,
}: {
  to: string;
  body: string;
}): Promise<SendMessageResponse> {
  const cleanTo = formatPhoneForGateway(to);
  if (!cleanTo || cleanTo.length < 10) {
    return {
      success: false,
      error: `Invalid recipient phone number: ${to}`,
    };
  }

  const { botUrl, apiKey } = getFreeBotConfig();
  if (!botUrl) {
    return {
      success: false,
      error: 'Free WhatsApp Bot is not configured. Set WHATSAPP_BOT_URL in environment variables.',
    };
  }

  try {
    const res = await fetch(`${botUrl}/send`, {
      method: 'POST',
      headers: buildBotHeaders(apiKey, true),
      body: JSON.stringify({ to: cleanTo, message: body }),
      signal: AbortSignal.timeout(60_000),
    });

    const data = await res.json().catch(() => ({}));
    if (res.ok && data?.success) {
      return {
        success: true,
        messageId: String(data.messageId || `baileys_${Date.now()}`),
        status: data.status || 'sent',
      };
    }

    return {
      success: false,
      error: data?.error || `Free WhatsApp bot failed (HTTP ${res.status})`,
    };
  } catch (err: unknown) {
    return {
      success: false,
      error: err instanceof Error ? err.message : 'Unable to reach free WhatsApp bot',
    };
  }
}

/**
 * Send an automated WhatsApp image message directly via the Free Self-Hosted Baileys Bot
 */
export async function sendWhatsAppGatewayImage({
  to,
  image,
  caption,
}: {
  to: string;
  image: string; // URL or base64 data URI
  caption?: string;
}): Promise<SendMessageResponse> {
  const cleanTo = formatPhoneForGateway(to);
  if (!cleanTo || cleanTo.length < 10) {
    return {
      success: false,
      error: `Invalid recipient phone number: ${to}`,
    };
  }

  const { botUrl, apiKey } = getFreeBotConfig();
  if (!botUrl) {
    return {
      success: false,
      error: 'Free WhatsApp Bot is not configured. Set WHATSAPP_BOT_URL in environment variables.',
    };
  }

  try {
    const res = await fetch(`${botUrl}/send`, {
      method: 'POST',
      headers: buildBotHeaders(apiKey, true),
      body: JSON.stringify({ to: cleanTo, image, caption: caption || '' }),
      signal: AbortSignal.timeout(60_000),
    });

    const data = await res.json().catch(() => ({}));
    if (res.ok && data?.success) {
      return {
        success: true,
        messageId: String(data.messageId || `baileys_${Date.now()}`),
        status: data.status || 'sent',
      };
    }

    return {
      success: false,
      error: data?.error || `Free WhatsApp bot image failed (HTTP ${res.status})`,
    };
  } catch (err: unknown) {
    return {
      success: false,
      error: err instanceof Error ? err.message : 'Unable to reach free WhatsApp bot',
    };
  }
}
