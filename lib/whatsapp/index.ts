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

  const hasFreeBot = Boolean(
    process.env.WHATSAPP_BOT_PRIMARY_URL?.trim() ||
      process.env.WHATSAPP_BOT_BACKUP_URL?.trim() ||
      process.env.WHATSAPP_BOT_URL?.trim()
  );
  if (hasFreeBot) {
    cachedProvider = new FreeBotWhatsAppClient();
    return cachedProvider;
  }

  cachedProvider = new MockWhatsAppClient();
  return cachedProvider;
}

export * from './types';
export * from './mock-whatsapp-client';
export * from './free-bot-client';
