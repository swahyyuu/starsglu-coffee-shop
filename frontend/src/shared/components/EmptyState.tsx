import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Inbox } from 'lucide-react';
import { Button } from './Button';

export interface EmptyStateProps {
  title: string;
  description?: string;
  icon?: ReactNode;
  actionLabel?: string;
  onAction?: () => void;
  actionTo?: string;
  className?: string;
}

export function EmptyState({
  title,
  description,
  icon,
  actionLabel,
  onAction,
  actionTo,
  className = '',
}: EmptyStateProps) {
  return (
    <div
      className={`rounded-md bg-surface border border-border-subtle px-6 py-10 text-center flex flex-col items-center justify-center gap-3 ${className}`}
    >
      <div className="w-11 h-11 rounded-full bg-surface-subtle text-storm-green-400 flex items-center justify-center">
        {icon ?? <Inbox className="w-5 h-5" strokeWidth={1.75} aria-hidden="true" />}
      </div>

      <div className="max-w-sm">
        <h3 className="font-display text-base font-semibold text-text-primary">{title}</h3>
        {description ? <p className="mt-1 text-sm text-text-secondary">{description}</p> : null}
      </div>

      {actionLabel && actionTo ? (
        <Link
          to={actionTo}
          className="mt-1 inline-flex items-center justify-center min-h-[44px] px-4 rounded-md bg-storm-green text-text-inverse text-sm font-semibold hover:bg-storm-green-800 transition-colors duration-150"
        >
          {actionLabel}
        </Link>
      ) : null}

      {actionLabel && onAction && !actionTo ? (
        <Button variant="secondary" onClick={onAction} className="mt-1">
          {actionLabel}
        </Button>
      ) : null}
    </div>
  );
}
