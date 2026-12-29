import { NextRequest, NextResponse } from 'next/server';
import { INTERNAL_SETTINGS_NOT_IN } from '@/lib/settings-constants';
import { createAdminClient } from '@/lib/supabase/admin';
import { BulkPaymentSchema } from '@/lib/validations';
import { roundToTwoDecimals } from '@/lib/calculations';
import {
  buildChronologicalBillNumberMap,
  enrichPurchaseWithPayments,
  generateReceiptNumber,
} from '@/lib/payment-helpers';
import { sendWhatsAppGatewayMessage } from '@/lib/whatsapp-gateway';
import { buildWhatsAppPaymentReceiptText } from '@/lib/whatsapp-share';
import { ReceiptBillAllocation, ReceiptDetails } from '@/lib/types';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function POST(request: NextRequest) {
  try {
    const supabase = createAdminClient();
    const body = await request.json().catch(() => ({}));

    const parsed = BulkPaymentSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: 'Validation failed',
          details: parsed.error.flatten().fieldErrors,
        },
        { status: 400 }
      );
    }

    const { customer_id, bills, payment_mode = 'CASH', notes = '', send_whatsapp = false } = parsed.data;
    const requestedIds = Array.from(new Set(bills.map((b) => b.purchase_id)));

    // Fetch customer, all pending purchases for this customer, and settings in parallel
    const [customerRes, allCustomerPurchasesRes, settingsRes] = await Promise.all([
      supabase.from('customers').select('*').eq('id', customer_id).maybeSingle(),
      supabase
        .from('purchases')
        .select('*, audit_logs(*)')
        .eq('customer_id', customer_id)
        .order('purchase_date', { ascending: true }),
      supabase.from('settings').select('*').not('pharmacy_name', 'in', INTERNAL_SETTINGS_NOT_IN).limit(1).maybeSingle(),
    ]);

    const customer = customerRes.data;
    if (customerRes.error || !customer) {
      return NextResponse.json({ error: 'Customer not found' }, { status: 404 });
    }

    if (allCustomerPurchasesRes.error) {
      return NextResponse.json({ error: allCustomerPurchasesRes.error.message }, { status: 500 });
    }

    const allCustomerPurchases = allCustomerPurchasesRes.data || [];
    const purchaseMap = new Map(allCustomerPurchases.map((p) => [p.id, p]));

    // Only build chronological bill map if any purchase is missing bill_number
    const needsFallbackBillNumbers = allCustomerPurchases.some((p) => !p.bill_number || !String(p.bill_number).trim());
    let billNumberMap = new Map<string, string>();
    if (needsFallbackBillNumbers) {
      const [allRefRes, allLogsRes] = await Promise.all([
        supabase
          .from('purchases')
          .select('id, created_at, purchase_date, bill_number')
          .order('created_at', { ascending: true }),
        supabase
          .from('audit_logs')
          .select('id, purchase_id, new_status, notes')
          .eq('new_status', 'BILL_NUMBER'),
      ]);
      billNumberMap = buildChronologicalBillNumberMap(allRefRes.data || [], allLogsRes.data || []);
    }

    const paymentTimestamp = new Date().toISOString();
    const unifiedReceiptNumber = generateReceiptNumber(customer_id);
    const pharmacyName = settingsRes.data?.pharmacy_name || 'Revathi Medicals & Distributors';
    const upiId = settingsRes.data?.upi_id || null;

    const amountByPurchaseId = new Map<string, number>();
    for (const item of bills) {
      const prev = amountByPurchaseId.get(item.purchase_id) || 0;
      amountByPurchaseId.set(item.purchase_id, roundToTwoDecimals(prev + Number(item.amount)));
    }

    // Validate selected bills and prepare updates
    const allocations: ReceiptBillAllocation[] = [];
    const purchaseUpdates: Array<{
      purchaseId: string;
      updatePayload: Record<string, unknown>;
      auditLog: Record<string, unknown>;
      paymentInsert: Record<string, unknown>;
    }> = [];

    let totalBillAmountSelected = 0;
    let totalPreviousPaidSelected = 0;
    let totalAmountReceived = 0;
    let totalRemainingSelected = 0;

    for (const purchaseId of requestedIds) {
      const rawPurchase = purchaseMap.get(purchaseId);
      if (!rawPurchase) {
        return NextResponse.json(
          { error: `Bill ${purchaseId.slice(0, 8)} not found for this customer` },
          { status: 404 }
        );
      }

      const assignedBillNo = billNumberMap.get(purchaseId) || rawPurchase.bill_number;
      const enriched = enrichPurchaseWithPayments(rawPurchase as any, rawPurchase.audit_logs || [], assignedBillNo);
      const totalPayable = roundToTwoDecimals(Number(rawPurchase.amount_payable) || 0);
      const previousPaid = roundToTwoDecimals(Number(enriched.paid_amount || 0));
      const balanceBefore = roundToTwoDecimals(
        enriched.balance_due !== undefined ? enriched.balance_due : Math.max(0, totalPayable - previousPaid)
      );

      if (balanceBefore <= 0 || enriched.payment_status === 'PAID') {
        continue;
      }

      const requestedAmt = roundToTwoDecimals(amountByPurchaseId.get(purchaseId) || 0);
      const paidNow = roundToTwoDecimals(Math.min(requestedAmt, balanceBefore));
      if (paidNow <= 0) continue;

      const newTotalPaid = roundToTwoDecimals(previousPaid + paidNow);
      const newRemaining = roundToTwoDecimals(Math.max(0, totalPayable - newTotalPaid));
      const isFullyPaid = newRemaining <= 0 || newTotalPaid >= totalPayable;

      const billNumber = enriched.bill_number || `BILL-${purchaseId.slice(0, 4).toUpperCase()}`;

      const updatePayload: Record<string, unknown> = {
        payment_status: isFullyPaid ? 'PAID' : 'PENDING',
        updated_at: paymentTimestamp,
      };
      if (isFullyPaid) {
        updatePayload.payment_received_at = paymentTimestamp;
      }

      const noteText =
        (notes && notes.trim()) ||
        (isFullyPaid
          ? `Multi-bill settlement (${unifiedReceiptNumber})`
          : `Partial payment via ${unifiedReceiptNumber}`);

      const paymentData = {
        type: 'PAYMENT',
        receipt_number: unifiedReceiptNumber,
        amount: paidNow,
        payment_mode,
        notes: noteText,
        previous_paid: previousPaid,
        new_total_paid: newTotalPaid,
        remaining_balance: newRemaining,
        paid_at: paymentTimestamp,
        is_multi_bill: requestedIds.length > 1,
      };

      purchaseUpdates.push({
        purchaseId,
        updatePayload,
        auditLog: {
          purchase_id: purchaseId,
          previous_status: enriched.payment_status,
          new_status: isFullyPaid ? 'PAID' : 'PARTIAL_PAYMENT',
          notes: JSON.stringify(paymentData),
        },
        paymentInsert: {
          purchase_id: purchaseId,
          customer_id,
          receipt_number: unifiedReceiptNumber,
          amount: paidNow,
          payment_mode,
          notes: noteText,
          paid_at: paymentTimestamp,
        },
      });

      allocations.push({
        purchase_id: purchaseId,
        bill_number: billNumber,
        purchase_date: rawPurchase.purchase_date,
        bill_amount: totalPayable,
        previous_paid: previousPaid,
        paid_now: paidNow,
        remaining_balance: newRemaining,
        payment_status: isFullyPaid ? 'PAID' : 'PARTIAL',
      });

      totalBillAmountSelected += totalPayable;
      totalPreviousPaidSelected += previousPaid;
      totalAmountReceived += paidNow;
      totalRemainingSelected += newRemaining;
    }

    if (purchaseUpdates.length === 0) {
      return NextResponse.json(
        { error: 'No payable pending bills found in selection' },
        { status: 400 }
      );
    }

    totalBillAmountSelected = roundToTwoDecimals(totalBillAmountSelected);
    totalPreviousPaidSelected = roundToTwoDecimals(totalPreviousPaidSelected);
    totalAmountReceived = roundToTwoDecimals(totalAmountReceived);
    totalRemainingSelected = roundToTwoDecimals(totalRemainingSelected);

    // Execute all DB updates in parallel for maximum speed
    const updateResults = await Promise.all(
      purchaseUpdates.map((u) =>
        supabase.from('purchases').update(u.updatePayload).eq('id', u.purchaseId)
      )
    );

    const failedUpdate = updateResults.find((r) => r.error);
    if (failedUpdate?.error) {
      return NextResponse.json(
        { error: `Failed to update bill status: ${failedUpdate.error.message}` },
        { status: 500 }
      );
    }

    // Batch insert audit logs and payments
    await supabase.from('audit_logs').insert(purchaseUpdates.map((u) => u.auditLog));
    try {
      await supabase.from('payments').insert(purchaseUpdates.map((u) => u.paymentInsert));
    } catch {
      // Ignore if dedicated payments table is not migrated yet
    }

    // Compute updated total outstanding balance across all customer bills
    const allocationMap = new Map(allocations.map((a) => [a.purchase_id, a.remaining_balance]));
    let totalOutstandingBalance = 0;
    let remainingPendingBillsCount = 0;

    for (const p of allCustomerPurchases) {
      if (allocationMap.has(p.id)) {
        const rem = allocationMap.get(p.id) || 0;
        if (rem > 0) {
          totalOutstandingBalance += rem;
          remainingPendingBillsCount++;
        }
      } else if (p.payment_status !== 'PAID') {
        const enriched = enrichPurchaseWithPayments(p as any, p.audit_logs || []);
        const rem = Number(enriched.balance_due || 0);
        if (rem > 0) {
          totalOutstandingBalance += rem;
          remainingPendingBillsCount++;
        }
      }
    }
    totalOutstandingBalance = roundToTwoDecimals(totalOutstandingBalance);

    const receipt: ReceiptDetails = {
      receipt_number: unifiedReceiptNumber,
      receipt_date: paymentTimestamp,
      purchase_id: allocations[0].purchase_id,
      bill_number:
        allocations.length === 1
          ? allocations[0].bill_number
          : `${allocations.length} Bills (${allocations.map((a) => a.bill_number).join(', ')})`,
      customer_name: customer.name || 'Customer',
      whatsapp_number: customer.whatsapp_number || '',
      payment_mode,
      amount_received: totalAmountReceived,
      total_bill_amount: totalBillAmountSelected,
      previous_paid: totalPreviousPaidSelected,
      new_total_paid: roundToTwoDecimals(totalPreviousPaidSelected + totalAmountReceived),
      remaining_balance: totalRemainingSelected,
      pharmacy_name: pharmacyName,
      notes: notes?.trim() || null,
      is_multi_bill: allocations.length > 1,
      bill_allocations: allocations,
      total_outstanding_balance: totalOutstandingBalance,
    };

    // Optional WhatsApp notification via gateway
    let whatsappResult = null;
    if (send_whatsapp && customer.whatsapp_number) {
      try {
        const msgText = buildWhatsAppPaymentReceiptText({
          receiptNumber: unifiedReceiptNumber,
          receiptDate: paymentTimestamp,
          billNumber: receipt.bill_number,
          customerName: customer.name || 'Customer',
          recipientPhone: customer.whatsapp_number,
          amountReceived: totalAmountReceived,
          totalBillAmount: totalBillAmountSelected,
          previousPaid: totalPreviousPaidSelected,
          remainingBalance: totalRemainingSelected,
          paymentMode: payment_mode,
          pharmacyName,
          upiId,
          notes: notes?.trim() || null,
          isMultiBill: allocations.length > 1,
          billAllocations: allocations.map((a) => ({
            bill_number: a.bill_number,
            paid_now: a.paid_now,
            remaining_balance: a.remaining_balance,
            payment_status: a.payment_status,
          })),
          totalOutstandingBalance,
        });

        const waRes = await sendWhatsAppGatewayMessage({
          to: customer.whatsapp_number,
          body: msgText,
        });
        whatsappResult = waRes;

        await supabase.from('reminder_logs').insert(
          allocations.map((a) => ({
            purchase_id: a.purchase_id,
            pending_days: 0,
            message_type: 'PAYMENT_RECEIVED',
            whatsapp_message_id: (waRes as any)?.messageId || null,
            status: waRes?.success ? 'SENT' : 'FAILED',
            error_message: waRes?.error || null,
          }))
        );
      } catch (wErr: unknown) {
        whatsappResult = {
          success: false,
          error: wErr instanceof Error ? wErr.message : 'WhatsApp send failed',
        };
      }
    }

    return NextResponse.json({
      success: true,
      message: `Recorded ${totalAmountReceived > 0 ? `₹${totalAmountReceived}` : ''} payment across ${allocations.length} ${allocations.length === 1 ? 'bill' : 'bills'}!`,
      receipt,
      allocations,
      totalAmountReceived,
      totalOutstandingBalance,
      remainingPendingBillsCount,
      whatsapp: whatsappResult,
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Failed to process bulk payment';
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
