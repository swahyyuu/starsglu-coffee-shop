import { useCallback, useEffect, useState } from 'react';
import { Banknote, Eye, QrCode, ReceiptText, Search, Trash2 } from 'lucide-react';
import {
  formatIdr,
  formatWibDateTime,
  type OrderAuditLogDto,
  type OrderDto,
} from '@starsglu/contracts';
import { apiFetch } from '../../shared/apiClient';
import { Button, EmptyState, ErrorBanner, Modal, Skeleton, StatusPill } from '../../shared/components';
import { formatDestination, isTableDestination } from '../../shared/destination';
import { AdminShell } from '../../shared/shells';
import { useAuth } from '../auth/useAuth';
import { AuditDrawer, type AuditTimelineEntry } from './AuditDrawer';

interface SnapshotItem {
  product_id?: string;
  name?: string;
  qty?: number;
  line_subtotal_idr?: number;
}

function asString(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
}

function asNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function formatDestLabel(code: unknown): string {
  const raw = asString(code);
  if (!raw) return 'Unspecified';
  return isTableDestination(raw) ? `Table ${formatDestination(raw)}` : formatDestination(raw);
}

function formatPaymentLabel(method: unknown): string {
  const raw = asString(method);
  if (raw === 'QR') return 'QRIS';
  if (raw === 'CASH') return 'Cash';
  return raw ?? 'Unspecified';
}

