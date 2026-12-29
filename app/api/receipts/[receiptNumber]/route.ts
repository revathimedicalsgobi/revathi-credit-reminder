import { NextRequest, NextResponse } from 'next/server';
import { INTERNAL_SETTINGS_NOT_IN } from '@/lib/settings-constants';
import { createAdminClient } from '@/lib/supabase/admin';
import { roundToTwoDecimals } from '@/lib/calculations';
import {
  buildChronologicalBillNumberMap,
  enrichPurchaseWithPayments,
  parsePaymentRecord,
} from '@/lib/payment-helpers';
import { ReceiptBillAllocation, ReceiptDetails } from '@/lib/types';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function GET(
  request: NextRequest,
  { params }: { params: { receiptNumber: string } }
) {
  try {
    const supabase = createAdminClient();
    const { searchParams } = new URL(request.url);
    const purchaseIdHint = searchParams.get('purchaseId')?.trim() || '';
    const paidAtHint = searchParams.get('paidAt')?.trim() || '';
    let targetReceiptNo = decodeURIComponent(params.receiptNumber || '').trim();

    // If caller only knows a purchaseId (e.g. from Dashboard / Reports / Customer bill row),
    // resolve the latest real payment receipt_number from that purchase's audit_logs.
    if ((!targetReceiptNo || targetReceiptNo === 'by-purchase') && purchaseIdHint) {
      const { data: purchaseLogs } = await supabase
        .from('audit_logs')
        .select('*')
        .eq('purchase_id', purchaseIdHint)
        .in('new_status', ['PAID', 'PARTIAL_PAYMENT'])
        .order('changed_at', { ascending: false });

      for (const log of purchaseLogs || []) {
        const rec = parsePaymentRecord(log);
        if (rec?.receipt_number) {
          targetReceiptNo = rec.receipt_number;
          break;
        }
      }
    }

    if (!targetReceiptNo) {
      return NextResponse.json({ error: 'Receipt number not found' }, { status: 404 });
    }

    // Fetch all payment audit logs matching this receipt number + real pharmacy settings in parallel
    const [matchingLogsRes, settingsRes] = await Promise.all([
      supabase
        .from('audit_logs')
        .select('*')
        .ilike('notes', `%${targetReceiptNo}%`)
        .in('new_status', ['PAID', 'PARTIAL_PAYMENT'])
        .order('changed_at', { ascending: true }),
      supabase
        .from('settings')
        .select('*')
        .not('pharmacy_name', 'in', INTERNAL_SETTINGS_NOT_IN)
        .limit(1)
        .maybeSingle(),
    ]);

    let matchedEntries: Array<{
      log: any;
      parsed: Record<string, any>;
    }> = [];

    for (const log of matchingLogsRes.data || []) {
      if (!log.notes || !log.notes.trim().startsWith('{')) continue;
      try {
        const parsed = JSON.parse(log.notes);
        if (parsed.receipt_number === targetReceiptNo) {
          matchedEntries.push({ log, parsed });
        }
      } catch {
        // ignore non-JSON logs
      }
    }

    // Guard against legacy receipt number collisions by narrowing to paidAtHint timestamp window if given
    if (matchedEntries.length > 1 && paidAtHint) {
      const hintTime = new Date(paidAtHint).getTime();
      if (!isNaN(hintTime)) {
        const sameBatch = matchedEntries.filter((e) => {
          const entryTime = new Date(e.parsed.paid_at || e.log.changed_at).getTime();
          return !isNaN(entryTime) && Math.abs(entryTime - hintTime) <= 10_000;
        });
        if (sameBatch.length > 0) {
          matchedEntries = sameBatch;
        }
      }
    }

    // Fallback: if no JSON payment log matched targetReceiptNo, try loading by purchaseIdHint
    if (matchedEntries.length === 0 && purchaseIdHint) {
      const { data: purchase } = await supabase
        .from('purchases')
        .select('*, customer:customers(*), audit_logs(*)')
        .eq('id', purchaseIdHint)
        .maybeSingle();

      if (!purchase) {
        return NextResponse.json({ error: 'Receipt not found' }, { status: 404 });
      }

      const enriched = enrichPurchaseWithPayments(purchase as any, purchase.audit_logs || []);
      const lastPay =
        enriched.payments && enriched.payments.length > 0
          ? enriched.payments[enriched.payments.length - 1]
          : null;

      // If the latest payment actually has a real receipt_number different from target, recursively resolve it?
      // Simply load that bill's receipt cleanly:
      const paidNow = lastPay ? lastPay.amount : Number(enriched.paid_amount || enriched.amount_payable);
      const totalAmt = Number(enriched.amount_payable || 0);
      const rem = Number(enriched.balance_due || 0);
      const prevPaid = roundToTwoDecimals(Math.max(0, totalAmt - rem - paidNow));

      const fallbackReceipt: ReceiptDetails = {
        receipt_number: lastPay?.receipt_number || targetReceiptNo,
        receipt_date: lastPay?.paid_at || purchase.payment_received_at || purchase.purchase_date,
        purchase_id: purchase.id,
        bill_number: enriched.bill_number || `BILL-${purchase.id.slice(0, 4).toUpperCase()}`,
        customer_name: purchase.customer?.name || 'Customer',
        whatsapp_number: purchase.customer?.whatsapp_number || '',
        payment_mode: lastPay?.payment_mode || 'CASH',
        amount_received: paidNow,
        total_bill_amount: totalAmt,
        previous_paid: prevPaid,
        new_total_paid: roundToTwoDecimals(prevPaid + paidNow),
        remaining_balance: rem,
        pharmacy_name: settingsRes.data?.pharmacy_name || 'Revathi Medicals and Distributors',
        notes: lastPay?.notes || null,
        is_multi_bill: false,
        bill_allocations: [
          {
            purchase_id: purchase.id,
            bill_number: enriched.bill_number || `BILL-${purchase.id.slice(0, 4).toUpperCase()}`,
            purchase_date: purchase.purchase_date,
            bill_amount: totalAmt,
            previous_paid: prevPaid,
            paid_now: paidNow,
            remaining_balance: rem,
            payment_status: rem <= 0 ? 'PAID' : 'PARTIAL',
          },
        ],
        total_outstanding_balance: rem,
      };

      return NextResponse.json({ receipt: fallbackReceipt });
    }

    if (matchedEntries.length === 0) {
      return NextResponse.json({ error: 'Receipt not found' }, { status: 404 });
    }

    // Fetch all purchases involved in this receipt
    const purchaseIds = Array.from(new Set(matchedEntries.map((e) => e.log.purchase_id)));
    const { data: purchasesData, error: purchErr } = await supabase
      .from('purchases')
      .select('*, customer:customers(*), audit_logs(*)')
      .in('id', purchaseIds);

    if (purchErr || !purchasesData || purchasesData.length === 0) {
      return NextResponse.json({ error: 'Associated bills not found' }, { status: 404 });
    }

    // Narrow to same customer if any legacy receipt number collision occurred across customers
    const hintPurchase = purchaseIdHint ? purchasesData.find((p) => p.id === purchaseIdHint) : null;
    const primaryPurchase = hintPurchase || purchasesData[0];
    const customerId = primaryPurchase.customer_id;
    const customer = primaryPurchase.customer;

    const customerPurchasesInReceipt = purchasesData.filter((p) => p.customer_id === customerId);
    const customerPurchaseIds = new Set(customerPurchasesInReceipt.map((p) => p.id));
    matchedEntries = matchedEntries.filter((e) => customerPurchaseIds.has(e.log.purchase_id));

    // Fetch customer's current total outstanding balance + fallback bill numbers only if needed
    const needsFallbackBillNumbers = customerPurchasesInReceipt.some(
      (p) => !p.bill_number || !String(p.bill_number).trim()
    );

    const [allCustomerPendingRes, allRefRes, allBillLogsRes] = await Promise.all([
      customerId
        ? supabase
            .from('purchases')
            .select('id, amount_payable, payment_status, paid_amount, audit_logs(*)')
            .eq('customer_id', customerId)
            .neq('payment_status', 'PAID')
        : Promise.resolve({ data: [] as any[] }),
      needsFallbackBillNumbers
        ? supabase
            .from('purchases')
            .select('id, created_at, purchase_date, bill_number')
            .order('created_at', { ascending: true })
        : Promise.resolve({ data: null }),
      needsFallbackBillNumbers
        ? supabase
            .from('audit_logs')
            .select('id, purchase_id, new_status, notes')
            .eq('new_status', 'BILL_NUMBER')
        : Promise.resolve({ data: null }),
    ]);

    const billNumberMap = needsFallbackBillNumbers
      ? buildChronologicalBillNumberMap(allRefRes.data || [], allBillLogsRes.data || [])
      : new Map<string, string>();

    const purchaseById = new Map(customerPurchasesInReceipt.map((p) => [p.id, p]));

    // Build bill-wise allocations in chronological bill order
    const allocations: ReceiptBillAllocation[] = [];
    let totalBillAmount = 0;
    let totalPreviousPaid = 0;
    let totalPaidNow = 0;
    let totalRemainingOnReceiptBills = 0;

    // Deduplicate by purchase_id (in case of duplicate logs in same receipt, keep latest or sum)
    const entryByPurchaseId = new Map<string, { log: any; parsed: Record<string, any> }>();
    for (const entry of matchedEntries) {
      entryByPurchaseId.set(entry.log.purchase_id, entry);
    }

    const orderedPurchaseIds = Array.from(entryByPurchaseId.keys()).sort((idA, idB) => {
      const pA = purchaseById.get(idA);
      const pB = purchaseById.get(idB);
      return new Date(pA?.purchase_date || 0).getTime() - new Date(pB?.purchase_date || 0).getTime();
    });

    for (const pid of orderedPurchaseIds) {
      const entry = entryByPurchaseId.get(pid)!;
      const rawPurchase = purchaseById.get(pid);
      if (!rawPurchase) continue;

      const assignedBillNo = billNumberMap.get(pid) || rawPurchase.bill_number;
      const billNumber = assignedBillNo || `BILL-${pid.slice(0, 4).toUpperCase()}`;
      const billAmount = roundToTwoDecimals(Number(rawPurchase.amount_payable) || 0);
      const paidNow = roundToTwoDecimals(Number(entry.parsed.amount) || 0);
      const prevPaid = roundToTwoDecimals(
        entry.parsed.previous_paid !== undefined ? Number(entry.parsed.previous_paid) : 0
      );
      const remaining = roundToTwoDecimals(
        entry.parsed.remaining_balance !== undefined
          ? Number(entry.parsed.remaining_balance)
          : Math.max(0, billAmount - prevPaid - paidNow)
      );

      allocations.push({
        purchase_id: pid,
        bill_number: billNumber,
        purchase_date: rawPurchase.purchase_date,
        bill_amount: billAmount,
        previous_paid: prevPaid,
        paid_now: paidNow,
        remaining_balance: remaining,
        payment_status: remaining <= 0 ? 'PAID' : 'PARTIAL',
      });

      totalBillAmount += billAmount;
      totalPreviousPaid += prevPaid;
      totalPaidNow += paidNow;
      totalRemainingOnReceiptBills += remaining;
    }

    totalBillAmount = roundToTwoDecimals(totalBillAmount);
    totalPreviousPaid = roundToTwoDecimals(totalPreviousPaid);
    totalPaidNow = roundToTwoDecimals(totalPaidNow);
    totalRemainingOnReceiptBills = roundToTwoDecimals(totalRemainingOnReceiptBills);

    // Current total account balance across all unpaid bills for this customer
    let totalOutstandingBalance = 0;
    for (const op of allCustomerPendingRes.data || []) {
      const enriched = enrichPurchaseWithPayments(op as any, op.audit_logs || []);
      if (enriched.balance_due && enriched.balance_due > 0) {
        totalOutstandingBalance += enriched.balance_due;
      }
    }
    totalOutstandingBalance = roundToTwoDecimals(totalOutstandingBalance);

    const firstEntry = matchedEntries[0];
    const receiptDate = firstEntry.parsed.paid_at || firstEntry.log.changed_at;
    const paymentMode = firstEntry.parsed.payment_mode || 'CASH';
    const notes = firstEntry.parsed.notes || null;
    const pharmacyName = settingsRes.data?.pharmacy_name || 'Revathi Medicals and Distributors';

    const receipt: ReceiptDetails = {
      receipt_number: targetReceiptNo,
      receipt_date: receiptDate,
      purchase_id: allocations[0]?.purchase_id || primaryPurchase.id,
      bill_number:
        allocations.length === 1
          ? allocations[0].bill_number
          : `${allocations.length} Bills (${allocations.map((a) => a.bill_number).join(', ')})`,
      customer_name: customer?.name || 'Customer',
      whatsapp_number: customer?.whatsapp_number || '',
      payment_mode: paymentMode,
      amount_received: totalPaidNow,
      total_bill_amount: totalBillAmount,
      previous_paid: totalPreviousPaid,
      new_total_paid: roundToTwoDecimals(totalPreviousPaid + totalPaidNow),
      remaining_balance: totalRemainingOnReceiptBills,
      pharmacy_name: pharmacyName,
      notes,
      is_multi_bill: allocations.length > 1,
      bill_allocations: allocations,
      total_outstanding_balance: totalOutstandingBalance,
    };

    return NextResponse.json({ receipt });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Failed to load receipt';
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
