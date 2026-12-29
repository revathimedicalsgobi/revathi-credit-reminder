export type PaymentStatus = 'PENDING' | 'PARTIAL' | 'PAID';
export type PaymentMode = 'CASH' | 'UPI' | 'GPAY' | 'PHONEPE' | 'PAYTM' | 'CARD' | 'NETBANKING' | 'OTHER';
export type WhatsAppStatus = 'PENDING' | 'SENT' | 'FAILED';
export type ReminderStatus = 'SENT' | 'FAILED' | 'DELIVERED' | 'READ';
export type MessageType = 'PURCHASE_SUMMARY' | 'PAYMENT_REMINDER' | 'PAYMENT_RECEIVED';

export interface Customer {
  id: string;
  name: string;
  whatsapp_number: string;
  created_at?: string;
  updated_at?: string;
}

export interface PurchaseItem {
  id?: string;
  purchase_id?: string;
  item_name: string;
  quantity: number;
  mrp: number;
  discount: number;
  gross_amount: number;
  net_amount: number;
  created_at?: string;
}

export interface PaymentRecord {
  id: string;
  purchase_id: string;
  amount: number;
  payment_mode?: PaymentMode | string;
  receipt_number?: string | null;
  notes?: string | null;
  paid_at: string;
  created_at?: string;
}

export interface ReminderLog {
  id: string;
  purchase_id: string;
  reminder_date: string;
  pending_days: number;
  message_type: MessageType;
  whatsapp_message_id?: string | null;
  status: ReminderStatus;
  error_message?: string | null;
  created_at: string;
}

export interface Purchase {
  id: string;
  bill_number?: string | null;
  customer_id: string;
  purchase_date: string;
  gross_total: number;
  total_discount: number;
  amount_payable: number;
  paid_amount?: number;
  balance_due?: number;
  payment_status: PaymentStatus;
  payment_received_at?: string | null;
  whatsapp_status: WhatsAppStatus;
  whatsapp_message_id?: string | null;
  whatsapp_last_sent_at?: string | null;
  reminders_enabled?: boolean;
  created_at: string;
  updated_at: string;
  customer?: Customer;
  items?: PurchaseItem[];
  payments?: PaymentRecord[];
  reminder_logs?: ReminderLog[];
}

export interface PharmacySettings {
  id?: string;
  pharmacy_name: string;
  display_name: string;
  logo_url?: string | null;
  payment_qr_url?: string | null;
  upi_id?: string | null;
  timezone: string;
  reminders_enabled: boolean;
  max_reminder_days: number;
  reminder_frequency: string;
  created_at?: string;
  updated_at?: string;
}

export interface AuditLog {
  id: string;
  purchase_id: string;
  previous_status: string;
  new_status: string;
  notes?: string | null;
  changed_at: string;
}

export interface PurchaseInputItem {
  item_name: string;
  quantity: number;
  mrp: number;
  discount: number;
}

export interface CreatePurchaseInput {
  bill_number?: string;
  customer_name: string;
  whatsapp_number: string;
  items: PurchaseInputItem[];
  send_whatsapp?: boolean;
  reminders_enabled?: boolean;
}

export interface UpdatePurchaseInput {
  bill_number?: string;
  customer_name: string;
  whatsapp_number: string;
  purchase_date?: string;
  items: PurchaseInputItem[];
  send_whatsapp?: boolean;
  reminders_enabled?: boolean;
}

export interface ReceiptBillAllocation {
  purchase_id: string;
  bill_number: string;
  purchase_date?: string;
  bill_amount: number;
  previous_paid: number;
  paid_now: number;
  remaining_balance: number;
  payment_status: PaymentStatus;
}

export interface ReceiptDetails {
  receipt_number: string;
  receipt_date: string;
  purchase_id: string;
  bill_number: string;
  customer_name: string;
  whatsapp_number: string;
  payment_mode: string;
  amount_received: number;
  total_bill_amount: number;
  previous_paid: number;
  new_total_paid: number;
  remaining_balance: number;
  pharmacy_name: string;
  notes?: string | null;
  is_multi_bill?: boolean;
  bill_allocations?: ReceiptBillAllocation[];
  total_outstanding_balance?: number;
}

export interface CustomerReportItem {
  id: string;
  name: string;
  whatsapp_number: string;
  total_bills_count: number;
  total_billed: number;
  total_paid: number;
  outstanding_balance: number;
  last_bill_date: string | null;
  last_payment_date: string | null;
  status: 'SETTLED' | 'PENDING' | 'OVERDUE';
}

export interface BillReportItem {
  id: string;
  bill_number: string;
  purchase_date: string;
  customer_id: string;
  customer_name: string;
  whatsapp_number: string;
  items_count: number;
  items_summary: string;
  gross_total: number;
  total_discount: number;
  amount_payable: number;
  paid_amount: number;
  balance_due: number;
  payment_status: PaymentStatus;
  payment_received_at?: string | null;
}

export interface PaymentReportItem {
  id: string;
  receipt_number: string;
  paid_at: string;
  purchase_id: string;
  bill_number: string;
  customer_name: string;
  whatsapp_number: string;
  amount: number;
  payment_mode: string;
  notes?: string | null;
}

export interface AgingReportBucket {
  bracket: '0_7_DAYS' | '8_15_DAYS' | '16_30_DAYS' | 'OVER_30_DAYS';
  title: string;
  description: string;
  bills_count: number;
  customers_count: number;
  total_amount: number;
  bills: Array<{
    id: string;
    bill_number: string;
    customer_name: string;
    whatsapp_number: string;
    purchase_date: string;
    days_pending: number;
    amount_payable: number;
    balance_due: number;
  }>;
}

export interface ProductReportItem {
  item_name: string;
  total_quantity: number;
  total_gross: number;
  total_discount: number;
  total_net: number;
  bills_count: number;
}

export interface DashboardStats {
  today_purchases_count: number;
  pending_customers_count: number;
  pending_amount: number;
  payments_received_today_count: number;
  payments_received_today_amount: number;
}

export type StockRequestStatus = 'REQUESTED' | 'ARRIVED' | 'NOTIFIED' | 'FULFILLED' | 'CANCELLED';

export interface StockRequest {
  id: string;
  customer_id?: string | null;
  customer_name: string;
  whatsapp_number: string;
  product_name: string;
  quantity?: string | null;
  notes?: string | null;
  image_url?: string | null;
  status: StockRequestStatus;
  requested_date: string;
  arrived_at?: string | null;
  notified_at?: string | null;
  whatsapp_status: WhatsAppStatus;
  whatsapp_message_id?: string | null;
  created_at: string;
  updated_at: string;
  customer?: Customer;
}

export interface CreateStockRequestInput {
  customer_name: string;
  whatsapp_number: string;
  product_name: string;
  quantity?: string;
  notes?: string;
  image_url?: string;
}

export interface UpdateStockRequestInput {
  customer_name?: string;
  whatsapp_number?: string;
  product_name?: string;
  quantity?: string;
  notes?: string;
  image_url?: string | null;
  status?: StockRequestStatus;
}

