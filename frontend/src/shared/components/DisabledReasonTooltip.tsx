import { useId, useState, type ReactNode } from 'react';

export interface DisabledReasonTooltipProps {
  disabled: boolean;
  reasons: string[];
  children: ReactNode;
  align?: 'left' | 'right' | 'center';
  testId?: string;
}

export function DisabledReasonTooltip({
  disabled,
  reasons,
  children,
  align = 'right',
  testId = 'disabled-reason-tooltip',
}: DisabledReasonTooltipProps) {
  const [open, setOpen] = useState(false);
  const tooltipId = useId();

  const activeReasons = reasons.filter((r) => r.trim().length > 0);
  const showTooltip = disabled && activeReasons.length > 0;

  if (!showTooltip) {
    return <>{children}</>;
  }

  const alignClasses =
    align === 'left'
      ? 'left-0'
      : align === 'center'
        ? 'left-1/2 -translate-x-1/2'
        : 'right-0';

  return (
    <span
      tabIndex={0}
      aria-describedby={tooltipId}
      data-testid={`${testId}-trigger`}
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
      onFocus={() => setOpen(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setOpen(false);
        }
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          setOpen(false);
        }
      }}
      className="relative inline-flex rounded-md focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-text"
    >
      <span className="pointer-events-none inline-flex">{children}</span>
      {open ? (
        <span
          id={tooltipId}
          role="tooltip"
          data-testid={testId}
          className={`absolute bottom-full mb-2 ${alignClasses} z-[70] w-72 rounded-lg bg-storm-green text-text-inverse border border-storm-green-700 shadow-xl px-3 py-2.5 text-left text-xs pointer-events-none`}
        >
          <span className="block font-semibold text-vivid-cyan mb-1">
            Complete the following to submit:
          </span>
          <ul className="space-y-1 list-disc pl-4">
            {activeReasons.map((reason) => (
              <li key={reason} className="leading-snug text-text-inverse/95">
                {reason}
              </li>
            ))}
          </ul>
        </span>
      ) : null}
    </span>
  );
}
