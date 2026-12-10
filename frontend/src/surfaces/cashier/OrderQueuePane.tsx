import { useEffect, useRef, useState } from 'react';
import { ArrowUpDown, Check, ChevronDown, Clock, Plus, Search, X } from 'lucide-react';
import { formatIdr, formatWibTime, type OrderDto, type OrderStatus } from '@starsglu/contracts';
import { Button, EmptyState, Pagination, Skeleton, StatusPill } from '../../shared/components';
import { formatDestination } from '../../shared/destination';
import { paginate } from '../../shared/pagination';

const QUEUE_PAGE_SIZE = 5;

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
  const [sortOrder, setSortOrder] = useState<'oldest' | 'newest'>('oldest');
  const [sortMenuOpen, setSortMenuOpen] = useState(false);
  const sortMenuRef = useRef<HTMLDivElement | null>(null);
  const [page, setPage] = useState(1);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    setPage(1);
    setSortMenuOpen(false);
  }, [activeTab]);

  useEffect(() => {
    if (!sortMenuOpen) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (!sortMenuRef.current?.contains(event.target as Node)) {
        setSortMenuOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setSortMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [sortMenuOpen]);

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

  const supportsQueueSort = activeTab === 'PAID' || activeTab === 'IN_PROGRESS';

  const sortedOrders = supportsQueueSort
    ? [...filteredOrders].sort((a, b) => {
        const aTime = Date.parse(a.paid_at ?? a.created_at);
        const bTime = Date.parse(b.paid_at ?? b.created_at);
        if (aTime !== bTime) {
          return sortOrder === 'oldest' ? aTime - bTime : bTime - aTime;
        }
        const aCreated = Date.parse(a.created_at);
        const bCreated = Date.parse(b.created_at);
        return sortOrder === 'oldest' ? aCreated - bCreated : bCreated - aCreated;
      })
    : filteredOrders;

  const pagedOrders = paginate(sortedOrders, page, QUEUE_PAGE_SIZE);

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
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setPage(1);
              }}
              placeholder="Search order code, customer, or table..."
              aria-label="Search live order queue"
              className="w-full h-10 rounded-sm bg-surface-subtle border border-border-subtle pl-9 pr-9 text-sm text-text-primary placeholder:text-text-muted focus:bg-surface focus:border-storm-green"
            />
            {searchQuery ? (
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setPage(1);
                }}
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

        {supportsQueueSort ? (
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-border-subtle">
            <span className="text-xs font-semibold text-text-secondary">
              {activeTab === 'PAID' ? 'Sort Paid / Queue' : 'Sort In Progress'}
            </span>
            <div ref={sortMenuRef} className="relative">
              <button
                type="button"
                data-testid="queue-sort-button"
                aria-haspopup="menu"
                aria-expanded={sortMenuOpen}
                onClick={() => setSortMenuOpen((prev) => !prev)}
                className="inline-flex items-center gap-2 min-h-[34px] px-3 rounded-md bg-surface border border-border-strong hover:bg-surface-subtle text-xs font-semibold text-text-primary transition-colors cursor-pointer"
              >
                <ArrowUpDown className="w-3.5 h-3.5 text-accent-text" aria-hidden="true" />
                <span>
                  Sort: {sortOrder === 'oldest' ? 'Oldest First (FIFO)' : 'Newest First'}
                </span>
                <ChevronDown className="w-3.5 h-3.5 text-text-muted" aria-hidden="true" />
              </button>

              {sortMenuOpen ? (
                <div
                  role="menu"
                  aria-label="Queue sort order"
                  className="absolute right-0 mt-1.5 z-40 w-48 rounded-md bg-elevated border border-border-subtle shadow-[var(--shadow-modal)] py-1 text-xs"
                >
                  {(
                    [
                      { value: 'oldest', label: 'Oldest First (FIFO)', testId: 'queue-sort-oldest' },
                      { value: 'newest', label: 'Newest First', testId: 'queue-sort-newest' },
                    ] as const
                  ).map((option) => {
                    const selected = sortOrder === option.value;
                    return (
                      <button
                        key={option.value}
                        type="button"
                        role="menuitemradio"
                        aria-checked={selected}
                        data-testid={option.testId}
                        onClick={() => {
                          setSortOrder(option.value);
                          setPage(1);
                          setSortMenuOpen(false);
                        }}
                        className={`w-full px-3 py-2 text-left flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                          selected
                            ? 'font-semibold text-accent-text bg-vivid-cyan-100/50'
                            : 'font-medium text-text-primary hover:bg-surface-subtle'
                        }`}
                      >
                        <span>{option.label}</span>
                        {selected ? <Check className="w-3.5 h-3.5 shrink-0" aria-hidden="true" /> : null}
                      </button>
                    );
                  })}
                </div>
              ) : null}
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
        <div className="space-y-3">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {pagedOrders.items.map((order) => {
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
                    ) : order.order_status === 'PAID' || order.order_status === 'IN_PROGRESS' ? (
                      <span
                        data-testid={
                          order.order_status === 'PAID'
                            ? `paid-entry-time-${order.id}`
                            : `in-progress-entry-time-${order.id}`
                        }
                        className="inline-flex items-center gap-1 text-xs font-mono font-semibold text-text-secondary tabular-nums"
                        title={
                          order.order_status === 'PAID'
                            ? 'Entered Paid / Queue (WIB)'
                            : 'Entered In Progress (WIB)'
                        }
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
          <Pagination
            name="orders"
            page={pagedOrders.page}
            totalPages={pagedOrders.totalPages}
            total={pagedOrders.total}
            from={pagedOrders.from}
            to={pagedOrders.to}
            onPageChange={setPage}
          />
        </div>
      )}
    </div>
  );
}
