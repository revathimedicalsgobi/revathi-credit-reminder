import { IWhatsAppProvider } from './types';
import { MockWhatsAppClient } from './mock-whatsapp-client';
import { FreeBotWhatsAppClient } from './free-bot-client';

let cachedProvider: IWhatsAppProvider | null = null;

/**
 * Returns the active WhatsApp provider instance:
 * 1. Free Self-Hosted Baileys Bot (when WHATSAPP_BOT_URL is configured)
 * 2. Mock WhatsApp Client (fallback when bot URL is not configured)
 */
export function getWhatsAppProvider(): IWhatsAppProvider {
  if (cachedProvider) {
    return cachedProvider;
  }

  const freeBotUrl = process.env.WHATSAPP_BOT_URL;
  if (freeBotUrl && freeBotUrl.trim()) {
    cachedProvider = new FreeBotWhatsAppClient({
      botUrl: freeBotUrl.trim(),
      apiKey: process.env.WHATSAPP_BOT_API_KEY,
    });
    return cachedProvider;
  }

  cachedProvider = new MockWhatsAppClient();
  return cachedProvider;
}

export * from './types';
export * from './mock-whatsapp-client';
export * from './free-bot-client';
