import { NextRequest, NextResponse } from 'next/server';
import { sendWhatsAppGatewayMessage, sendWhatsAppGatewayImage } from '@/lib/whatsapp-gateway';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { to, message, image, instanceId, token } = body;

    if (!to || (!message && !image)) {
      return NextResponse.json(
        { success: false, error: 'Recipient phone number (to) and message or image are required' },
        { status: 400 }
      );
    }

    const config = instanceId && token ? { instanceId, token } : undefined;

    const result = image
      ? await sendWhatsAppGatewayImage({
          to,
          image,
          caption: message || '',
          config,
        })
      : await sendWhatsAppGatewayMessage({
          to,
          body: message,
          config,
        });

    if (!result.success) {
      return NextResponse.json(result, { status: 400 });
    }

    return NextResponse.json(result);
  } catch (err: any) {
    return NextResponse.json(
      {
        success: false,
        error: err?.message || 'Failed to dispatch WhatsApp message',
      },
      { status: 500 }
    );
  }
}
