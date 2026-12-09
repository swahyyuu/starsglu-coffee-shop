import { useCallback, useEffect, useState } from 'react';
import { Banknote, Eye, QrCode, ReceiptText, Search } from 'lucide-react';
import {
  formatIdr,
  formatWibDateTime,
  type OrderAuditLogDto,
  type OrderDto,
} from '@starsglu/contracts';
import { apiFetch } from '../../shared/apiClient';
import { Button, EmptyState, ErrorBanner, Skeleton, StatusPill } from '../../shared/components';
import { formatDestination, isTableDestination } from '../../shared/destination';
import { AdminShell } from '../../shared/shells';
import { useAuth } from '../auth/authContext';
import { AuditDrawer, type AuditTimelineEntry } from './AuditDrawer';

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
        logs.map((l) => ({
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
          beforeSnapshot: l.before_snapshot_json,
          afterSnapshot: l.after_snapshot_json,
          metadata: l.metadata_json,
        })),
      );
    } catch (err) {
      setAuditError(err instanceof Error ? err.message : 'Unable to load order audit timeline.');
    } finally {
      setAuditLoading(false);
    }
  }, []);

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
                        <Button
                          variant="secondary"
                          size="sm"
                          leftIcon={<Eye className="w-3.5 h-3.5" aria-hidden="true" />}
                          onClick={() => void openOrderAudit(order)}
                        >
                          Inspect
                        </Button>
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
    </AdminShell>
  );
}
