import { useEffect, useId, useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';

export type DrawerPlacement = 'right' | 'bottom' | 'responsive';

export interface DrawerProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  placement?: DrawerPlacement;
  widthClass?: string;
  footer?: ReactNode;
  children: ReactNode;
}

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function Drawer({
  open,
  onClose,
  title,
  subtitle,
  placement = 'right',
  widthClass = 'md:w-[440px]',
  footer,
  children,
}: DrawerProps) {
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open) return;

    previousFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;

    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const focusTimer = window.setTimeout(() => {
      const firstFocusable = panelRef.current?.querySelector<HTMLElement>(FOCUSABLE_SELECTOR);
      (firstFocusable ?? closeBtnRef.current)?.focus();
    }, 0);

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key !== 'Tab' || !panelRef.current) return;

      const focusables = Array.from(
        panelRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
      );
      if (focusables.length === 0) return;

      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (!first || !last) return;

      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.clearTimeout(focusTimer);
      window.removeEventListener('keydown', handleKeyDown);
      document.body.style.overflow = prevOverflow;
      previousFocusRef.current?.focus();
    };
  }, [open, onClose]);

  if (!open) return null;

  const containerAlignClass =
    placement === 'bottom'
      ? 'items-end justify-center'
      : placement === 'responsive'
        ? 'items-end md:items-stretch md:justify-end'
        : 'items-stretch justify-end';

  const panelShapeClass =
    placement === 'bottom'
      ? 'w-full max-w-[720px] max-h-[88vh] rounded-t-lg border-t'
      : placement === 'responsive'
        ? `w-full max-h-[88vh] md:max-h-none md:h-full ${widthClass} rounded-t-lg md:rounded-none border-t md:border-t-0 md:border-l`
        : `w-full max-w-[92vw] h-full ${widthClass} border-l`;

  return (
    <div
      className={`fixed inset-0 z-50 flex ${containerAlignClass}`}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
    >
      <div
        className="fixed inset-0 bg-storm-green/45 transition-opacity duration-[var(--duration-enter)]"
        onClick={onClose}
        aria-hidden="true"
      />

      <div
        ref={panelRef}
        className={`relative z-10 flex flex-col bg-elevated border-border-subtle shadow-[var(--shadow-modal)] overflow-hidden ${panelShapeClass}`}
      >
        <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-border-subtle shrink-0">
          <div className="min-w-0">
            <h2 id={titleId} className="font-display text-lg font-semibold text-text-primary">
              {title}
            </h2>
            {subtitle ? <p className="mt-0.5 text-xs text-text-secondary">{subtitle}</p> : null}
          </div>

          <button
            ref={closeBtnRef}
            type="button"
            onClick={onClose}
            aria-label="Close drawer"
            className="inline-flex items-center justify-center w-10 h-10 -mr-1.5 -mt-1 rounded-md text-text-secondary hover:bg-surface-subtle hover:text-text-primary transition-colors duration-150 cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" strokeWidth={1.75} aria-hidden="true" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4">{children}</div>

        {footer ? (
          <div className="px-5 py-3.5 border-t border-border-subtle bg-surface shrink-0 pb-[calc(14px+env(safe-area-inset-bottom))]">
            {footer}
          </div>
        ) : null}
      </div>
    </div>
  );
}
