import { useEffect, useState } from 'react';
import { Clock, Plus, Search, X } from 'lucide-react';
import { formatIdr, formatWibTime, type OrderDto, type OrderStatus } from '@starsglu/contracts';
import { Button, EmptyState, Skeleton, StatusPill } from '../../shared/components';
import { formatDestination } from '../../shared/destination';

export type QueueTabStatus = 'WAITING_PAYMENT' | 'PAID' | 'IN_PROGRESS' | 'READY' | 'COMPLETED';

const QUEUE_TABS: ReadonlyArray<{ status: QueueTabStatus; label: string }> = [
  { status: 'WAITING_PAYMENT', label: 'Waiting Payment' },
  { status: 'PAID', label: 'Paid / Queue' },
  { status: 'IN_PROGRESS', label: 'In Progress' },
  { status: 'READY', label: 'Ready' },
  { status: 'COMPLETED', label: 'Completed Today' },
];

function formatExpiryCountdown(expiresAtIso: string, nowMs: number): string {
  const diffSec = Math.max(0, Math.floor((Date.parse(expiresAtIso) - nowMs) / 1000));
  const mins = Math.floor(diffSec / 60);
  const secs = diffSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export interface OrderQueuePaneProps {
  orders: OrderDto[];
  loading: boolean;
  activeTab: QueueTabStatus;
  onSelectTab: (tab: QueueTabStatus) => void;
  selectedOrderId: string | null;
  onSelectOrder: (orderId: string) => void;
  onStartWalkIn: () => void;
  onEditOrderItems: (orderId: string) => void;
}

export function OrderQueuePane({
  orders,
  loading,
  activeTab,
  onSelectTab,
  selectedOrderId,
  onSelectOrder,
  onStartWalkIn,
  onEditOrderItems,
}: OrderQueuePaneProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [paidSortOrder, setPaidSortOrder] = useState<'oldest' | 'newest'>('oldest');
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  const countsByStatus: Record<OrderStatus, number> = {
    WAITING_PAYMENT: 0,
    PAID: 0,
    IN_PROGRESS: 0,
    READY: 0,
    COMPLETED: 0,
    CANCELLED: 0,
  };
  for (const order of orders) {
    countsByStatus[order.order_status] += 1;
  }

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const filteredOrders = orders.filter((order) => {
    if (order.order_status !== activeTab) return false;
    if (!normalizedQuery) return true;
    return (
      order.customer_name.toLowerCase().includes(normalizedQuery) ||
      order.slip_code.toLowerCase().includes(normalizedQuery) ||
      (order.receipt_lookup_code ?? '').toLowerCase().includes(normalizedQuery) ||
      order.table_code.toLowerCase().includes(normalizedQuery) ||
      formatDestination(order.table_code).toLowerCase().includes(normalizedQuery)
    );
  });

  const sortedOrders =
    activeTab === 'PAID'
      ? [...filteredOrders].sort((a, b) => {
          const aTime = Date.parse(a.paid_at ?? a.created_at);
          const bTime = Date.parse(b.paid_at ?? b.created_at);
          if (aTime !== bTime) {
            return paidSortOrder === 'oldest' ? aTime - bTime : bTime - aTime;
          }
          const aCreated = Date.parse(a.created_at);
          const bCreated = Date.parse(b.created_at);
          return paidSortOrder === 'oldest' ? aCreated - bCreated : bCreated - aCreated;
        })
      : filteredOrders;

  return (
    <div className="space-y-4">
      <h2 className="sr-only">Live Order Queue</h2>
      {/* Top Queue Controls */}
      <div className="rounded-lg bg-surface border border-border-subtle p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="relative flex-1 min-w-[220px]">
            <Search
              className="w-4 h-4 text-text-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              strokeWidth={1.75}
              aria-hidden="true"
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search order code, customer, or table..."
              aria-label="Search live order queue"
              className="w-full h-10 rounded-sm bg-surface-subtle border border-border-subtle pl-9 pr-9 text-sm text-text-primary placeholder:text-text-muted focus:bg-surface focus:border-storm-green"
            />
            {searchQuery ? (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Clear queue search"
                className="absolute right-2 top-1/2 -translate-y-1/2 w-7 h-7 rounded-full inline-flex items-center justify-center text-text-muted hover:bg-surface hover:text-text-primary cursor-pointer"
              >
                <X className="w-3.5 h-3.5" strokeWidth={2} aria-hidden="true" />
              </button>
            ) : null}
          </div>

          <Button
            variant="highlight"
            size="md"
            onClick={onStartWalkIn}
            leftIcon={<Plus className="w-4 h-4" strokeWidth={2} aria-hidden="true" />}
          >
            New Walk-In Order
          </Button>
        </div>

        {/* Status Queue Tabs */}
        <div
          role="tablist"
          aria-label="Order queue status filters"
          className="flex items-center gap-2 overflow-x-auto pb-0.5"
        >
          {QUEUE_TABS.map((tab) => {
            const isSelected = activeTab === tab.status;
            const count = countsByStatus[tab.status];
            return (
              <button
                key={tab.status}
                type="button"
                role="tab"
                aria-selected={isSelected}
                onClick={() => onSelectTab(tab.status)}
                className={[
                  'inline-flex items-center gap-2 min-h-[38px] px-3.5 rounded-full text-xs sm:text-sm font-semibold whitespace-nowrap border transition-colors duration-150 cursor-pointer',
                  isSelected
                    ? 'bg-storm-green text-text-inverse border-storm-green'
                    : 'bg-surface text-text-secondary border-border-subtle hover:bg-surface-subtle hover:text-text-primary',
                ].join(' ')}
              >
                <span>{tab.label}</span>
                <span
                  className={[
                    'inline-flex items-center justify-center min-w-[22px] h-5 px-1.5 rounded-full text-[11px] font-bold tabular-nums',
                    isSelected
                      ? 'bg-vivid-cyan text-text-on-cyan'
                      : 'bg-surface-subtle text-text-primary',
                  ].join(' ')}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </div>

        {activeTab === 'PAID' ? (
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-border-subtle">
            <span className="text-xs font-semibold text-text-secondary">
              Sort Paid / Queue
            </span>
            <div
              role="group"
              aria-label="Sort Paid / Queue orders"
              className="inline-flex items-center rounded-md bg-surface-subtle p-1 border border-border-subtle gap-1"
            >
              <button
                type="button"
                data-testid="paid-sort-oldest"
                aria-pressed={paidSortOrder === 'oldest'}
                onClick={() => setPaidSortOrder('oldest')}
                className={[
                  'min-h-[30px] px-2.5 rounded-sm text-xs font-semibold transition-colors duration-150 cursor-pointer',
                  paidSortOrder === 'oldest'
                    ? 'bg-storm-green text-text-inverse'
                    : 'text-text-secondary hover:text-text-primary',
                ].join(' ')}
              >
                Oldest First (FIFO)
              </button>
              <button
                type="button"
                data-testid="paid-sort-newest"
                aria-pressed={paidSortOrder === 'newest'}
                onClick={() => setPaidSortOrder('newest')}
                className={[
                  'min-h-[30px] px-2.5 rounded-sm text-xs font-semibold transition-colors duration-150 cursor-pointer',
                  paidSortOrder === 'newest'
                    ? 'bg-storm-green text-text-inverse'
                    : 'text-text-secondary hover:text-text-primary',
                ].join(' ')}
              >
                Newest First
              </button>
            </div>
          </div>
        ) : null}
      </div>

      {/* Queue Cards */}
      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3" aria-busy="true">
          <Skeleton variant="kpi" count={4} />
        </div>
      ) : sortedOrders.length === 0 ? (
        <EmptyState
          title={`No orders in ${QUEUE_TABS.find((t) => t.status === activeTab)?.label ?? 'this queue'}`}
          description={
            normalizedQuery
              ? 'Try clearing your search filter or switching status tabs.'
              : 'New QR orders and walk-in counter orders appear here automatically.'
          }
          actionLabel={normalizedQuery ? 'Clear Search' : 'New Walk-In Order'}
          onAction={normalizedQuery ? () => setSearchQuery('') : onStartWalkIn}
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {sortedOrders.map((order) => {
            const isSelected = order.id === selectedOrderId;
            const displayCode = order.receipt_lookup_code ?? order.slip_code;
            const itemCount = order.items.reduce((sum, item) => sum + item.quantity, 0);
            const firstItemSummary = order.items
              .slice(0, 2)
              .map((item) => `${item.quantity}× ${item.product_name_snapshot}`)
              .join(', ');
            const extraCount = order.items.length > 2 ? ` +${order.items.length - 2} more` : '';

            return (
              <article
                key={order.id}
                data-testid={`queue-order-card-${order.id}`}
                onClick={() => onSelectOrder(order.id)}
                className={[
                  'rounded-md bg-surface border p-4 transition-colors duration-150 flex flex-col justify-between gap-3 cursor-pointer',
                  isSelected
                    ? 'border-storm-green ring-2 ring-vivid-cyan-200 bg-vivid-cyan-100/25'
                    : 'border-border-subtle hover:border-border-strong',
                ].join(' ')}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-mono text-xs font-bold text-text-primary tabular-nums">
                        {displayCode}
                      </span>
                      <span className="inline-flex items-center rounded-sm bg-surface-subtle px-2 py-0.5 text-[11px] font-bold text-text-primary">
                        {formatDestination(order.table_code)}
                      </span>
                      <span className="text-[11px] font-medium text-text-muted">
                        {order.source === 'CASHIER_WALK_IN' ? 'Walk-In' : 'QR Order'}
                      </span>
                    </div>
                    <h3 className="mt-1.5 font-display text-base font-semibold text-text-primary truncate">
                      {order.customer_name}
                    </h3>
                  </div>

                  <StatusPill status={order.order_status} />
                </div>

                <p className="text-xs text-text-secondary line-clamp-2">
                  {firstItemSummary}
                  {extraCount}
                  <span className="text-text-muted"> · {itemCount} {itemCount === 1 ? 'item' : 'items'}</span>
                </p>

                <div className="flex items-center justify-between gap-2 pt-2 border-t border-border-subtle">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-mono text-sm font-bold text-text-primary tabular-nums">
                      {formatIdr(order.final_total_idr)}
                    </span>
                    <span className="text-[11px] font-semibold text-text-muted uppercase">
                      {order.payment_method}
                    </span>
                    {order.coupon_code_snapshot ? (
                      <span className="rounded-full bg-vivid-cyan-100 border border-status-info-border px-2 py-0.5 text-[10px] font-bold text-status-info-text">
                        {order.coupon_code_snapshot}
                      </span>
                    ) : null}
                  </div>

                  <div className="flex items-center gap-2">
                    {order.order_status === 'WAITING_PAYMENT' ? (
                      <span
                        className="inline-flex items-center gap-1 text-xs font-mono font-semibold text-status-warning-text tabular-nums"
                        title="Auto-cancel timer"
                      >
                        <Clock className="w-3.5 h-3.5" strokeWidth={1.75} aria-hidden="true" />
                        {formatExpiryCountdown(order.expires_at, nowMs)}
                      </span>
                    ) : order.order_status === 'PAID' ? (
                      <span
                        data-testid={`paid-entry-time-${order.id}`}
                        className="inline-flex items-center gap-1 text-xs font-mono font-semibold text-text-secondary tabular-nums"
                        title="Entered Paid / Queue (WIB)"
                      >
                        <Clock className="w-3.5 h-3.5" strokeWidth={1.75} aria-hidden="true" />
                        Entered {formatWibTime(order.paid_at ?? order.created_at, true)} WIB
                      </span>
                    ) : null}

                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onSelectOrder(order.id);
                      }}
                      className={[
                        'min-h-[34px] px-3 rounded-sm text-xs font-semibold border transition-colors duration-150 cursor-pointer',
                        isSelected
                          ? 'bg-storm-green text-text-inverse border-storm-green'
                          : 'bg-surface text-text-primary border-border-strong hover:bg-surface-subtle',
                      ].join(' ')}
                    >
                      {isSelected ? 'Inspecting' : 'Select'}
                    </button>

                    {order.order_status === 'WAITING_PAYMENT' ? (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onEditOrderItems(order.id);
                        }}
                        className="min-h-[34px] px-2.5 rounded-sm text-xs font-semibold text-accent-text hover:bg-surface-subtle transition-colors duration-150 cursor-pointer"
                      >
                        Edit
                      </button>
                    ) : null}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
