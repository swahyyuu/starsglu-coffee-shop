import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Filter } from 'lucide-react';
import type { AuditDateMode } from '@starsglu/contracts';
import { Button } from '../../shared/components';
import {
  countActiveOrdersFilters,
  createDefaultOrdersFilter,
  validateOrdersFilter,
  type OrderPaymentMethodFilter,
  type OrderStatusFilter,
  type OrdersFilterState,
} from './ordersFilterState';

export interface OrdersFilterPopoverProps {
  value: OrdersFilterState;
  onApply: (next: OrdersFilterState) => void;
}

const STATUS_OPTIONS: ReadonlyArray<{ value: OrderStatusFilter; label: string }> = [
  { value: '', label: 'All' },
  { value: 'COMPLETED', label: 'Completed' },
  { value: 'CANCELLED', label: 'Cancelled' },
];

const DATE_MODE_OPTIONS: ReadonlyArray<{ value: AuditDateMode; label: string }> = [
  { value: 'ALL', label: 'All Dates' },
  { value: 'SPECIFIC_DATE', label: 'Specific Date' },
  { value: 'DATE_RANGE', label: 'From Date – To Date' },
];

const DATE_INPUT_CLASS =
  'w-full h-9 px-2.5 rounded-sm border border-border-strong bg-surface text-xs text-text-primary tabular-nums';

interface PopoverPosition {
  top: number;
  left: number;
  width: number;
}

