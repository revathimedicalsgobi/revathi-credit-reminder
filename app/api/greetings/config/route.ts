import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { getGreetingsConfig, saveGreetingsConfig } from '@/lib/contacts-storage';
import {
  getDailyTamilQuote,
  buildMorningGreetingCaption,
  TAMIL_MOTIVATIONAL_QUOTES,
} from '@/lib/tamil-quotes';
import { INTERNAL_SETTINGS_NOT_IN } from '@/lib/settings-constants';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function GET() {
  try {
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
    const todayQuote = getDailyTamilQuote(new Date(), config.quote_offset || 0);
    const previewCaption = buildMorningGreetingCaption({
      name: 'Customer',
      quote: todayQuote.quote,
      pharmacyName,
      footer: config.custom_footer,
    });

    return NextResponse.json({
      config,
      pharmacyName,
      todayQuote,
      previewCaption,
      totalQuotes: TAMIL_MOTIVATIONAL_QUOTES.length,
    });
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to load greetings config' },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();

    // Guard against huge uncompressed uploads (> 1.5 MB data URL)
    if (typeof body.poster_image === 'string' && body.poster_image.length > 1_500_000) {
      return NextResponse.json(
        { error: 'Poster image is too large. Please upload a smaller image (under ~1 MB).' },
        { status: 400 }
      );
    }

    const saved = await saveGreetingsConfig({
      ...(body.enabled !== undefined ? { enabled: Boolean(body.enabled) } : {}),
      ...(body.daily_cap !== undefined ? { daily_cap: Number(body.daily_cap) } : {}),
      ...(body.delay_min_seconds !== undefined ? { delay_min_seconds: Number(body.delay_min_seconds) } : {}),
      ...(body.delay_max_seconds !== undefined ? { delay_max_seconds: Number(body.delay_max_seconds) } : {}),
      ...(body.poster_image !== undefined ? { poster_image: body.poster_image || null } : {}),
      ...(body.custom_footer !== undefined ? { custom_footer: String(body.custom_footer).trim() } : {}),
      ...(body.owner_whatsapp_number !== undefined
        ? { owner_whatsapp_number: String(body.owner_whatsapp_number).trim() }
        : {}),
      ...(body.quote_offset !== undefined ? { quote_offset: Number(body.quote_offset) || 0 } : {}),
    });

    return NextResponse.json({ success: true, config: saved });
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to save greetings config' },
      { status: 500 }
    );
  }
}
