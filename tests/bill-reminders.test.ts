import { describe, it, expect } from 'vitest';
import { getPurchaseRemindersEnabled, enrichPurchaseWithPayments } from '../lib/payment-helpers';
import { CreatePurchaseSchema } from '../lib/validations';
import { AuditLog, Purchase } from '../lib/types';

describe('Per-bill Reminder Notification Setting', () => {
  it('defaults reminders_enabled to true in CreatePurchaseSchema', () => {
    const parsed = CreatePurchaseSchema.parse({
      customer_name: 'Ravi',
      whatsapp_number: '9876543210',
      items: [{ item_name: 'Paracetamol', quantity: 1, mrp: 50, discount: 0 }],
    });
    expect(parsed.reminders_enabled).toBe(true);
    expect(parsed.send_whatsapp).toBe(true);
  });

  it('allows explicitly disabling reminders_enabled on bill creation', () => {
    const parsed = CreatePurchaseSchema.parse({
      customer_name: 'Ravi',
      whatsapp_number: '9876543210',
      items: [{ item_name: 'Paracetamol', quantity: 1, mrp: 50, discount: 0 }],
      reminders_enabled: false,
    });
    expect(parsed.reminders_enabled).toBe(false);
  });

  it('defaults getPurchaseRemindersEnabled to true when no REMINDER_SETTING log exists', () => {
    expect(getPurchaseRemindersEnabled('p1', [])).toBe(true);
  });

  it('respects the latest REMINDER_SETTING audit log entry', () => {
    const logs: AuditLog[] = [
      {
        id: 'l1',
        purchase_id: 'p1',
        previous_status: 'PENDING',
        new_status: 'REMINDER_SETTING',
        notes: JSON.stringify({ type: 'REMINDER_SETTING', reminders_enabled: false }),
        changed_at: '2026-12-29T10:00:00.000Z',
      },
      {
        id: 'l2',
        purchase_id: 'p1',
        previous_status: 'PENDING',
        new_status: 'REMINDER_SETTING',
        notes: JSON.stringify({ type: 'REMINDER_SETTING', reminders_enabled: true }),
        changed_at: '2026-12-29T11:00:00.000Z',
      },
    ];
    expect(getPurchaseRemindersEnabled('p1', [logs[0]])).toBe(false);
    expect(getPurchaseRemindersEnabled('p1', logs)).toBe(true);
  });

  it('does not treat REMINDER_SETTING log as a payment record in enrichPurchaseWithPayments', () => {
    const purchase: Purchase = {
      id: 'p1',
      customer_id: 'c1',
      purchase_date: '2026-12-29T10:00:00.000Z',
      gross_total: 200,
      total_discount: 0,
      amount_payable: 200,
      payment_status: 'PENDING',
      whatsapp_status: 'PENDING',
      created_at: '2026-12-29T10:00:00.000Z',
      updated_at: '2026-12-29T10:00:00.000Z',
    };
    const logs: AuditLog[] = [
      {
        id: 'l1',
        purchase_id: 'p1',
        previous_status: 'PENDING',
        new_status: 'REMINDER_SETTING',
        notes: JSON.stringify({ type: 'REMINDER_SETTING', reminders_enabled: false }),
        changed_at: '2026-12-29T10:00:00.000Z',
      },
    ];

    const enriched = enrichPurchaseWithPayments(purchase, logs);
    expect(enriched.reminders_enabled).toBe(false);
    expect(enriched.paid_amount).toBe(0);
    expect(enriched.balance_due).toBe(200);
    expect(enriched.payments).toHaveLength(0);
    expect(enriched.payment_status).toBe('PENDING');
  });
});
