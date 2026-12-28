import { NextResponse } from 'next/server';
import { checkWhatsAppGatewayStatus } from '@/lib/whatsapp-gateway';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const status = await checkWhatsAppGatewayStatus();
    return NextResponse.json(status);
  } catch (err: unknown) {
    return NextResponse.json(
      {
        connected: false,
        authenticated: false,
        provider: 'free-bot',
        error: err instanceof Error ? err.message : 'Internal error checking Free WhatsApp bot status',
      },
      { status: 500 }
    );
  }
}
