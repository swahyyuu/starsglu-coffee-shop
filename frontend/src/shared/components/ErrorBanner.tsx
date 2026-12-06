import { AlertCircle, AlertTriangle, RefreshCw, X } from 'lucide-react';

export interface ErrorBannerProps {
  title?: string;
  message: string;
  tone?: 'danger' | 'warning';
  onRetry?: () => void;
  retryLabel?: string;
  onDismiss?: () => void;
  className?: string;
}

export function ErrorBanner({
  title,
  message,
  tone = 'danger',
  onRetry,
  retryLabel = 'Retry',
  onDismiss,
  className = '',
}: ErrorBannerProps) {
  const isWarning = tone === 'warning';
  const Icon = isWarning ? AlertTriangle : AlertCircle;

  const containerClasses = isWarning
    ? 'bg-status-warning-bg text-status-warning-text border-status-warning-border'
    : 'bg-status-danger-bg text-status-danger-text border-status-danger-border';

  const buttonClasses = isWarning
    ? 'border-status-warning-border text-status-warning-text hover:bg-surface-subtle'
    : 'border-status-danger-border text-status-danger-text hover:bg-surface-subtle';

  return (
    <div
      role="alert"
      className={`rounded-md border px-4 py-3 flex flex-wrap items-start justify-between gap-3 ${containerClasses} ${className}`}
    >
      <div className="flex items-start gap-2.5 min-w-0 flex-1">
        <Icon className="w-5 h-5 mt-0.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
        <div className="min-w-0 text-sm">
          {title ? <p className="font-semibold">{title}</p> : null}
          <p className={title ? 'mt-0.5' : 'font-medium'}>{message}</p>
        </div>
      </div>

      <div className="flex items-center gap-2 shrink-0">
        {onRetry ? (
          <button
            type="button"
            onClick={onRetry}
            className={`inline-flex items-center gap-1.5 min-h-[36px] px-3 rounded-sm border bg-surface text-xs font-semibold transition-colors duration-150 cursor-pointer ${buttonClasses}`}
          >
            <RefreshCw className="w-3.5 h-3.5" strokeWidth={1.75} aria-hidden="true" />
            <span>{retryLabel}</span>
          </button>
        ) : null}
        {onDismiss ? (
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Dismiss alert"
            className="inline-flex items-center justify-center w-8 h-8 rounded-sm hover:bg-surface/60 cursor-pointer"
          >
            <X className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />
          </button>
        ) : null}
      </div>
    </div>
  );
}
