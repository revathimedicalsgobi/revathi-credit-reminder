import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { checkWhatsAppGatewayStatus, sendWhatsAppGatewayMessage } from '@/lib/whatsapp-gateway';
import { buildWhatsAppReminderText } from '@/lib/whatsapp-share';
import { computePurchasePaymentDetails, getPurchaseRemindersEnabled } from '@/lib/payment-helpers';
import { getPendingDaysCount } from '@/lib/utils';
import { INTERNAL_SETTINGS_NOT_IN } from '@/lib/settings-constants';
import { getTodayIstDateString } from '@/lib/contacts-storage';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function GET(request: NextRequest) {
  return handleDailyReminders(request);
}

export async function POST(request: NextRequest) {
  return handleDailyReminders(request);
}

async function handleDailyReminders(request: NextRequest) {
  try {
    const authHeader = request.headers.get('authorization');
    const secretHeader = request.headers.get('x-cron-secret');
    const expectedSecret = process.env.CRON_SECRET;

    if (expectedSecret) {
      const isBearerValid = authHeader === `Bearer ${expectedSecret}`;
      const isHeaderValid = secretHeader === expectedSecret;
      if (!isBearerValid && !isHeaderValid) {
        return NextResponse.json({ error: 'Unauthorized cron invocation' }, { status: 401 });
      }
    }

    const supabase = createAdminClient();

    const { data: settings } = await supabase
      .from('settings')
      .select('*')
      .not('pharmacy_name', 'in', INTERNAL_SETTINGS_NOT_IN)
      .limit(1)
      .maybeSingle();

    const remindersEnabled = settings?.reminders_enabled ?? true;
    const maxReminderDays = settings?.max_reminder_days ?? 30;
    const pharmacyName = settings?.pharmacy_name || 'Revathi Medicals and Distributors';
    const upiId = settings?.upi_id || null;

    if (!remindersEnabled) {
      return NextResponse.json({
        message: 'Daily reminders are currently disabled in settings',
        processed: 0,
      });
    }

    const { data: pendingPurchases, error: fetchErr } = await supabase
      .from('purchases')
      .select('*, customer:customers(*), audit_logs(*)')
      .eq('payment_status', 'PENDING');

    if (fetchErr) {
      throw fetchErr;
    }

    const todayStr = getTodayIstDateString();
    const results = [];
    let botChecked = false;
    let botUnavailableError: string | null = null;

    for (const purchase of pendingPurchases || []) {
      const pendingDays = getPendingDaysCount(purchase.purchase_date);
      if (pendingDays < 1 || pendingDays > maxReminderDays) {
        continue;
      }

      const paymentDetails = computePurchasePaymentDetails(purchase, purchase.audit_logs || []);
      if (paymentDetails.balance_due <= 0) {
        continue;
      }

      // Skip bills where reminder notification was disabled during bill creation / on bill page
      if (!getPurchaseRemindersEnabled(purchase.id, purchase.audit_logs || [])) {
        continue;
      }

      const { data: existingLog } = await supabase
        .from('reminder_logs')
        .select('id')
        .eq('purchase_id', purchase.id)
        .eq('reminder_date', todayStr)
        .eq('message_type', 'PAYMENT_REMINDER')
        .maybeSingle();

      if (existingLog) {
        continue;
      }

      // Check gateway connectivity once right before the first actual send
      if (!botChecked) {
        botChecked = true;
        const gwStatus = await checkWhatsAppGatewayStatus();
        if (!gwStatus.connected) {
          botUnavailableError =
            gwStatus.error || 'No connected WhatsApp bot node available (Shop PC & Render both offline/unlinked).';
          break;
        }
      }

      const phone = purchase.customer?.whatsapp_number || '';
      const reminderText = buildWhatsAppReminderText({
        customerName: purchase.customer?.name || 'Customer',
        recipientPhone: phone,
        purchaseDate: purchase.purchase_date,
        pendingDays,
        amountPending: paymentDetails.balance_due,
        totalBillAmount: Number(purchase.amount_payable),
        paidAmount: paymentDetails.paid_amount,
        pharmacyName,
        upiId,
      });

      // Enqueue asynchronously so bot sends 1 reminder every 30–40s without Vercel timing out
      const sendResult = await sendWhatsAppGatewayMessage({
        to: phone,
        body: reminderText,
        asyncQueue: true,
        source: 'daily-reminder-10am',
      });

      await supabase.from('reminder_logs').upsert(
        {
          purchase_id: purchase.id,
          reminder_date: todayStr,
          pending_days: pendingDays,
          message_type: 'PAYMENT_REMINDER',
          whatsapp_message_id: sendResult.messageId || null,
          status: sendResult.success ? 'SENT' : 'FAILED',
          error_message: sendResult.error || null,
        },
        { onConflict: 'purchase_id,reminder_date,message_type' }
      );

      results.push({
        purchaseId: purchase.id,
        customer: purchase.customer?.name,
        pendingDays,
        amountDue: paymentDetails.balance_due,
        success: sendResult.success,
        queued: sendResult.queued,
        activeNode: sendResult.activeNode,
        messageId: sendResult.messageId,
        error: sendResult.error,
      });
    }

    if (botUnavailableError) {
      return NextResponse.json(
        {
          success: false,
          executionTime: new Date().toISOString(),
          remindersQueuedCount: 0,
          failuresCount: 0,
          error: botUnavailableError,
        },
        { status: 503 }
      );
    }

    return NextResponse.json({
      success: true,
      executionTime: new Date().toISOString(),
      remindersQueuedCount: results.filter((r) => r.success).length,
      failuresCount: results.filter((r) => !r.success).length,
      details: results,
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Cron execution failed';
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