function formatHumanOrderAudit(log: OrderAuditLogDto): { summary: string; details: string[] } {
  const before = log.before_snapshot_json ?? {};
  const after = log.after_snapshot_json ?? {};
  const meta = log.metadata_json ?? {};

  switch (log.action) {
    case 'ORDER_CREATED': {
      const code = asString(after.order_code);
      const itemsCount = asNumber(after.items_count);
      const total = asNumber(after.final_total_idr);
      const source = asString(meta.source);
      const dest = formatDestLabel(meta.table_code);
      const method = formatPaymentLabel(meta.payment_method);
      const coupon = asString(meta.coupon_code);
      const originLabel = source === 'CASHIER_WALK_IN' ? 'Walk-in order created' : 'Customer order submitted';
      const parts = [
        code ? `${originLabel} (${code})` : originLabel,
        `for ${dest}`,
        `via ${method}`,
      ];
      const details: string[] = [];
      if (itemsCount !== null) details.push(`Items: ${itemsCount} line(s)`);
      if (total !== null) details.push(`Initial total: ${formatIdr(total)}`);
      if (coupon) details.push(`Coupon applied: ${coupon}`);
      return { summary: `${parts.join(' ')} (Status: WAITING_PAYMENT).`, details };
    }

    case 'ORDER_EDITED_BY_CASHIER': {
      const details: string[] = [];
      const beforeCust = asString(before.customer_name);
      const afterCust = asString(after.customer_name);
      if (beforeCust && afterCust && beforeCust !== afterCust) {
        details.push(`Customer name: ${beforeCust} -> ${afterCust}`);
      }

      const beforeTable = asString(before.table_code);
      const afterTable = asString(after.table_code);
      if (beforeTable && afterTable && beforeTable !== afterTable) {
        details.push(`Destination: ${formatDestLabel(beforeTable)} -> ${formatDestLabel(afterTable)}`);
      }

      const beforeItems = Array.isArray(before.items) ? (before.items as SnapshotItem[]) : [];
      const afterItems = Array.isArray(after.items) ? (after.items as SnapshotItem[]) : [];
      const beforeMap = new Map<string, SnapshotItem>();
      for (const item of beforeItems) {
        const key = item.product_id ?? item.name ?? '';
        if (key) beforeMap.set(key, item);
      }
      const afterMap = new Map<string, SnapshotItem>();
      for (const item of afterItems) {
        const key = item.product_id ?? item.name ?? '';
        if (key) afterMap.set(key, item);
      }
      for (const [key, bItem] of beforeMap.entries()) {
        const aItem = afterMap.get(key);
        const label = bItem.name ?? aItem?.name ?? 'Item';
        if (!aItem) {
          details.push(`Removed: ${bItem.qty ?? 1}× ${label}`);
        } else if (bItem.qty !== aItem.qty) {
          details.push(`Quantity changed: ${label} (${bItem.qty ?? 1}× -> ${aItem.qty ?? 1}×)`);
        }
      }
      for (const [key, aItem] of afterMap.entries()) {
        if (!beforeMap.has(key)) {
          details.push(`Added: ${aItem.qty ?? 1}× ${aItem.name ?? 'Item'}`);
        }
      }

      const beforeCoupon = asString(before.coupon_code);
      const afterCoupon = asString(after.coupon_code);
      const detachedReason = asString(meta.coupon_detached_reason);
      if (detachedReason) {
        details.push(detachedReason);
      } else if (beforeCoupon !== afterCoupon) {
        details.push(`Coupon: ${beforeCoupon ?? 'None'} -> ${afterCoupon ?? 'None'}`);
      }

      const beforeTotal = asNumber(before.final_total_idr);
      const afterTotal = asNumber(after.final_total_idr);
      if (beforeTotal !== null && afterTotal !== null && beforeTotal !== afterTotal) {
        details.push(`Updated total: ${formatIdr(beforeTotal)} -> ${formatIdr(afterTotal)}`);
      }

      return {
        summary: 'Cashier edited unpaid order details before payment settlement.',
        details: details.length > 0 ? details : ['Order items and totals recalculated.'],
      };
    }

    case 'PAYMENT_VERIFIED': {
      const beforeStatus = asString(before.order_status) ?? 'WAITING_PAYMENT';
      const afterStatus = asString(after.order_status) ?? 'PAID';
      const method = formatPaymentLabel(meta.payment_method);
      const total = asNumber(after.final_total_idr);
      const rounding = asNumber(after.rounding_adjustment_idr);
      const invoiceNo = asString(after.invoice_number);
      const receiptCode = asString(after.receipt_lookup_code);
      const cashReceived = asNumber(meta.cash_received_idr);
      const cashChange = asNumber(meta.cash_change_idr);

      const details: string[] = [];
      if (invoiceNo) details.push(`Invoice: ${invoiceNo}`);
      if (receiptCode) details.push(`Tracking ID: ${receiptCode}`);
      if (rounding !== null && rounding > 0) details.push(`Dibuletin rounding: +${formatIdr(rounding)}`);
      if (cashReceived !== null) {
        details.push(
          `Cash received: ${formatIdr(cashReceived)} · Change: ${formatIdr(cashChange ?? 0)}`,
        );
      }

      return {
        summary: `Status transition: ${beforeStatus} -> ${afterStatus}. Settled ${total !== null ? formatIdr(total) : ''} via ${method}.`,
        details,
      };
    }

    case 'ORDER_STATUS_CHANGED': {
      const fromStatus = asString(before.order_status) ?? 'PREVIOUS';
      const toStatus = asString(after.order_status) ?? 'UPDATED';
      return {
        summary: `Status transition: ${fromStatus} -> ${toStatus}.`,
        details: [],
      };
    }

    case 'ORDER_CANCELLED': {
      const fromStatus = asString(before.order_status) ?? 'WAITING_PAYMENT';
      const reason = asString(after.cancel_reason);
      return {
        summary: `Status transition: ${fromStatus} -> CANCELLED.`,
        details: reason ? [`Reason: ${reason}`] : [],
      };
    }

    case 'AUTO_CANCELLED_UNPAID_30M': {
      return {
        summary: 'Status transition: WAITING_PAYMENT -> CANCELLED automatically after 30-minute unpaid expiry.',
        details: ['Any reserved coupon quota was automatically restored.'],
      };
    }

    default: {
      return {
        summary: `Order event recorded: ${log.action.replace(/_/g, ' ').toLowerCase()}.`,
        details: [],
      };
    }
  }
}

