import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { MoreVertical } from 'lucide-react';

export interface RowActionMenuItem {
  id: string;
  label: string;
  icon?: ReactNode;
  onClick: () => void;
  danger?: boolean;
  dividerBefore?: boolean;
  testId?: string;
  disabled?: boolean;
}

export interface RowActionMenuProps {
  ariaLabel: string;
  triggerTestId?: string;
  items: RowActionMenuItem[];
}

interface MenuPosition {
  top: number;
  left: number;
}

const MENU_WIDTH = 200;

export function RowActionMenu({ ariaLabel, triggerTestId, items }: RowActionMenuProps) {
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState<MenuPosition>({ top: 0, left: 0 });
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const menuOpenedAtRef = useRef<number>(0);

  const updatePosition = () => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const estimatedHeight = items.length * 36 + 20;
    const left = Math.max(8, Math.min(rect.right - MENU_WIDTH, window.innerWidth - MENU_WIDTH - 8));
    const spaceBelow = window.innerHeight - rect.bottom;
    const top =
      spaceBelow >= estimatedHeight || rect.top < estimatedHeight
        ? rect.bottom + 6
        : Math.max(8, rect.top - estimatedHeight - 6);
    setPosition({ top, left });
  };

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (menuRef.current?.contains(target) || triggerRef.current?.contains(target)) {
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

    const handleScroll = () => {
      // Ignore asynchronous scroll events emitted right after clicking a table-edge button on mobile
      if (performance.now() - menuOpenedAtRef.current < 250) return;
      setOpen(false);
    };

    const handleResize = () => setOpen(false);

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    window.addEventListener('scroll', handleScroll, true);
    window.addEventListener('resize', handleResize);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('scroll', handleScroll, true);
      window.removeEventListener('resize', handleResize);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const firstItem = menuRef.current?.querySelector<HTMLButtonElement>(
      '[role="menuitem"]:not([disabled])',
    );
    firstItem?.focus({ preventScroll: true });
  }, [open]);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        data-testid={triggerTestId}
        aria-label={ariaLabel}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => {
          if (open) {
            setOpen(false);
          } else {
            menuOpenedAtRef.current = performance.now();
            updatePosition();
            setOpen(true);
          }
        }}
        className="w-8 h-8 rounded-md border border-border-strong bg-surface hover:bg-surface-subtle text-text-primary inline-flex items-center justify-center transition-colors cursor-pointer"
      >
        <MoreVertical className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />
      </button>

      {open
        ? createPortal(
            <div
              ref={menuRef}
              role="menu"
              aria-label={ariaLabel}
              style={{ position: 'fixed', top: `${position.top}px`, left: `${position.left}px`, width: `${MENU_WIDTH}px` }}
              onKeyDown={(e) => {
                const menuItems = Array.from(
                  menuRef.current?.querySelectorAll<HTMLButtonElement>(
                    '[role="menuitem"]:not([disabled])',
                  ) ?? [],
                );
                if (menuItems.length === 0) return;
                const currentIdx = menuItems.indexOf(document.activeElement as HTMLButtonElement);
                if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  menuItems[(currentIdx + 1) % menuItems.length]?.focus();
                } else if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  menuItems[(currentIdx - 1 + menuItems.length) % menuItems.length]?.focus();
                } else if (e.key === 'Home') {
                  e.preventDefault();
                  menuItems[0]?.focus();
                } else if (e.key === 'End') {
                  e.preventDefault();
                  menuItems[menuItems.length - 1]?.focus();
                }
              }}
              className="z-[70] rounded-md bg-elevated border border-border-subtle shadow-[var(--shadow-modal)] py-1.5 text-xs"
            >
              {items.map((item) => (
                <div key={item.id}>
                  {item.dividerBefore ? (
                    <div className="my-1 border-t border-border-subtle" role="separator" />
                  ) : null}
                  <button
                    type="button"
                    role="menuitem"
                    disabled={item.disabled}
                    data-testid={item.testId}
                    onClick={() => {
                      setOpen(false);
                      item.onClick();
                    }}
                    className={`w-full px-3.5 py-2 text-left flex items-center gap-2 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                      item.danger
                        ? 'font-semibold text-status-danger-text hover:bg-status-danger-bg'
                        : 'font-medium text-text-primary hover:bg-surface-subtle'
                    }`}
                  >
                    {item.icon ? <span className="shrink-0">{item.icon}</span> : null}
                    <span className="truncate">{item.label}</span>
                  </button>
                </div>
              ))}
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