/** Single unified Filter button + accessible portal popover (status + payment method + date range). */
export function OrdersFilterPopover({ value, onApply }: OrdersFilterPopoverProps) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<OrdersFilterState>(value);
  const [position, setPosition] = useState<PopoverPosition>({ top: 0, left: 0, width: 320 });
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const panelId = useId();

  const activeCount = countActiveOrdersFilters(value);
  const validationError = validateOrdersFilter(draft);

  const updatePosition = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const width = Math.min(320, Math.max(260, window.innerWidth - 16));
    const left = Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8));
    const estimatedHeight = 400;
    const spaceBelow = window.innerHeight - rect.bottom;
    const top =
      spaceBelow >= estimatedHeight || rect.top < estimatedHeight
        ? Math.min(rect.bottom + 6, Math.max(8, window.innerHeight - 120))
        : Math.max(8, rect.top - estimatedHeight - 6);
    setPosition({ top, left, width });
  }, []);

  const close = (restoreFocus: boolean) => {
    setOpen(false);
    if (restoreFocus) triggerRef.current?.focus();
  };

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (panelRef.current?.contains(target) || triggerRef.current?.contains(target)) {
        return;
      }
      setOpen(false);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    const handleReposition = () => updatePosition();
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    window.addEventListener('scroll', handleReposition, true);
    window.addEventListener('resize', handleReposition);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('scroll', handleReposition, true);
      window.removeEventListener('resize', handleReposition);
    };
  }, [open, updatePosition]);

  const toggle = () => {
    if (!open) {
      setDraft(value);
      updatePosition();
      setOpen(true);
    } else {
      setOpen(false);
    }
  };

  return (
    <div className="relative">
      <button
        ref={triggerRef}
        type="button"
        data-testid="orders-filter-button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={toggle}
        className="inline-flex items-center gap-2 h-[40px] px-3 rounded-sm bg-surface border border-border-strong text-xs font-semibold text-text-primary hover:bg-surface-subtle cursor-pointer"
      >
        <Filter className="w-4 h-4" aria-hidden="true" />
        <span>Filter</span>
        {activeCount > 0 ? (
          <span
            data-testid="orders-filter-badge"
            aria-label={`${activeCount} active filter${activeCount === 1 ? '' : 's'}`}
            className="inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-full bg-storm-green text-text-inverse text-[11px] font-bold tabular-nums"
          >
            {activeCount}
          </span>
        ) : null}
      </button>

      {open
        ? createPortal(
            <div
              ref={panelRef}
              id={panelId}
              role="dialog"
              aria-label="Filter orders"
              data-testid="orders-filter-panel"
              style={{
                position: 'fixed',
                top: `${position.top}px`,
                left: `${position.left}px`,
                width: `${position.width}px`,
              }}
              className="z-[70] max-h-[calc(100vh-24px)] overflow-y-auto rounded-md bg-surface border border-border-strong shadow-lg p-4 space-y-4"
            >
          <fieldset className="space-y-1.5">
            <legend className="text-[11px] font-semibold uppercase tracking-wide text-text-muted mb-1">
              Order Status
            </legend>
            {STATUS_OPTIONS.map((opt) => (
              <label key={opt.label} className="flex items-center gap-2 text-sm text-text-primary cursor-pointer">
                <input
                  type="radio"
                  name="orders-filter-status"
                  data-testid={`orders-filter-status-${opt.value || 'ALL'}`}
                  checked={draft.status === opt.value}
                  onChange={() => setDraft({ ...draft, status: opt.value })}
                />
                {opt.label}
              </label>
            ))}
          </fieldset>

          <div>
            <label
              htmlFor="orders-filter-method"
              className="block text-[11px] font-semibold uppercase tracking-wide text-text-muted mb-1.5"
            >
              Payment Method
            </label>
            <select
              id="orders-filter-method"
              aria-label="Payment Method"
              data-testid="orders-filter-method"
              value={draft.paymentMethod}
              onChange={(e) =>
                setDraft({ ...draft, paymentMethod: e.target.value as OrderPaymentMethodFilter })
              }
              className="w-full h-9 px-2.5 rounded-sm border border-border-strong bg-surface text-xs text-text-primary"
            >
              <option value="">All Methods</option>
              <option value="QR">QRIS</option>
              <option value="CASH">CASH</option>
            </select>
          </div>

          <fieldset className="space-y-1.5">
            <legend className="text-[11px] font-semibold uppercase tracking-wide text-text-muted mb-1">
              Date Range Mode
            </legend>
            {DATE_MODE_OPTIONS.map((opt) => (
              <label key={opt.value} className="flex items-center gap-2 text-sm text-text-primary cursor-pointer">
                <input
                  type="radio"
                  name="orders-filter-date-mode"
                  data-testid={`orders-filter-mode-${opt.value}`}
                  checked={draft.dateMode === opt.value}
                  onChange={() => setDraft({ ...draft, dateMode: opt.value })}
                />
                {opt.label}
              </label>
            ))}

            {draft.dateMode === 'SPECIFIC_DATE' ? (
              <div className="pt-1">
                <label htmlFor="orders-filter-specific-date" className="block text-[11px] font-semibold text-text-muted mb-1">
                  Date (WIB)
                </label>
                <input
                  id="orders-filter-specific-date"
                  data-testid="orders-filter-specific-date"
                  type="date"
                  value={draft.specificDate}
                  onChange={(e) => setDraft({ ...draft, specificDate: e.target.value })}
                  className={DATE_INPUT_CLASS}
                />
              </div>
            ) : null}

            {draft.dateMode === 'DATE_RANGE' ? (
              <div className="pt-1 flex flex-wrap gap-3">
                <div>
                  <label htmlFor="orders-filter-from-date" className="block text-[11px] font-semibold text-text-muted mb-1">
                    From Date (WIB)
                  </label>
                  <input
                    id="orders-filter-from-date"
                    data-testid="orders-filter-from-date"
                    type="date"
                    value={draft.dateFrom}
                    onChange={(e) => setDraft({ ...draft, dateFrom: e.target.value })}
                    className={DATE_INPUT_CLASS}
                  />
                </div>
                <div>
                  <label htmlFor="orders-filter-to-date" className="block text-[11px] font-semibold text-text-muted mb-1">
                    To Date (WIB)
                  </label>
                  <input
                    id="orders-filter-to-date"
                    data-testid="orders-filter-to-date"
                    type="date"
                    value={draft.dateTo}
                    onChange={(e) => setDraft({ ...draft, dateTo: e.target.value })}
                    className={DATE_INPUT_CLASS}
                  />
                </div>
              </div>
            ) : null}
          </fieldset>

          {validationError ? (
            <p role="alert" className="text-xs text-status-danger-text">
              {validationError}
            </p>
          ) : null}

          <div className="flex items-center justify-end gap-2 pt-1">
            <Button
              variant="ghost"
              size="sm"
              data-testid="orders-filter-reset"
              onClick={() => {
                const cleared = createDefaultOrdersFilter();
                setDraft(cleared);
                onApply(cleared);
                close(true);
              }}
            >
              Reset Filters
            </Button>
            <Button
              variant="primary"
              size="sm"
              data-testid="orders-filter-apply"
              disabled={validationError !== null}
              onClick={() => {
                onApply(draft);
                close(true);
              }}
            >
              Apply
            </Button>
          </div>
        </div>,
        document.body,
          )
        : null}
    </div>
  );
}
