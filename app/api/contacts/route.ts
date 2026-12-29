import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import {
  getContactBook,
  saveContactBook,
  normalizeContactPhone,
  ContactBookEntry,
  ContactGroup,
} from '@/lib/contacts-storage';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

function validGroup(g: unknown): ContactGroup {
  const upper = String(g || 'REGULAR').toUpperCase();
  if (upper === 'CREDIT' || upper === 'VIP' || upper === 'FAMILY') return upper;
  return 'REGULAR';
}

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const search = (searchParams.get('search') || '').trim().toLowerCase();
    const group = (searchParams.get('group') || 'ALL').toUpperCase();

    const allContacts = await getContactBook();
    const stats = {
      total: allContacts.length,
      greetingEnabled: allContacts.filter((c) => c.send_morning_greeting).length,
      credit: allContacts.filter((c) => c.group === 'CREDIT').length,
      vip: allContacts.filter((c) => c.group === 'VIP').length,
      regular: allContacts.filter((c) => c.group === 'REGULAR').length,
      family: allContacts.filter((c) => c.group === 'FAMILY').length,
    };

    let filtered = allContacts;
    if (group !== 'ALL') {
      filtered = filtered.filter((c) => c.group === group);
    }
    if (search) {
      filtered = filtered.filter(
        (c) =>
          c.name.toLowerCase().includes(search) ||
          c.whatsapp_number.includes(search) ||
          (c.notes && c.notes.toLowerCase().includes(search))
      );
    }

    filtered.sort((a, b) => a.name.localeCompare(b.name));
    return NextResponse.json({ contacts: filtered, stats });
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to load contacts' },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const contacts = await getContactBook();
    const byLast10 = new Map<string, number>();
    contacts.forEach((c, idx) => byLast10.set(c.whatsapp_number.slice(-10), idx));
    const now = new Date().toISOString();

    // 1. One-click sync from billing `customers` table
    if (body?.action === 'syncFromCustomers') {
      const supabase = createAdminClient();
      const { data: billingCustomers, error } = await supabase
        .from('customers')
        .select('name, whatsapp_number');
      if (error) throw error;

      let added = 0;
      let skipped = 0;

      for (const bc of billingCustomers || []) {
        const phone = normalizeContactPhone(bc.whatsapp_number || '');
        if (phone.length < 10) {
          skipped++;
          continue;
        }
        const key = phone.slice(-10);
        if (byLast10.has(key)) {
          skipped++;
          continue;
        }
        contacts.push({
          id: `ct_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          name: (bc.name || 'Customer').trim(),
          whatsapp_number: phone,
          group: 'CREDIT',
          send_morning_greeting: true,
          last_greeted_date: null,
          notes: 'Synced from Billing Customers',
          created_at: now,
          updated_at: now,
        });
        byLast10.set(key, contacts.length - 1);
        added++;
      }

      if (added > 0) await saveContactBook(contacts);
      return NextResponse.json({ success: true, added, skipped, total: contacts.length });
    }

    // 2. Bulk import array of { name, phone / whatsapp_number, group }
    if (Array.isArray(body?.contacts)) {
      let added = 0;
      let updated = 0;
      let skipped = 0;

      for (const item of body.contacts) {
        const phone = normalizeContactPhone(item.whatsapp_number || item.phone || '');
        const name = String(item.name || '').trim();
        if (!name || phone.length < 10) {
          skipped++;
          continue;
        }
        const key = phone.slice(-10);
        if (byLast10.has(key)) {
          const idx = byLast10.get(key)!;
          contacts[idx] = {
            ...contacts[idx],
            name,
            group: item.group ? validGroup(item.group) : contacts[idx].group,
            updated_at: now,
          };
          updated++;
        } else {
          contacts.push({
            id: `ct_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
            name,
            whatsapp_number: phone,
            group: validGroup(item.group),
            send_morning_greeting: item.send_morning_greeting !== false,
            last_greeted_date: null,
            notes: item.notes ? String(item.notes).trim() : null,
            created_at: now,
            updated_at: now,
          });
          byLast10.set(key, contacts.length - 1);
          added++;
        }
      }

      await saveContactBook(contacts);
      return NextResponse.json({ success: true, added, updated, skipped, total: contacts.length });
    }

    // 3. Single contact creation
    const name = String(body?.name || '').trim();
    const phone = normalizeContactPhone(body?.whatsapp_number || body?.phone || '');
    if (!name || phone.length < 10) {
      return NextResponse.json(
        { error: 'Valid name and 10-digit WhatsApp number are required' },
        { status: 400 }
      );
    }

    const key = phone.slice(-10);
    if (byLast10.has(key)) {
      return NextResponse.json(
        { error: 'A contact with this WhatsApp number already exists' },
        { status: 409 }
      );
    }

    const entry: ContactBookEntry = {
      id: `ct_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      name,
      whatsapp_number: phone,
      group: validGroup(body?.group),
      send_morning_greeting: body?.send_morning_greeting !== false,
      last_greeted_date: null,
      notes: body?.notes ? String(body.notes).trim() : null,
      created_at: now,
      updated_at: now,
    };

    contacts.push(entry);
    await saveContactBook(contacts);
    return NextResponse.json({ success: true, contact: entry });
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to save contact' },
      { status: 500 }
    );
  }
}