export function AdminOrdersPage() {
  const { user, logout } = useAuth();
  const [orders, setOrders] = useState<OrderDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [paymentStatusFilter, setPaymentStatusFilter] = useState('');
  const [methodFilter, setMethodFilter] = useState('');

  const [selectedOrder, setSelectedOrder] = useState<OrderDto | null>(null);
  const [auditEntries, setAuditEntries] = useState<AuditTimelineEntry[]>([]);
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditError, setAuditError] = useState<string | null>(null);

  const [cancelTarget, setCancelTarget] = useState<OrderDto | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelError, setCancelError] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState(false);

  const loadOrders = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (search.trim()) params.set('q', search.trim());
      if (statusFilter) params.set('order_status', statusFilter);
      if (paymentStatusFilter) params.set('payment_status', paymentStatusFilter);
      if (methodFilter) params.set('payment_method', methodFilter);

      const qs = params.toString();
      const data = await apiFetch<OrderDto[]>(
        qs ? `/api/v1/admin/orders?${qs}` : '/api/v1/admin/orders',
      );
      setOrders(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load orders.');
    } finally {
      setLoading(false);
    }
  }, [search, statusFilter, paymentStatusFilter, methodFilter]);

  useEffect(() => {
    void loadOrders();
  }, [loadOrders]);

  const openOrderAudit = useCallback(async (order: OrderDto) => {
    setSelectedOrder(order);
    setAuditLoading(true);
    setAuditError(null);
    try {
      const logs = await apiFetch<OrderAuditLogDto[]>(`/api/v1/admin/orders/${order.id}/audit`);
      setAuditEntries(
        logs.map((l) => {
          const formatted = formatHumanOrderAudit(l);
          return {
            id: l.id,
            action: l.action,
            actorLabel:
              l.actor_type === 'SYSTEM'
                ? 'System Worker'
                : l.actor_type === 'GUEST'
                  ? 'Guest Customer'
                  : (l.actor_username ?? 'Staff'),
            actorRole: l.actor_role ?? l.actor_type,
            createdAt: l.created_at,
            summary: formatted.summary,
            details: formatted.details,
          };
        }),
      );
    } catch (err) {
      setAuditError(err instanceof Error ? err.message : 'Unable to load order audit timeline.');
    } finally {
      setAuditLoading(false);
    }
  }, []);

  const handleConfirmAdminCancel = async () => {
    if (!cancelTarget) return;
    const trimmed = cancelReason.trim();
    if (trimmed.length < 2) {
      setCancelError('Please enter a brief cancellation reason (min 2 characters).');
      return;
    }
    setCancelling(true);
    setCancelError(null);
    try {
      const updated = await apiFetch<OrderDto>(`/api/v1/admin/orders/${cancelTarget.id}/cancel`, {
        method: 'POST',
        body: JSON.stringify({ cancel_reason: trimmed }),
      });
      setOrders((prev) => prev.map((o) => (o.id === updated.id ? updated : o)));
      setCancelTarget(null);
      setCancelReason('');
    } catch (err) {
      setCancelError(err instanceof Error ? err.message : 'Unable to cancel unpaid order.');
    } finally {
      setCancelling(false);
    }
  };

  const headerSummary = selectedOrder ? (
    <div className="rounded-md bg-surface-subtle/60 border border-border-subtle p-3.5 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="font-mono text-sm font-bold text-text-primary tabular-nums">
            {selectedOrder.receipt_lookup_code ?? selectedOrder.slip_code}
          </p>
          <p className="text-xs text-text-secondary">
            {selectedOrder.customer_name} · {isTableDestination(selectedOrder.table_code) ? 'Table ' : ''}{formatDestination(selectedOrder.table_code)}
          </p>
        </div>
        <StatusPill status={selectedOrder.order_status} />
      </div>

      <div className="space-y-1.5 border-t border-border-subtle pt-2.5 text-xs">
        {selectedOrder.items.map((item) => (
          <div key={item.id} className="flex items-start justify-between gap-2">
            <div>
              <p className="font-semibold text-text-primary">
                {item.quantity}× {item.product_name_snapshot}
              </p>
              {item.options_snapshot_json.length > 0 ? (
                <p className="text-text-muted">
                  {item.options_snapshot_json.map((o) => o.option_name).join(', ')}
                </p>
              ) : null}
              {item.optional_request ? (
                <p className="italic text-accent-text">Note: {item.optional_request}</p>
              ) : null}
            </div>
            <span className="font-semibold text-text-primary tabular-nums">
              {formatIdr(item.line_subtotal_idr)}
            </span>
          </div>
        ))}
      </div>

      <div className="border-t border-border-subtle pt-2.5 space-y-1 text-xs tabular-nums">
        <div className="flex justify-between text-text-secondary">
          <span>Subtotal</span>
          <span>{formatIdr(selectedOrder.subtotal_idr)}</span>
        </div>
        {selectedOrder.discount_idr > 0 ? (
          <div className="flex justify-between text-status-success-text">
            <span>Discount ({selectedOrder.coupon_code_snapshot})</span>
            <span>-{formatIdr(selectedOrder.discount_idr)}</span>
          </div>
        ) : null}
        <div className="flex justify-between text-text-secondary">
          <span>Service Charge</span>
          <span>{formatIdr(selectedOrder.service_charge_idr)}</span>
        </div>
        <div className="flex justify-between text-text-secondary">
          <span>Tax 11%</span>
          <span>{formatIdr(selectedOrder.tax_idr)}</span>
        </div>
        <div className="flex justify-between text-accent-text font-medium">
          <span>Rounding Nominal (Dibuletin)</span>
          <span>+{formatIdr(selectedOrder.rounding_adjustment_idr)}</span>
        </div>
        <div className="flex justify-between font-bold text-sm text-text-primary pt-1 border-t border-border-subtle">
          <span>Final Total</span>
          <span>{formatIdr(selectedOrder.final_total_idr)}</span>
        </div>
        {selectedOrder.invoice ? (
          <p className="pt-1 font-mono text-[11px] text-text-muted">
            Frozen Invoice: {selectedOrder.invoice.invoice_number} · Cashier:{' '}
            {selectedOrder.invoice.cashier_username ?? 'staff'}
          </p>
        ) : null}
      </div>
    </div>
  ) : null;

  return (
    <AdminShell
      pageTitle="All Orders & Audit Explorer"
      staffName={user?.full_name ?? user?.username ?? 'Admin'}
      staffRole={user?.role}
      onLogout={() => void logout()}
    >
      <div className="space-y-5">
        {error ? <ErrorBanner message={error} onRetry={() => void loadOrders()} /> : null}

        <section className="rounded-lg bg-surface border border-border-subtle overflow-hidden">
          <div className="p-4 border-b border-border-subtle flex flex-wrap items-center justify-between gap-3">
            <div className="relative flex-1 min-w-[220px] max-w-sm">
              <Search
                className="w-4 h-4 text-text-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="search"
                aria-label="Search orders"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search SGC-, INV-, or customer..."
                className="w-full h-[40px] pl-9 pr-3 rounded-sm bg-surface-subtle border border-border-subtle text-sm text-text-primary"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Order status"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="h-[40px] px-3 rounded-sm bg-surface border border-border-strong text-xs font-semibold text-text-primary"
              >
                <option value="">All Order Statuses</option>
                <option value="WAITING_PAYMENT">Waiting Payment</option>
                <option value="PAID">Paid</option>
                <option value="IN_PROGRESS">In Progress</option>
                <option value="READY">Ready</option>
                <option value="COMPLETED">Completed</option>
                <option value="CANCELLED">Cancelled</option>
              </select>

              <select
                aria-label="Payment status"
                value={paymentStatusFilter}
                onChange={(e) => setPaymentStatusFilter(e.target.value)}
                className="h-[40px] px-3 rounded-sm bg-surface border border-border-strong text-xs font-semibold text-text-primary"
              >
                <option value="">All Payment States</option>
                <option value="PAID">Paid</option>
                <option value="UNPAID">Unpaid</option>
              </select>

              <select
                aria-label="Payment method"
                value={methodFilter}
                onChange={(e) => setMethodFilter(e.target.value)}
                className="h-[40px] px-3 rounded-sm bg-surface border border-border-strong text-xs font-semibold text-text-primary"
              >
                <option value="">All Methods</option>
                <option value="QR">QRIS</option>
                <option value="CASH">Cash</option>
              </select>

              {(search || statusFilter || paymentStatusFilter || methodFilter) ? (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setSearch('');
                    setStatusFilter('');
                    setPaymentStatusFilter('');
                    setMethodFilter('');
                  }}
                >
                  Reset
                </Button>
              ) : null}
            </div>
          </div>

          {loading ? (
            <Skeleton variant="table-row" count={6} />
          ) : orders.length === 0 ? (
            <div className="p-6">
              <EmptyState
                title="No matching orders found"
                description="Adjust your search or status filters to inspect historical orders."
                icon={<ReceiptText className="w-5 h-5" aria-hidden="true" />}
              />
            </div>
          ) : (
            <div className="overflow-x-auto" tabIndex={0}>
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-surface-subtle border-b border-border-subtle text-[12px] font-semibold uppercase tracking-wide text-text-muted">
                    <th scope="col" className="py-3 px-4">
                      Code &amp; Invoice
                    </th>
                    <th scope="col" className="py-3 px-4">
                      Customer &amp; Table
                    </th>
                    <th scope="col" className="py-3 px-4">
                      Method
                    </th>
                    <th scope="col" className="py-3 px-4">
                      Status
                    </th>
                    <th scope="col" className="py-3 px-4 text-right">
                      Grand Total
                    </th>
                    <th scope="col" className="py-3 px-4">
                      Created (WIB)
                    </th>
                    <th scope="col" className="py-3 px-4 text-right">
                      Audit
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border-subtle text-sm">
                  {orders.map((order) => (
                    <tr key={order.id} className="h-[56px] hover:bg-surface-subtle/35">
                      <td className="py-3 px-4 whitespace-nowrap">
                        <p className="font-mono text-xs font-bold text-text-primary tabular-nums">
                          {order.receipt_lookup_code ?? order.slip_code}
                        </p>
                        <p className="font-mono text-[11px] text-text-muted tabular-nums">
                          {order.invoice?.invoice_number ?? 'Unpaid'}
                        </p>
                      </td>
                      <td className="py-3 px-4">
                        <p className="font-semibold text-text-primary">{order.customer_name}</p>
                        <p className="text-xs text-text-secondary tabular-nums">
                          {isTableDestination(order.table_code) ? 'Table ' : ''}{formatDestination(order.table_code)} · {order.items.length} item(s)
                        </p>
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <span className="inline-flex items-center gap-1.5 rounded-full border border-border-subtle bg-surface-subtle px-2.5 py-0.5 text-xs font-semibold text-text-primary">
                          {order.payment_method === 'QR' ? (
                            <QrCode className="w-3.5 h-3.5 text-accent-text" aria-hidden="true" />
                          ) : (
                            <Banknote className="w-3.5 h-3.5 text-storm-green" aria-hidden="true" />
                          )}
                          <span>{order.payment_method}</span>
                        </span>
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <StatusPill status={order.order_status} />
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap tabular-nums">
                        <p className="font-semibold text-text-primary">
                          {formatIdr(order.final_total_idr)}
                        </p>
                        {order.rounding_adjustment_idr > 0 ? (
                          <p className="text-[11px] text-accent-text font-medium">
                            incl. +{formatIdr(order.rounding_adjustment_idr)} rounding
                          </p>
                        ) : null}
                      </td>
                      <td className="py-3 px-4 text-xs text-text-secondary tabular-nums whitespace-nowrap">
                        {formatWibDateTime(order.created_at)}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          {order.order_status === 'WAITING_PAYMENT' ? (
                            <Button
                              variant="ghost"
                              size="sm"
                              leftIcon={<Trash2 className="w-3.5 h-3.5" aria-hidden="true" />}
                              onClick={() => {
                                setCancelTarget(order);
                                setCancelReason('');
                                setCancelError(null);
                              }}
                              className="text-status-danger-text hover:bg-status-danger-bg"
                            >
                              Cancel
                            </Button>
                          ) : null}
                          <Button
                            variant="secondary"
                            size="sm"
                            leftIcon={<Eye className="w-3.5 h-3.5" aria-hidden="true" />}
                            onClick={() => void openOrderAudit(order)}
                          >
                            Inspect
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>

      <AuditDrawer
        open={Boolean(selectedOrder)}
        onClose={() => setSelectedOrder(null)}
        title={
          selectedOrder
            ? `Order Audit — ${selectedOrder.receipt_lookup_code ?? selectedOrder.slip_code}`
            : 'Order Audit Timeline'
        }
        subtitle="Frozen bill snapshot and chronological order_audit_logs"
        loading={auditLoading}
        error={auditError}
        onRetry={selectedOrder ? () => void openOrderAudit(selectedOrder) : undefined}
        entries={auditEntries}
        headerSummary={headerSummary}
      />

      <Modal
        open={Boolean(cancelTarget)}
        onClose={() => setCancelTarget(null)}
        title={cancelTarget ? `Cancel Unpaid Order ${cancelTarget.slip_code}` : 'Cancel Order'}
        description="Only WAITING_PAYMENT orders can be cancelled. Reserved coupon quota will be restored and an immutable audit entry logged."
        maxWidthClass="max-w-[420px]"
        footer={
          <>
            <Button variant="secondary" onClick={() => setCancelTarget(null)} disabled={cancelling}>
              Keep Order
            </Button>
            <Button
              variant="destructive"
              loading={cancelling}
              onClick={() => void handleConfirmAdminCancel()}
            >
              Confirm Cancellation
            </Button>
          </>
        }
      >
        <div className="space-y-2">
          <label
            htmlFor="admin-cancel-order-reason"
            className="block text-sm font-semibold text-text-primary"
          >
            Cancellation Reason
          </label>
          <input
            id="admin-cancel-order-reason"
            type="text"
            maxLength={200}
            value={cancelReason}
            onChange={(e) => {
              setCancelReason(e.target.value);
              if (cancelError) setCancelError(null);
            }}
            placeholder="e.g. Duplicate unpaid order"
            className="w-full h-11 rounded-sm border border-border-strong bg-surface px-3 text-sm text-text-primary"
          />
          {cancelError ? (
            <p className="text-xs font-medium text-status-danger-text">{cancelError}</p>
          ) : null}
        </div>
      </Modal>
    </AdminShell>
  );
}
