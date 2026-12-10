import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Filter } from 'lucide-react';
import type { CategoryDto } from '@starsglu/contracts';
import { Button } from '../../shared/components';
import {
  countActiveProductsFilters,
  createDefaultProductsFilter,
  type ProductStockFilter,
  type ProductsFilterState,
} from './productsFilterState';

export interface ProductsFilterPopoverProps {
  categories: CategoryDto[];
  value: ProductsFilterState;
  onApply: (next: ProductsFilterState) => void;
}

interface PopoverPosition {
  top: number;
  left: number;
  width: number;
}

const SELECT_CLASS =
  'w-full h-9 px-2.5 rounded-sm border border-border-strong bg-surface text-xs text-text-primary';
const LABEL_CLASS = 'block text-[11px] font-semibold uppercase tracking-wide text-text-muted mb-1';

/** Unified "Filter" button + accessible portal popover for Admin Products (Category + Stock State). */
export function ProductsFilterPopover({
  categories,
  value,
  onApply,
}: ProductsFilterPopoverProps) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<ProductsFilterState>(value);
  const [position, setPosition] = useState<PopoverPosition>({ top: 0, left: 0, width: 320 });
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const panelId = useId();
  const categorySelectId = useId();
  const stockSelectId = useId();

  const activeCount = countActiveProductsFilters(value);

  const updatePosition = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const width = Math.min(320, Math.max(260, window.innerWidth - 16));
    const left = Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8));
    const estimatedHeight = 250;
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
        data-testid="products-filter-button"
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
            data-testid="products-filter-badge"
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
              aria-label="Filter products"
              data-testid="products-filter-panel"
              style={{
                position: 'fixed',
                top: `${position.top}px`,
                left: `${position.left}px`,
                width: `${position.width}px`,
              }}
              className="z-[70] max-h-[calc(100vh-24px)] overflow-y-auto rounded-md bg-surface border border-border-strong shadow-lg p-4 space-y-3.5"
            >
              <div>
                <label htmlFor={categorySelectId} className={LABEL_CLASS}>
                  Category
                </label>
                <select
                  id={categorySelectId}
                  aria-label="Filter by category"
                  data-testid="products-filter-category"
                  value={draft.categoryId}
                  onChange={(e) => setDraft({ ...draft, categoryId: e.target.value })}
                  className={SELECT_CLASS}
                >
                  <option value="ALL">All Categories</option>
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor={stockSelectId} className={LABEL_CLASS}>
                  Stock State
                </label>
                <select
                  id={stockSelectId}
                  aria-label="Filter by stock status"
                  data-testid="products-filter-stock"
                  value={draft.stock}
                  onChange={(e) =>
                    setDraft({ ...draft, stock: e.target.value as ProductStockFilter })
                  }
                  className={SELECT_CLASS}
                >
                  <option value="ALL">All Stock States</option>
                  <option value="IN_STOCK">In Stock</option>
                  <option value="SOLD_OUT">Out of Stock</option>
                </select>
              </div>

              <div className="flex items-center justify-end gap-2 pt-1">
                <Button
                  variant="ghost"
                  size="sm"
                  data-testid="products-filter-reset"
                  onClick={() => {
                    const cleared = createDefaultProductsFilter();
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
                  data-testid="products-filter-apply"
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
