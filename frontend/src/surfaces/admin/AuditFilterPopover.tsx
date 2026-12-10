import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Filter } from 'lucide-react';
import type { AuditDateMode } from '@starsglu/contracts';
import { Button } from '../../shared/components';
import {
  countActiveAuditFilters,
  createDefaultAuditFilter,
  validateAuditFilter,
  type AuditFilterState,
} from './auditFilterState';

export interface AuditFilterPopoverProps {
  /** `data-testid` / element id prefix, e.g. `staff-audit` or `sales-audit`. */
  prefix: string;
  dialogLabel: string;
  value: AuditFilterState;
  onApply: (next: AuditFilterState) => void;
  /** Which text facet comes first: staff audit leads with Actor, sales audit with Full Name. */
  textOrder: 'actor-first' | 'full-name-first';
  selectLabel: string;
  selectOptions: ReadonlyArray<{ value: string; label: string }>;
}

const DATE_MODE_OPTIONS: ReadonlyArray<{ value: AuditDateMode; label: string }> = [
  { value: 'ALL', label: 'All Dates' },
  { value: 'SPECIFIC_DATE', label: 'Specific Date' },
  { value: 'DATE_RANGE', label: 'From Date – To Date' },
];

const FIELD_INPUT_CLASS =
  'w-full h-9 px-2.5 rounded-sm border border-border-strong bg-surface text-xs text-text-primary';
const FIELD_LABEL_CLASS = 'block text-[11px] font-semibold text-text-muted mb-1';

interface PopoverPosition {
  top: number;
  left: number;
  width: number;
}

/** Unified "Filter" button + accessible portal popover for Staff & Sales History Audits. */
export function AuditFilterPopover({
  prefix,
  dialogLabel,
  value,
  onApply,
  textOrder,
  selectLabel,
  selectOptions,
}: AuditFilterPopoverProps) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<AuditFilterState>(value);
  const [position, setPosition] = useState<PopoverPosition>({ top: 0, left: 0, width: 336 });
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const panelId = useId();

  const activeCount = countActiveAuditFilters(value);
  const validationError = validateAuditFilter(draft);

  const updatePosition = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const width = Math.min(340, Math.max(260, window.innerWidth - 16));
    const left = Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8));
    const estimatedHeight = 420;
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

  const actorField = (
    <div key="actor">
      <label htmlFor={`${prefix}-filter-actor`} className={FIELD_LABEL_CLASS}>
        Actor
      </label>
      <input
        id={`${prefix}-filter-actor`}
        data-testid={`${prefix}-filter-actor`}
        type="search"
        autoComplete="off"
        maxLength={60}
        placeholder="Username"
        value={draft.actor}
        onChange={(e) => setDraft({ ...draft, actor: e.target.value })}
        className={FIELD_INPUT_CLASS}
      />
    </div>
  );

  const fullNameField = (
    <div key="full-name">
      <label htmlFor={`${prefix}-filter-full-name`} className={FIELD_LABEL_CLASS}>
        Full Name
      </label>
      <input
        id={`${prefix}-filter-full-name`}
        data-testid={`${prefix}-filter-full-name`}
        type="search"
        autoComplete="off"
        maxLength={120}
        placeholder="Actor full name"
        value={draft.fullName}
        onChange={(e) => setDraft({ ...draft, fullName: e.target.value })}
        className={FIELD_INPUT_CLASS}
      />
    </div>
  );

  return (
    <div className="relative">
      <button
        ref={triggerRef}
        type="button"
        data-testid={`${prefix}-filter-button`}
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
            data-testid={`${prefix}-filter-badge`}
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
              aria-label={dialogLabel}
              data-testid={`${prefix}-filter-panel`}
              style={{
                position: 'fixed',
                top: `${position.top}px`,
                left: `${position.left}px`,
                width: `${position.width}px`,
              }}
              className="z-[70] max-h-[calc(100vh-24px)] overflow-y-auto rounded-md bg-surface border border-border-strong shadow-lg p-4 space-y-3.5"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {textOrder === 'actor-first'
                  ? [actorField, fullNameField]
                  : [fullNameField, actorField]}
              </div>

              <div>
                <label htmlFor={`${prefix}-filter-select`} className={FIELD_LABEL_CLASS}>
                  {selectLabel}
                </label>
                <select
                  id={`${prefix}-filter-select`}
                  data-testid={`${prefix}-filter-select`}
                  value={draft.select}
                  onChange={(e) => setDraft({ ...draft, select: e.target.value })}
                  className={FIELD_INPUT_CLASS}
                >
                  {selectOptions.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              <fieldset className="space-y-1.5">
                <legend className="text-[11px] font-semibold uppercase tracking-wide text-text-muted mb-1">
                  Date Range Mode (WIB)
                </legend>
                {DATE_MODE_OPTIONS.map((opt) => (
                  <label
                    key={opt.value}
                    className="flex items-center gap-2 text-sm text-text-primary cursor-pointer"
                  >
                    <input
                      type="radio"
                      name={`${prefix}-date-mode`}
                      data-testid={`${prefix}-mode-${opt.value}`}
                      checked={draft.dateMode === opt.value}
                      onChange={() => setDraft({ ...draft, dateMode: opt.value })}
                    />
                    {opt.label}
                  </label>
                ))}

                {draft.dateMode === 'SPECIFIC_DATE' ? (
                  <div className="pt-1">
                    <label htmlFor={`${prefix}-specific-date`} className={FIELD_LABEL_CLASS}>
                      Date (WIB)
                    </label>
                    <input
                      id={`${prefix}-specific-date`}
                      data-testid={`${prefix}-specific-date`}
                      type="date"
                      value={draft.specificDate}
                      onChange={(e) => setDraft({ ...draft, specificDate: e.target.value })}
                      className={`${FIELD_INPUT_CLASS} tabular-nums`}
                    />
                  </div>
                ) : null}

                {draft.dateMode === 'DATE_RANGE' ? (
                  <div className="pt-1 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label htmlFor={`${prefix}-from-date`} className={FIELD_LABEL_CLASS}>
                        From Date (WIB)
                      </label>
                      <input
                        id={`${prefix}-from-date`}
                        data-testid={`${prefix}-from-date`}
                        type="date"
                        value={draft.dateFrom}
                        onChange={(e) => setDraft({ ...draft, dateFrom: e.target.value })}
                        className={`${FIELD_INPUT_CLASS} tabular-nums`}
                      />
                    </div>
                    <div>
                      <label htmlFor={`${prefix}-to-date`} className={FIELD_LABEL_CLASS}>
                        To Date (WIB)
                      </label>
                      <input
                        id={`${prefix}-to-date`}
                        data-testid={`${prefix}-to-date`}
                        type="date"
                        value={draft.dateTo}
                        onChange={(e) => setDraft({ ...draft, dateTo: e.target.value })}
                        className={`${FIELD_INPUT_CLASS} tabular-nums`}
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
                  data-testid={`${prefix}-filter-reset`}
                  onClick={() => {
                    const cleared = createDefaultAuditFilter();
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
                  data-testid={`${prefix}-filter-apply`}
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
