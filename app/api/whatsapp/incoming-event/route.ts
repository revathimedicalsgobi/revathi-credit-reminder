import { NextRequest, NextResponse } from 'next/server';
import crypto from 'node:crypto';
import { createAdminClient } from '@/lib/supabase/admin';
import { formatINR, roundToTwoDecimals } from '@/lib/calculations';
import { enrichPurchaseWithPayments } from '@/lib/payment-helpers';
import { addPaymentReply, getPaymentReplies } from '@/lib/payment-replies-storage';
import { getGreetingsConfig } from '@/lib/contacts-storage';
import { DEFAULT_OWNER_WHATSAPP, INTERNAL_SETTINGS_NOT_IN } from '@/lib/settings-constants';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

function isValidBotKey(req: NextRequest): boolean {
  const expectedKeys = [
    process.env.WHATSAPP_BOT_API_KEY,
    process.env.WHATSAPP_BOT_PRIMARY_API_KEY,
    process.env.WHATSAPP_BOT_BACKUP_API_KEY,
  ]
    .map((k) => (k || '').trim())
    .filter(Boolean);

  if (expectedKeys.length === 0) return false;
  const provided = String(
    req.headers.get('x-bot-key') ||
      (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '')
  ).trim();
  if (!provided) return false;

  return expectedKeys.some((expected) => {
    try {
      return crypto.timingSafeEqual(Buffer.from(provided), Buffer.from(expected));
    } catch {
      return false;
    }
  });
}

async function lookupCustomerContext(phone: string) {
  const last10 = phone.replace(/[^\d]/g, '').slice(-10);
  const supabase = createAdminClient();

  const [{ data: customers }, { data: settings }, greetingsConfig] = await Promise.all([
    supabase
      .from('customers')
      .select('id, name, whatsapp_number')
      .ilike('whatsapp_number', `%${last10}`),
    supabase
      .from('settings')
      .select('pharmacy_name, upi_id')
      .not('pharmacy_name', 'in', INTERNAL_SETTINGS_NOT_IN)
      .limit(1)
      .maybeSingle(),
    getGreetingsConfig(),
  ]);

  const customer = customers?.[0] || null;
  let totalDue = 0;
  let pendingBillsCount = 0;

  if (customer) {
    const { data: purchases } = await supabase
      .from('purchases')
      .select('id, amount_payable, payment_status, paid_amount, audit_logs(*)')
      .eq('customer_id', customer.id)
      .neq('payment_status', 'PAID');

    for (const p of purchases || []) {
      const enriched = enrichPurchaseWithPayments(p as any, p.audit_logs || []);
      const bal = roundToTwoDecimals(Number(enriched.balance_due || 0));
      if (bal > 0) {
        totalDue += bal;
        pendingBillsCount += 1;
      }
    }
  }

  return {
    customer,
    totalDue: roundToTwoDecimals(totalDue),
    pendingBillsCount,
    pharmacyName: settings?.pharmacy_name || 'Revathi Medicals and Distributors',
    upiId: settings?.upi_id || '',
    ownerPhone: greetingsConfig.owner_whatsapp_number || DEFAULT_OWNER_WHATSAPP,
  };
}

/**
 * GET /api/whatsapp/incoming-event — Returns recent customer payment replies & screenshot alerts for the UI
 */
export async function GET() {
  try {
    const replies = await getPaymentReplies();
    return NextResponse.json({ replies });
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to load customer replies' },
      { status: 500 }
    );
  }
}

/**
 * POST /api/whatsapp/incoming-event — Called by the WhatsApp bot when a customer replies to a reminder
 * Events: REPLY_ALREADY_PAID | REPLY_WILL_PAY | PAYMENT_SCREENSHOT
 */
