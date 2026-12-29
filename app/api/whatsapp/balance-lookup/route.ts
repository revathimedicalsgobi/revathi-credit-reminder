import { NextRequest, NextResponse } from 'next/server';
import crypto from 'node:crypto';
import { INTERNAL_SETTINGS_NOT_IN } from '@/lib/settings-constants';
import { createAdminClient } from '@/lib/supabase/admin';
import { formatINR, roundToTwoDecimals } from '@/lib/calculations';
import { enrichPurchaseWithPayments } from '@/lib/payment-helpers';
import { formatCustomerSalutation } from '@/lib/whatsapp-share';
import { formatShortDate } from '@/lib/utils';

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

  if (expectedKeys.length === 0) return false; // Refuse unconfigured lookups so customer data stays private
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

export async function GET(request: NextRequest) {
  try {
    if (!isValidBotKey(request)) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const rawPhone = (searchParams.get('phone') || '').replace(/[^\d]/g, '');
    if (rawPhone.length < 10) {
      return NextResponse.json({ error: 'Invalid phone number' }, { status: 400 });
    }

    const last10 = rawPhone.slice(-10);
    const supabase = createAdminClient();

    // Find matching saved credit customer by last 10 digits
    const [{ data: customers }, { data: settings }] = await Promise.all([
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
    ]);

    const customer = customers?.[0];
    if (!customer) {
      // Unknown number — bot silently ignores strangers
      return NextResponse.json({ found: false }, { status: 404 });
    }

    const { data: purchases } = await supabase
      .from('purchases')
      .select('id, bill_number, purchase_date, amount_payable, payment_status, paid_amount, audit_logs(*)')
      .eq('customer_id', customer.id)
      .neq('payment_status', 'PAID')
      .order('purchase_date', { ascending: true });

    let totalDue = 0;
    const pendingLines: string[] = [];

    for (const p of purchases || []) {
      const enriched = enrichPurchaseWithPayments(p as any, p.audit_logs || []);
      const bal = roundToTwoDecimals(Number(enriched.balance_due || 0));
      if (bal > 0) {
        totalDue += bal;
        const bNo = enriched.bill_number || `BILL-${p.id.slice(0, 4).toUpperCase()}`;
        pendingLines.push(`  • ${bNo} (${formatShortDate(p.purchase_date)}): *${formatINR(bal)}*`);
      }
    }

    totalDue = roundToTwoDecimals(totalDue);
    const pharmacyName = settings?.pharmacy_name || 'Revathi Medicals and Distributors';
    const upiId = settings?.upi_id || '';
    const greeting = formatCustomerSalutation(customer.name);

    const reply =
      totalDue <= 0
        ? `━━━━━━━━━━━━━━━━━━━━━━━\n🏥 *${pharmacyName.toUpperCase()}*\n━━━━━━━━━━━━━━━━━━━━━━━\n\nHello *${greeting}*,\n\n✨ *Your account has ₹0 pending balance!* All bills are settled.\n\nThank you for choosing *${pharmacyName}*! 🙏`
        : `━━━━━━━━━━━━━━━━━━━━━━━\n🏥 *${pharmacyName.toUpperCase()}*\n📋 *ACCOUNT BALANCE SUMMARY*\n━━━━━━━━━━━━━━━━━━━━━━━\n\nHello *${greeting}*,\n\nHere is your current pending credit balance:\n\n${pendingLines.join('\n')}\n───────────────────────\n🔴 *Total Pending Balance:* *${formatINR(totalDue)}*\n───────────────────────${upiId ? `\n💳 *UPI ID:* \`${upiId}\`` : ''}\n\nThank you for choosing *${pharmacyName}*! 🙏`;

    return NextResponse.json({
      found: true,
      customerName: customer.name,
      pendingBillsCount: pendingLines.length,
      totalDue,
      reply,
    });
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Balance lookup failed' },
      { status: 500 }
    );
  }
}
