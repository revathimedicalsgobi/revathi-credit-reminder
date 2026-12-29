import { NextRequest, NextResponse } from 'next/server';
import { INTERNAL_SETTINGS_NOT_IN } from '@/lib/settings-constants';
import { createAdminClient } from '@/lib/supabase/admin';
import { CreatePurchaseSchema, normalizeWhatsAppNumber } from '@/lib/validations';
import { calculatePurchaseSummary } from '@/lib/calculations';
import {
  computePurchasePaymentDetails,
  enrichPurchaseWithPayments,
  buildChronologicalBillNumberMap,
  getNextSeriesBillNumberFromList,
} from '@/lib/payment-helpers';
import { getWhatsAppProvider } from '@/lib/whatsapp';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function GET(request: NextRequest) {
  try {
    const supabase = createAdminClient();
    const { searchParams } = new URL(request.url);
    const status = searchParams.get('status');
    const search = searchParams.get('search')?.trim();
    const limit = Math.min(parseInt(searchParams.get('limit') || '50', 10) || 50, 200);
    const includeItems = searchParams.get('includeItems') === 'true';

    const selectFields = includeItems
      ? `*, customer:customers(*), items:purchase_items(*), audit_logs(*)`
      : `*, customer:customers(id, name, whatsapp_number), audit_logs(id, purchase_id, previous_status, new_status, notes, changed_at)`;

    let query = supabase
      .from('purchases')
      .select(selectFields)
      .order('purchase_date', { ascending: false })
      .limit(limit);

    if (status && status === 'PAID') {
      query = query.eq('payment_status', 'PAID');
    } else if (status && status === 'PENDING') {
      query = query.eq('payment_status', 'PENDING');
    }

    const { data: purchases, error } = await query;

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    const purchaseList = (purchases || []) as any[];

    // Only scan all purchases for chronological bill numbers when at least one row lacks bill_number
    const needsFallbackBillNumbers = purchaseList.some((p) => !p.bill_number || !String(p.bill_number).trim());
    let billNumberMap = new Map<string, string>();
    if (needsFallbackBillNumbers) {
      const [allPurchasesRefRes, allBillLogsRes] = await Promise.all([
        supabase
          .from('purchases')
          .select('id, created_at, purchase_date, bill_number')
          .order('created_at', { ascending: true }),
        supabase
          .from('audit_logs')
          .select('id, purchase_id, new_status, notes')
          .eq('new_status', 'BILL_NUMBER'),
      ]);
      billNumberMap = buildChronologicalBillNumberMap(allPurchasesRefRes.data || [], allBillLogsRes.data || []);
    }

    // Enrich with computed partial payments and chronological series bill number
    const enrichedPurchases = purchaseList.map((p) => {
      const assignedBillNo = billNumberMap.get(p.id) || p.bill_number;
      return enrichPurchaseWithPayments(p, p.audit_logs || [], assignedBillNo);
    });

    let filtered = enrichedPurchases;

    // Further status filtering if requested specifically for PARTIAL
    if (status === 'PARTIAL') {
      filtered = filtered.filter((p) => p.payment_status === 'PARTIAL');
    } else if (status === 'PENDING') {
      // Pending tab includes both fully pending and partially paid
      filtered = filtered.filter((p) => p.payment_status === 'PENDING' || p.payment_status === 'PARTIAL');
    } else if (status === 'PAID') {
      filtered = filtered.filter((p) => p.payment_status === 'PAID');
    }

    if (search) {
      const searchLower = search.toLowerCase();
      filtered = filtered.filter((p) => {
        const custName = p.customer?.name?.toLowerCase() || '';
        const custPhone = p.customer?.whatsapp_number || '';
        const billNo = (p.bill_number || '').toLowerCase();
        const id = p.id || '';
        return (
          custName.includes(searchLower) ||
          custPhone.includes(search) ||
          billNo.includes(searchLower) ||
          id.includes(search)
        );
      });
    }

    return NextResponse.json({ purchases: filtered });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Failed to fetch purchases';
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const supabase = createAdminClient();
    const body = await request.json();

    const validationResult = CreatePurchaseSchema.safeParse(body);
    if (!validationResult.success) {
      return NextResponse.json(
        {
          error: 'Validation failed',
          details: validationResult.error.flatten().fieldErrors,
        },
        { status: 400 }
      );
    }

    const {
      customer_name,
      whatsapp_number,
      items,
      send_whatsapp,
      reminders_enabled = true,
      bill_number: inputBillNumber,
    } = validationResult.data;
    const normalizedPhone = normalizeWhatsAppNumber(whatsapp_number);

    let effectiveBillNumber = inputBillNumber && inputBillNumber.trim();
    if (!effectiveBillNumber) {
      // Determine next continuous ascending series number from existing purchases
      const { data: allPurchasesRef } = await supabase
        .from('purchases')
        .select('id, created_at, bill_number')
        .order('created_at', { ascending: true });

      const { data: allBillLogs } = await supabase
        .from('audit_logs')
        .select('id, purchase_id, new_status, notes')
        .eq('new_status', 'BILL_NUMBER');

      effectiveBillNumber = getNextSeriesBillNumberFromList(allPurchasesRef || [], allBillLogs || []);
    }

    const calculated = calculatePurchaseSummary(items);
    if (calculated.items.length === 0) {
      return NextResponse.json({ error: 'At least one valid item is required' }, { status: 400 });
    }

    const { data: existingCustomer } = await supabase
      .from('customers')
      .select('*')
      .eq('whatsapp_number', normalizedPhone)
      .maybeSingle();

    let customerId = existingCustomer?.id;

    if (!existingCustomer) {
      const { data: newCustomer, error: customerErr } = await supabase
        .from('customers')
        .insert({
          name: customer_name.trim(),
          whatsapp_number: normalizedPhone,
        })
        .select()
        .single();

      if (customerErr) {
        return NextResponse.json({ error: `Customer creation failed: ${customerErr.message}` }, { status: 500 });
      }
      customerId = newCustomer.id;
    } else if (existingCustomer.name !== customer_name.trim()) {
      await supabase
        .from('customers')
        .update({ name: customer_name.trim() })
        .eq('id', customerId);
    }

    // Try creating purchase with bill_number first; fallback gracefully if column not yet migrated
    let purchase: any = null;
    let purchaseErr: any = null;

    const basePayload = {
      customer_id: customerId,
      gross_total: calculated.gross_total,
      total_discount: calculated.total_discount,
      amount_payable: calculated.amount_payable,
      payment_status: 'PENDING',
      whatsapp_status: 'PENDING',
    };

    const tryWithBillNo = await supabase
      .from('purchases')
      .insert({
        ...basePayload,
        bill_number: effectiveBillNumber,
      })
      .select()
      .single();

    if (!tryWithBillNo.error) {
      purchase = tryWithBillNo.data;
    } else {
      // Fallback: column purchases.bill_number might not exist on remote DB yet
      const tryWithoutBillNo = await supabase
        .from('purchases')
        .insert(basePayload)
        .select()
        .single();

      if (tryWithoutBillNo.error) {
        purchaseErr = tryWithoutBillNo.error;
      } else {
        purchase = tryWithoutBillNo.data;
        // Persist bill_number in audit_logs so it survives and loads permanently
        await supabase.from('audit_logs').insert({
          purchase_id: purchase.id,
          previous_status: 'PENDING',
          new_status: 'BILL_NUMBER',
          notes: JSON.stringify({ bill_number: effectiveBillNumber }),
        });
      }
    }

    if (purchaseErr || !purchase) {
      return NextResponse.json({ error: `Purchase record creation failed: ${purchaseErr?.message || 'Unknown error'}` }, { status: 500 });
    }

    const itemsToInsert = calculated.items.map((item) => ({
      purchase_id: purchase.id,
      item_name: item.item_name,
      quantity: item.quantity,
      mrp: item.mrp,
      discount: item.discount_amount,
      gross_amount: item.gross_amount,
      net_amount: item.net_amount,
    }));

    const { error: itemsErr } = await supabase.from('purchase_items').insert(itemsToInsert);

    if (itemsErr) {
      return NextResponse.json({ error: `Purchase items creation failed: ${itemsErr.message}` }, { status: 500 });
    }

    // Store per-bill reminder preference only when disabled (default is enabled, no DB migration needed)
    if (reminders_enabled === false) {
      await supabase.from('audit_logs').insert({
        purchase_id: purchase.id,
        previous_status: 'PENDING',
        new_status: 'REMINDER_SETTING',
        notes: JSON.stringify({ type: 'REMINDER_SETTING', reminders_enabled: false }),
      });
    }

    const { data: settings } = await supabase.from('settings').select('*').not('pharmacy_name', 'in', INTERNAL_SETTINGS_NOT_IN).limit(1).maybeSingle();
    const pharmacyName = settings?.pharmacy_name || 'Revathi Medicals & Distributors';
    const upiId = settings?.upi_id || null;
    const paymentQrUrl = settings?.payment_qr_url || null;

    // Fetch previous unpaid pending purchases for this customer to calculate cumulative balance & date-wise statement
    const { data: previousPendingPurchases } = await supabase
      .from('purchases')
      .select('id, purchase_date, amount_payable')
      .eq('customer_id', customerId)
      .eq('payment_status', 'PENDING')
      .neq('id', purchase.id)
      .order('purchase_date', { ascending: true });

    const previousBalance = (previousPendingPurchases || []).reduce(
      (sum, p) => sum + Number(p.amount_payable || 0),
      0
    );
    const cumulativeTotal = previousBalance + calculated.amount_payable;
    const dateWisePendingBills = (previousPendingPurchases || []).map((p) => ({
      date: p.purchase_date,
      amount: Number(p.amount_payable || 0),
    }));

    let whatsappResult = null;
    if (send_whatsapp) {
      const whatsappProvider = getWhatsAppProvider();
      whatsappResult = await whatsappProvider.sendPurchaseSummary({
        customerName: customer_name,
        recipientPhone: normalizedPhone,
        purchaseId: purchase.id,
        purchaseDate: purchase.purchase_date || new Date().toISOString(),
        amountPayable: calculated.amount_payable,
        grossTotal: calculated.gross_total,
        totalDiscount: calculated.total_discount,
        items: calculated.items.map((i) => ({
          itemName: i.item_name,
          quantity: i.quantity,
          mrp: i.mrp,
          discount: i.discount_amount,
          netAmount: i.net_amount,
        })),
        pharmacyName,
        upiId,
        paymentQrUrl,
        previousBalance,
        cumulativeTotal,
        dateWisePendingBills,
      });

      await supabase
        .from('purchases')
        .update({
          whatsapp_status: whatsappResult.success ? 'SENT' : 'FAILED',
          whatsapp_message_id: whatsappResult.messageId || null,
          whatsapp_last_sent_at: new Date().toISOString(),
        })
        .eq('id', purchase.id);

      await supabase.from('reminder_logs').insert({
        purchase_id: purchase.id,
        pending_days: 0,
        message_type: 'PURCHASE_SUMMARY',
        whatsapp_message_id: whatsappResult.messageId || null,
        status: whatsappResult.success ? 'SENT' : 'FAILED',
        error_message: whatsappResult.error || null,
      });
    }

    return NextResponse.json({
      success: true,
      purchaseId: purchase.id,
      purchase: {
        ...purchase,
        reminders_enabled,
        items: calculated.items,
        customer: { id: customerId, name: customer_name, whatsapp_number: normalizedPhone },
      },
      previousBalance,
      cumulativeTotal,
      dateWisePendingBills,
      whatsapp: whatsappResult,
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'An error occurred during purchase processing';
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
