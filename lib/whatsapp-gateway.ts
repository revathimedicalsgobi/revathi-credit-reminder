/**
 * WhatsApp Gateway Client (UltraMsg Integration)
 * Enables 100% automated direct WhatsApp message dispatching & bulk reminders.
 */

export interface WhatsAppGatewayConfig {
  instanceId?: string;
  token?: string;
}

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
  instanceId?: string;
  error?: string;
}

/**
 * Format phone numbers to international format with country code (defaults to 91 for India)
 */
export function formatPhoneForGateway(phone: string): string {
  let cleaned = phone.replace(/[^\d]/g, '');
  if (cleaned.length === 10) {
    cleaned = '91' + cleaned;
  }
  return cleaned;
}

/**
 * Gets configured UltraMsg instance ID and token
 */
export function getGatewayCredentials(config?: WhatsAppGatewayConfig) {
  const instanceId = config?.instanceId || process.env.ULTRAMSG_INSTANCE_ID || 'instance193144';
  const token = config?.token || process.env.ULTRAMSG_TOKEN || 'wa5p454vsbxagrso';
  return { instanceId, token };
}

/**
 * Check if the configured WhatsApp Gateway (Free Baileys Bot first, then UltraMsg) is connected
 */
export async function checkWhatsAppGatewayStatus(config?: WhatsAppGatewayConfig): Promise<GatewayStatusResponse> {
  const freeBotUrl = (process.env.WHATSAPP_BOT_URL || '').replace(/\/+$/, '');
  const freeBotKey = (process.env.WHATSAPP_BOT_API_KEY || '').trim();

  if (freeBotUrl && !config?.instanceId) {
    try {
      const headers: Record<string, string> = {};
      if (freeBotKey) headers['Authorization'] = `Bearer ${freeBotKey}`;
      const res = await fetch(`${freeBotUrl}/status`, {
        method: 'GET',
        headers,
        cache: 'no-store',
        signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) {
        return {
          connected: false,
          authenticated: false,
          instanceId: 'free-baileys-bot',
          error: `Free bot HTTP ${res.status}`,
        };
      }
      const data = await res.json();
      return {
        connected: Boolean(data?.connected),
        authenticated: Boolean(data?.authenticated),
        status: data?.state || 'disconnected',
        substatus: data?.phone ? `+${data.phone}` : `${data?.sentToday ?? 0}/${data?.dailyLimit ?? 60} today`,
        instanceId: 'free-baileys-bot',
        error: data?.connected ? undefined : (data?.error || `Scan QR at ${freeBotUrl}/qr`),
      };
    } catch (err: any) {
      return {
        connected: false,
        authenticated: false,
        instanceId: 'free-baileys-bot',
        error: err?.message || 'Free WhatsApp bot is offline',
      };
    }
  }

  const { instanceId, token } = getGatewayCredentials(config);

  if (!instanceId || !token) {
    return {
      connected: false,
      authenticated: false,
      error: 'WhatsApp Gateway credentials not configured (Missing instanceId or token)',
    };
  }

  try {
    const url = `https://api.ultramsg.com/${instanceId}/instance/status?token=${token}`;
    const res = await fetch(url, { method: 'GET', cache: 'no-store' });
    
    if (!res.ok) {
      const errText = await res.text();
      return {
        connected: false,
        authenticated: false,
        instanceId,
        error: `Gateway HTTP Error ${res.status}: ${errText}`,
      };
    }

    const data = await res.json();
    const accountStatus = data?.status?.accountStatus || {};
    const status = accountStatus.status || '';
    const substatus = accountStatus.substatus || '';

    const isAuth = status === 'authenticated';
    const isConn = (substatus === 'connected' || isAuth) && !data?.error;

    return {
      connected: isConn,
      authenticated: isAuth,
      status,
      substatus,
      instanceId,
      error: data?.error || (isConn ? undefined : 'UltraMsg instance disconnected'),
    };
  } catch (err: any) {
    return {
      connected: false,
      authenticated: false,
      instanceId,
      error: err?.message || 'Failed to connect to WhatsApp Gateway API',
    };
  }
}

/**
 * Send an automated WhatsApp message directly to a recipient phone number
 */
export async function sendWhatsAppGatewayMessage({
  to,
  body,
  config,
}: {
  to: string;
  body: string;
  config?: WhatsAppGatewayConfig;
}): Promise<SendMessageResponse> {
  const cleanTo = formatPhoneForGateway(to);
  if (!cleanTo || cleanTo.length < 10) {
    return {
      success: false,
      error: `Invalid recipient phone number: ${to}`,
    };
  }

  // Prefer Free Self-Hosted Baileys Bot whenever configured
  const freeBotUrl = (process.env.WHATSAPP_BOT_URL || '').replace(/\/+$/, '');
  const freeBotKey = (process.env.WHATSAPP_BOT_API_KEY || '').trim();
  if (freeBotUrl && !config?.instanceId) {
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (freeBotKey) headers['Authorization'] = `Bearer ${freeBotKey}`;
      const res = await fetch(`${freeBotUrl}/send`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ to: cleanTo, message: body }),
        signal: AbortSignal.timeout(30_000),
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
        error: data?.error || `Free WhatsApp bot failed (${res.status})`,
      };
    } catch (err: any) {
      return {
        success: false,
        error: err?.message || 'Unable to reach free WhatsApp bot',
      };
    }
  }

  const { instanceId, token } = getGatewayCredentials(config);

  if (!instanceId || !token) {
    return {
      success: false,
      error: 'WhatsApp Gateway not configured. Missing instanceId or token.',
    };
  }

  try {
    const url = `https://api.ultramsg.com/${instanceId}/messages/chat`;
    const params = new URLSearchParams();
    params.append('token', token);
    params.append('to', cleanTo);
    params.append('body', body);

    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: params.toString(),
    });

    const data = await res.json();

    if (data?.sent === 'true' || data?.sent === true || data?.id) {
      return {
        success: true,
        messageId: String(data?.id || data?.message || 'sent'),
        status: 'sent',
      };
    }

    return {
      success: false,
      error: data?.error || data?.message || 'Failed to send WhatsApp message via gateway',
    };
  } catch (err: any) {
    return {
      success: false,
      error: err?.message || 'Network error calling WhatsApp Gateway',
    };
  }
}

