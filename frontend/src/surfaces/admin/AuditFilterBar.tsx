import { useEffect, useRef, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import type { AuditDateMode } from '@starsglu/contracts';
import { Button } from '../../shared/components';
import { createDefaultAuditFilter, type AuditFilterState } from './auditFilterState';

export interface AuditFilterBarProps {
  /** `data-testid` / element id prefix, e.g. `staff-audit` or `sales-audit`. */
  prefix: string;
  value: AuditFilterState;
  onChange: (next: AuditFilterState) => void;
  /** Which text facet comes first: staff audit leads with Actor, sales audit with Full Name. */
  textOrder: 'actor-first' | 'full-name-first';
  selectLabel: string;
  selectOptions: ReadonlyArray<{ value: string; label: string }>;
}

const INPUT_CLASS =
  'h-9 px-2.5 rounded-sm border border-border-strong bg-surface text-xs text-text-primary';
const LABEL_CLASS = 'block text-[11px] font-semibold text-text-muted mb-1';
const DEBOUNCE_MS = 300;

const MODE_LABELS: Record<AuditDateMode, string> = {
  ALL: 'All',
  SPECIFIC_DATE: 'Specific Date',
  DATE_RANGE: 'From Date – To Date',
};

export function AuditFilterBar({
  prefix,
  value,
  onChange,
  textOrder,
  selectLabel,
  selectOptions,
}: AuditFilterBarProps) {
  const [actorDraft, setActorDraft] = useState(value.actor);
  const [fullNameDraft, setFullNameDraft] = useState(value.fullName);
  const valueRef = useRef(value);
  valueRef.current = value;

  // Re-sync drafts when the parent changes them (e.g. Reset Filters).
  useEffect(() => setActorDraft(value.actor), [value.actor]);
  useEffect(() => setFullNameDraft(value.fullName), [value.fullName]);

  // Debounce free-text facets so each keystroke does not refetch the ledger.
  useEffect(() => {
    if (actorDraft === valueRef.current.actor) return;
    const timer = setTimeout(
      () => onChange({ ...valueRef.current, actor: actorDraft }),
      DEBOUNCE_MS,
    );
    return () => clearTimeout(timer);
  }, [actorDraft, onChange]);
  useEffect(() => {
    if (fullNameDraft === valueRef.current.fullName) return;
    const timer = setTimeout(
      () => onChange({ ...valueRef.current, fullName: fullNameDraft }),
      DEBOUNCE_MS,
    );
    return () => clearTimeout(timer);
  }, [fullNameDraft, onChange]);

  const actorField = (
    <div key="actor">
      <label htmlFor={`${prefix}-filter-actor`} className={LABEL_CLASS}>
        Actor
      </label>
      <input
        id={`${prefix}-filter-actor`}
        data-testid={`${prefix}-filter-actor`}
        type="search"
        autoComplete="off"
        maxLength={60}
        placeholder="Username"
        value={actorDraft}
        onChange={(e) => setActorDraft(e.target.value)}
        className={`${INPUT_CLASS} w-36`}
      />
    </div>
  );
  const fullNameField = (
    <div key="full-name">
      <label htmlFor={`${prefix}-filter-full-name`} className={LABEL_CLASS}>
        Full Name
      </label>
      <input
        id={`${prefix}-filter-full-name`}
        data-testid={`${prefix}-filter-full-name`}
        type="search"
        autoComplete="off"
        maxLength={120}
        placeholder="Actor full name"
        value={fullNameDraft}
        onChange={(e) => setFullNameDraft(e.target.value)}
        className={`${INPUT_CLASS} w-44`}
      />
    </div>
  );

  return (
    <div
      role="search"
      aria-label={`${prefix} filters`}
      className="px-5 py-3 border-b border-border-subtle bg-surface-subtle/50 flex flex-wrap items-end gap-3"
    >
      {textOrder === 'actor-first' ? [actorField, fullNameField] : [fullNameField, actorField]}

      <div>
        <label htmlFor={`${prefix}-filter-select`} className={LABEL_CLASS}>
          {selectLabel}
        </label>
        <select
          id={`${prefix}-filter-select`}
          data-testid={`${prefix}-filter-select`}
          value={value.select}
          onChange={(e) => onChange({ ...value, select: e.target.value })}
          className={`${INPUT_CLASS} w-40`}
        >
          {selectOptions.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
      </div>

      <div className="inline-flex rounded-sm border border-border-strong bg-surface p-0.5">
        {(['ALL', 'SPECIFIC_DATE', 'DATE_RANGE'] as const).map((mode) => (
          <button
            key={mode}
            type="button"
            data-testid={`${prefix}-mode-${mode}`}
            aria-pressed={value.dateMode === mode}
            onClick={() => onChange({ ...value, dateMode: mode })}
            className={`px-3 py-1.5 text-xs font-semibold rounded-sm transition-colors cursor-pointer ${
              value.dateMode === mode
                ? 'bg-storm-green text-text-inverse'
                : 'text-text-secondary hover:bg-surface-subtle'
            }`}
          >
            {MODE_LABELS[mode]}
          </button>
        ))}
      </div>

      {value.dateMode === 'SPECIFIC_DATE' ? (
        <div>
          <label htmlFor={`${prefix}-specific-date`} className={LABEL_CLASS}>
            Date (WIB)
          </label>
          <input
            id={`${prefix}-specific-date`}
            data-testid={`${prefix}-specific-date`}
            type="date"
            value={value.specificDate}
            onChange={(e) => onChange({ ...value, specificDate: e.target.value })}
            className={`${INPUT_CLASS} tabular-nums`}
          />
        </div>
      ) : null}

      {value.dateMode === 'DATE_RANGE' ? (
        <>
          <div>
            <label htmlFor={`${prefix}-from-date`} className={LABEL_CLASS}>
              From Date (WIB)
            </label>
            <input
              id={`${prefix}-from-date`}
              data-testid={`${prefix}-from-date`}
              type="date"
              value={value.dateFrom}
              onChange={(e) => onChange({ ...value, dateFrom: e.target.value })}
              className={`${INPUT_CLASS} tabular-nums`}
            />
          </div>
          <div>
            <label htmlFor={`${prefix}-to-date`} className={LABEL_CLASS}>
              To Date (WIB)
            </label>
            <input
              id={`${prefix}-to-date`}
              data-testid={`${prefix}-to-date`}
              type="date"
              value={value.dateTo}
              onChange={(e) => onChange({ ...value, dateTo: e.target.value })}
              className={`${INPUT_CLASS} tabular-nums`}
            />
          </div>
        </>
      ) : null}

      <Button
        variant="ghost"
        size="sm"
        data-testid={`${prefix}-filter-reset`}
        leftIcon={<RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />}
        onClick={() => {
          setActorDraft('');
          setFullNameDraft('');
          onChange(createDefaultAuditFilter());
        }}
      >
        Reset Filters
      </Button>
    </div>
  );
}
