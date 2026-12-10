import { AlertCircle, AlertTriangle, RefreshCw, RotateCcw, X } from 'lucide-react';
import { resolveErrorGuidance, type ErrorTone } from '../errorGuidance';

export interface ActionableErrorBannerProps {
  error?: unknown;
  title?: string;
  message?: string;
  code?: string;
  status?: number;
  tone?: ErrorTone;
  steps?: readonly string[];
  onRetry?: () => void;
  retryLabel?: string;
  onReset?: () => void;
  resetLabel?: string;
  onDismiss?: () => void;
  className?: string;
}

export function ActionableErrorBanner({
  error,
  title,
  message,
  code,
  status,
  tone,
  steps,
  onRetry,
  retryLabel = 'Retry',
  onReset,
  resetLabel = 'Reset',
  onDismiss,
  className = '',
}: ActionableErrorBannerProps) {
  const guidance = resolveErrorGuidance({ error, title, message, code, status, tone, steps });
  const isWarning = guidance.tone === 'warning';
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
      aria-live="polite"
      data-testid="actionable-error-banner"
      className={`rounded-md border px-4 py-3 flex flex-wrap items-start justify-between gap-3 ${containerClasses} ${className}`}
    >
      <div className="flex items-start gap-2.5 min-w-0 flex-1">
        <Icon className="w-5 h-5 mt-0.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
        <div className="min-w-0 text-sm">
          <p data-testid="error-guidance-headline" className="font-semibold">
            {guidance.headline}
          </p>
          <p data-testid="error-guidance-explanation" className="mt-0.5 leading-snug">
            {guidance.explanation}
          </p>
          {guidance.steps.length > 0 ? (
            <ul
              data-testid="error-recovery-steps"
              className="mt-2 space-y-1 text-xs list-disc pl-4 opacity-95"
            >
              {guidance.steps.map((step) => (
                <li key={step}>{step}</li>
              ))}
            </ul>
          ) : null}
        </div>
      </div>

      {onRetry || onReset || onDismiss ? (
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
          {onReset ? (
            <button
              type="button"
              onClick={onReset}
              className={`inline-flex items-center gap-1.5 min-h-[36px] px-3 rounded-sm border bg-surface text-xs font-semibold transition-colors duration-150 cursor-pointer ${buttonClasses}`}
            >
              <RotateCcw className="w-3.5 h-3.5" strokeWidth={1.75} aria-hidden="true" />
              <span>{resetLabel}</span>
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
      ) : null}
    </div>
  );
}
