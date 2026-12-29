import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { sendWhatsAppGatewayMessage, sendWhatsAppGatewayImage } from '@/lib/whatsapp-gateway';
import { getPendingDaysCount } from '@/lib/utils';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { to, message, image, purchaseId, messageType, requireImage } = body;

    if (!to || (!message && !image)) {
      return NextResponse.json(
        { success: false, error: 'Recipient phone number (to) and message or image are required' },
        { status: 400 }
      );
    }

    // Enforce compulsory bill image + caption — never allow text-only bill sends
    const mustHaveImage = Boolean(requireImage) || messageType === 'PURCHASE_SUMMARY';
    if (mustHaveImage && (!image || typeof image !== 'string' || !image.trim())) {
      return NextResponse.json(
        {
          success: false,
          error: 'Bill image is required. Refusing to send text-only bill without the bill image.',
        },
        { status: 400 }
      );
    }

    const result = image
      ? await sendWhatsAppGatewayImage({
          to,
          image,
          caption: message || '',
          source: messageType === 'PURCHASE_SUMMARY' ? 'purchase-summary-image' : 'api',
        })
      : await sendWhatsAppGatewayMessage({
          to,
          body: message,
          source: messageType === 'PAYMENT_REMINDER' ? 'payment-reminder' : 'api',
        });

    // If linked to a purchase record, persist WhatsApp delivery status & log
    if (purchaseId && typeof purchaseId === 'string') {
      try {
        const supabase = createAdminClient();
        await supabase
          .from('purchases')
          .update({
            whatsapp_status: result.success ? 'SENT' : 'FAILED',
            whatsapp_message_id: result.messageId || null,
            whatsapp_last_sent_at: new Date().toISOString(),
          })
          .eq('id', purchaseId);

        const { data: pRow } = await supabase
          .from('purchases')
          .select('purchase_date')
          .eq('id', purchaseId)
          .maybeSingle();

        await supabase.from('reminder_logs').insert({
          purchase_id: purchaseId,
          pending_days: pRow?.purchase_date ? getPendingDaysCount(pRow.purchase_date) : 0,
          message_type:
            messageType === 'PAYMENT_REMINDER' || messageType === 'PAYMENT_RECEIVED'
              ? messageType
              : 'PURCHASE_SUMMARY',
          whatsapp_message_id: result.messageId || null,
          status: result.success ? 'SENT' : 'FAILED',
          error_message: result.error || null,
        });
      } catch (logErr) {
        console.warn('[WHATSAPP SEND LOG]', logErr);
      }
    }

    if (!result.success) {
      return NextResponse.json(result, { status: 400 });
    }

    return NextResponse.json(result);
  } catch (err: unknown) {
    return NextResponse.json(
      {
        success: false,
        error: err instanceof Error ? err.message : 'Failed to dispatch WhatsApp message',
      },
      { status: 500 }
    );
  }
}
