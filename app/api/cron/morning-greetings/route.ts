import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import {
  getContactBook,
  saveContactBook,
  getGreetingsConfig,
  saveGreetingsConfig,
  getTodayIstDateString,
} from '@/lib/contacts-storage';
import { getDailyTamilQuote, buildMorningGreetingCaption } from '@/lib/tamil-quotes';
import {
  checkWhatsAppGatewayStatus,
  sendWhatsAppGatewayImage,
  sendWhatsAppGatewayMessage,
} from '@/lib/whatsapp-gateway';
import { INTERNAL_SETTINGS_NOT_IN } from '@/lib/settings-constants';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function GET(request: NextRequest) {
  return handleMorningGreetings(request);
}

export async function POST(request: NextRequest) {
  return handleMorningGreetings(request);
}

async function handleMorningGreetings(request: NextRequest) {
  try {
    const body = request.method === 'POST' ? await request.json().catch(() => ({})) : {};
    const isTestSend = Boolean(body?.testPhone);
    const isManualRun = Boolean(body?.manualRun);

    // Require CRON_SECRET for scheduled cron invocations (skip for authenticated UI test/manual triggers only if no secret mismatches)
    const expectedSecret = process.env.CRON_SECRET;
    if (expectedSecret && !isTestSend && !isManualRun) {
      const authHeader = request.headers.get('authorization');
      const secretHeader = request.headers.get('x-cron-secret');
      const isBearerValid = authHeader === `Bearer ${expectedSecret}`;
      const isHeaderValid = secretHeader === expectedSecret;
      if (!isBearerValid && !isHeaderValid) {
        return NextResponse.json({ error: 'Unauthorized cron invocation' }, { status: 401 });
      }
    }

    const supabase = createAdminClient();
    const [config, settingsRes] = await Promise.all([
      getGreetingsConfig(),
      supabase
        .from('settings')
        .select('pharmacy_name')
        .not('pharmacy_name', 'in', INTERNAL_SETTINGS_NOT_IN)
        .limit(1)
        .maybeSingle(),
    ]);

    const pharmacyName = settingsRes.data?.pharmacy_name || 'Revathi Medicals and Distributors';
    const { quote } = getDailyTamilQuote(new Date(), config.quote_offset || 0);

    // 1. Single test greeting to Owner / test number
    if (isTestSend) {
      const cleanedTestPhone = String(body.testPhone || '').replace(/[^\d]/g, '');
      if (cleanedTestPhone.length < 10) {
        return NextResponse.json({ success: false, error: 'Enter a valid 10-digit WhatsApp number.' }, { status: 400 });
      }
      const caption = buildMorningGreetingCaption({
        name: body.testName || 'Revathi Medicals',
        quote,
        pharmacyName,
        footer: config.custom_footer,
      });

      const sendRes = config.poster_image
        ? await sendWhatsAppGatewayImage({
            to: cleanedTestPhone,
            image: config.poster_image,
            caption,
            asyncQueue: false,
            source: 'greeting-test',
          })
        : await sendWhatsAppGatewayMessage({
            to: cleanedTestPhone,
            body: caption,
            asyncQueue: false,
            source: 'greeting-test',
          });

      return NextResponse.json({
        success: sendRes.success,
        activeNode: sendRes.activeNode,
        messageId: sendRes.messageId,
        error: sendRes.error,
        quote,
      });
    }

    if (!config.enabled && !body?.force) {
      return NextResponse.json({
        success: true,
        message: 'Morning greetings are currently disabled.',
        queued: 0,
      });
    }

    const contacts = await getContactBook();
    const todayStr = getTodayIstDateString();

    // Filter eligible opted-in contacts not already greeted today (oldest-greeted first for fair rotation)
    const eligible = contacts
      .filter((c) => c.send_morning_greeting && c.last_greeted_date !== todayStr)
      .sort((a, b) => {
        const aDate = a.last_greeted_date || '0000-00-00';
        const bDate = b.last_greeted_date || '0000-00-00';
        return aDate.localeCompare(bDate);
      })
      .slice(0, config.daily_cap);

    if (eligible.length === 0) {
      return NextResponse.json({
        success: true,
        message: 'No pending contacts to greet today (all opted-in contacts already greeted).',
        queued: 0,
      });
    }

    // Fail fast if no WhatsApp bot node is connected (avoids N× timeouts across all contacts)
    const gwStatus = await checkWhatsAppGatewayStatus();
    if (!gwStatus.connected) {
      return NextResponse.json(
        {
          success: false,
          queued: 0,
          error: gwStatus.error || 'No connected WhatsApp bot node available (Shop PC & Render both offline/unlinked).',
        },
        { status: 503 }
      );
    }

    const results = [];
    const greetedIds = new Set<string>();

    // Queue all greetings asynchronously so the bot paces them with configured anti-ban delay (no Vercel timeout!)
    for (const contact of eligible) {
      const caption = buildMorningGreetingCaption({
        name: contact.name,
        quote,
        pharmacyName,
        footer: config.custom_footer,
      });

      const sendRes = config.poster_image
        ? await sendWhatsAppGatewayImage({
            to: contact.whatsapp_number,
            image: config.poster_image,
            caption,
            asyncQueue: true,
            source: 'morning-greeting',
            delayMinSeconds: config.delay_min_seconds,
            delayMaxSeconds: config.delay_max_seconds,
          })
        : await sendWhatsAppGatewayMessage({
            to: contact.whatsapp_number,
            body: caption,
            asyncQueue: true,
            source: 'morning-greeting',
            delayMinSeconds: config.delay_min_seconds,
            delayMaxSeconds: config.delay_max_seconds,
          });

      if (sendRes.success) {
        greetedIds.add(contact.id);
      }

      results.push({
        contactId: contact.id,
        name: contact.name,
        phone: contact.whatsapp_number,
        success: sendRes.success,
        queued: sendRes.queued,
        activeNode: sendRes.activeNode,
        error: sendRes.error,
      });
    }

    // Mark queued contacts as greeted today so duplicate cron pings don't re-send
    if (greetedIds.size > 0) {
      const updatedContacts = contacts.map((c) =>
        greetedIds.has(c.id) ? { ...c, last_greeted_date: todayStr } : c
      );
      await saveContactBook(updatedContacts);
      await saveGreetingsConfig({
        last_run_date: todayStr,
        last_run_count: greetedIds.size,
      });
    }

    const estimatedMinutes = Math.ceil((greetedIds.size * (config.delay_min_seconds || 30)) / 60);

    return NextResponse.json({
      success: true,
      date: todayStr,
      quote,
      queued: greetedIds.size,
      failedToQueue: results.filter((r) => !r.success).length,
      estimatedMinutes,
      results,
    });
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Morning greetings failed' },
      { status: 500 }
    );
  }
}