export async function POST(request: NextRequest) {
  try {
    if (!isValidBotKey(request)) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const body = await request.json();
    const { phone, eventType, messageText, hasImage = false } = body || {};

    if (!phone || !eventType) {
      return NextResponse.json({ error: 'phone and eventType are required' }, { status: 400 });
    }

    const cleanPhone = String(phone).replace(/[^\d]/g, '');
    const ctx = await lookupCustomerContext(cleanPhone);
    const displayName = ctx.customer?.name || `+${cleanPhone}`;
    const dueStr = ctx.totalDue > 0 ? formatINR(ctx.totalDue) : '₹0';

    if (eventType === 'REPLY_ALREADY_PAID') {
      await addPaymentReply({
        phone: cleanPhone,
        customer_id: ctx.customer?.id || null,
        customer_name: displayName,
        reply_type: 'ALREADY_PAID',
        message_text: messageText || 'Already Paid',
        total_pending_due: ctx.totalDue,
        has_screenshot: false,
        owner_notified: false,
      });

      const reply = `நன்றி *${displayName}*! 🙏

உங்கள் *Payment Screenshot* (GPay / PhonePe / Paytm / UPI) அல்லது *Transaction ID*-ஐ இங்கே அனுப்பவும்.

📸 *Kindly send your payment screenshot here.*
சரிபார்த்ததும் உடனே அதிகாரப்பூர்வ ரசீது (Receipt) அனுப்புகிறோம்! ✅

— *${ctx.pharmacyName}*`;

      return NextResponse.json({
        success: true,
        reply,
        awaitScreenshot: true,
        ownerPhone: ctx.ownerPhone,
        ownerAlertText: `🔔 *ALREADY PAID REPLY*\n\n👤 *Customer:* ${displayName}\n📞 *Phone:* +${cleanPhone}\n💰 *Pending Balance:* ${dueStr}\n💬 *Reply:* "${messageText || '1 - Already Paid'}"\n\n⏳ Customer-இடம் Payment Screenshot கேட்கப்பட்டுள்ளது.`,
      });
    }

    if (eventType === 'REPLY_WILL_PAY') {
      await addPaymentReply({
        phone: cleanPhone,
        customer_id: ctx.customer?.id || null,
        customer_name: displayName,
        reply_type: 'WILL_PAY',
        message_text: messageText || 'I will Pay',
        total_pending_due: ctx.totalDue,
        has_screenshot: false,
        owner_notified: true,
      });

      const upiLine = ctx.upiId ? `\n\n💳 *UPI ID:* \`${ctx.upiId}\`` : '';
      const reply = `நன்றி *${displayName}*! 🙏

உங்கள் பதிலைப் பதிவு செய்துவிட்டோம். உங்கள் வசதிக்கேற்ப நிலுவைத் தொகை${ctx.totalDue > 0 ? ` (*${dueStr}*)` : ''}-ஐச் செலுத்தலாம்.${upiLine}

பணம் செலுத்தியதும் *"1"* அல்லது *Payment Screenshot* அனுப்பவும்.

— *${ctx.pharmacyName}*`;

      return NextResponse.json({
        success: true,
        reply,
        awaitScreenshot: false,
        ownerPhone: ctx.ownerPhone,
        ownerAlertText: `🕒 *I WILL PAY REPLY*\n\n👤 *Customer:* ${displayName}\n📞 *Phone:* +${cleanPhone}\n💰 *Pending Balance:* ${dueStr}\n💬 *Reply:* "${messageText || '2 - I will Pay'}"`,
      });
    }

    if (eventType === 'PAYMENT_SCREENSHOT') {
      await addPaymentReply({
        phone: cleanPhone,
        customer_id: ctx.customer?.id || null,
        customer_name: displayName,
        reply_type: 'SCREENSHOT_RECEIVED',
        message_text: messageText || (hasImage ? 'Payment screenshot attached' : 'Transaction details received'),
        total_pending_due: ctx.totalDue,
        has_screenshot: Boolean(hasImage),
        owner_notified: true,
      });

      const reply = `நன்றி *${displayName}*! ✅

உங்கள் *Payment ${hasImage ? 'Screenshot' : 'விவரம்'}* கிடைத்துவிட்டது. எங்கள் குழு சரிபார்த்து விரைவில் அதிகாரப்பூர்வ ரசீது (Receipt) அனுப்புவோம்! 🙏

— *${ctx.pharmacyName}*`;

      const ownerAlertText = `✅ *PAYMENT ${hasImage ? 'SCREENSHOT' : 'DETAILS'} RECEIVED!*\n\n👤 *Customer:* ${displayName}\n📞 *Phone:* +${cleanPhone}\n💰 *Pending Balance:* ${dueStr}${messageText ? `\n📝 *Note / Txn ID:* ${messageText}` : ''}\n\n👉 சரிபார்த்து App-ல் *Mark Paid* செய்யவும்!`;

      return NextResponse.json({
        success: true,
        reply,
        awaitScreenshot: false,
        ownerPhone: ctx.ownerPhone,
        ownerAlertText,
      });
    }

    return NextResponse.json({ error: 'Unknown eventType' }, { status: 400 });
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to handle incoming WhatsApp event' },
      { status: 500 }
    );
  }
}