/**
 * Send an automated WhatsApp image message directly to a recipient phone number
 */
export async function sendWhatsAppGatewayImage({
  to,
  image,
  caption,
  config,
}: {
  to: string;
  image: string; // URL or base64 data URI
  caption?: string;
  config?: WhatsAppGatewayConfig;
}): Promise<SendMessageResponse> {
  const cleanTo = formatPhoneForGateway(to);
  if (!cleanTo || cleanTo.length < 10) {
    return {
      success: false,
      error: `Invalid recipient phone number: ${to}`,
    };
  }

  // Prefer Free Self-Hosted Baileys Bot whenever configured
  const freeBotUrl = (process.env.WHATSAPP_BOT_URL || '').replace(/\/+$/, '');
  const freeBotKey = (process.env.WHATSAPP_BOT_API_KEY || '').trim();
  if (freeBotUrl && !config?.instanceId) {
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (freeBotKey) headers['Authorization'] = `Bearer ${freeBotKey}`;
      const res = await fetch(`${freeBotUrl}/send`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ to: cleanTo, image, caption: caption || '' }),
        signal: AbortSignal.timeout(30_000),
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
        error: data?.error || `Free WhatsApp bot image failed (${res.status})`,
      };
    } catch (err: any) {
      return {
        success: false,
        error: err?.message || 'Unable to reach free WhatsApp bot',
      };
    }
  }

  const { instanceId, token } = getGatewayCredentials(config);

  if (!instanceId || !token) {
    return {
      success: false,
      error: 'WhatsApp Gateway not configured. Missing instanceId or token.',
    };
  }

  try {
    const url = `https://api.ultramsg.com/${instanceId}/messages/image`;
    const params = new URLSearchParams();
    params.append('token', token);
    params.append('to', cleanTo);
    params.append('image', image);
    if (caption) {
      params.append('caption', caption);
    }

    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: params.toString(),
    });

    const data = await res.json();

    if (data?.sent === 'true' || data?.sent === true || data?.id) {
      return {
        success: true,
        messageId: String(data?.id || data?.message || 'sent'),
        status: 'sent',
      };
    }

    return {
      success: false,
      error: data?.error || data?.message || 'Failed to send WhatsApp image via gateway',
    };
  } catch (err: any) {
    return {
      success: false,
      error: err?.message || 'Network error calling WhatsApp Gateway',
    };
  }
}

