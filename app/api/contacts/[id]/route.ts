import { NextRequest, NextResponse } from 'next/server';
import { getContactBook, saveContactBook, normalizeContactPhone, ContactGroup } from '@/lib/contacts-storage';

export const dynamic = 'force-dynamic';

function validGroup(g: unknown): ContactGroup {
  const upper = String(g || 'REGULAR').toUpperCase();
  if (upper === 'CREDIT' || upper === 'VIP' || upper === 'FAMILY') return upper;
  return 'REGULAR';
}

export async function PATCH(request: NextRequest, { params }: { params: { id: string } }) {
  try {
    const body = await request.json();
    const contacts = await getContactBook();
    const idx = contacts.findIndex((c) => c.id === params.id);
    if (idx === -1) {
      return NextResponse.json({ error: 'Contact not found' }, { status: 404 });
    }

    const current = contacts[idx];
    const nextPhone =
      body.whatsapp_number !== undefined || body.phone !== undefined
        ? normalizeContactPhone(body.whatsapp_number ?? body.phone)
        : current.whatsapp_number;

    contacts[idx] = {
      ...current,
      name: body.name !== undefined ? String(body.name).trim() || current.name : current.name,
      whatsapp_number: nextPhone.length >= 10 ? nextPhone : current.whatsapp_number,
      group: body.group !== undefined ? validGroup(body.group) : current.group,
      send_morning_greeting:
        body.send_morning_greeting !== undefined
          ? Boolean(body.send_morning_greeting)
          : current.send_morning_greeting,
      notes: body.notes !== undefined ? (body.notes ? String(body.notes).trim() : null) : current.notes,
      updated_at: new Date().toISOString(),
    };

    await saveContactBook(contacts);
    return NextResponse.json({ success: true, contact: contacts[idx] });
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to update contact' },
      { status: 500 }
    );
  }
}

export async function DELETE(_request: NextRequest, { params }: { params: { id: string } }) {
  try {
    const contacts = await getContactBook();
    const filtered = contacts.filter((c) => c.id !== params.id);
    if (filtered.length === contacts.length) {
      return NextResponse.json({ error: 'Contact not found' }, { status: 404 });
    }
    await saveContactBook(filtered);
    return NextResponse.json({ success: true });
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to delete contact' },
      { status: 500 }
    );
  }
}
