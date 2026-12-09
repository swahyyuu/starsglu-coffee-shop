import { Clock, History, ShieldCheck, User } from 'lucide-react';
import { formatWibDateTime } from '@starsglu/contracts';
import { Drawer, EmptyState, ErrorBanner, Skeleton } from '../../shared/components';

export interface AuditTimelineEntry {
  id: string;
  action: string;
  actorLabel: string;
  actorRole?: string | null;
  createdAt: string;
  summary?: string;
  details?: string[];
  beforeSnapshot?: Record<string, unknown> | null;
  afterSnapshot?: Record<string, unknown> | null;
  metadata?: Record<string, unknown> | null;
}

export interface AuditDrawerProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  loading: boolean;
  error: string | null;
  onRetry?: () => void;
  entries: AuditTimelineEntry[];
  emptyTitle?: string;
  emptyDescription?: string;
  headerSummary?: React.ReactNode;
  includeSeconds?: boolean;
}

function formatSnapshotJson(data: Record<string, unknown> | null | undefined): string {
  if (!data || Object.keys(data).length === 0) return '—';
  return JSON.stringify(data, null, 2);
}

export function AuditDrawer({
  open,
  onClose,
  title,
  subtitle,
  loading,
  error,
  onRetry,
  entries,
  emptyTitle = 'No audit records yet',
  emptyDescription = 'Immutable audit events will appear here once actions occur.',
  headerSummary,
  includeSeconds = false,
}: AuditDrawerProps) {
  return (
    <Drawer
      open={open}
      onClose={onClose}
      title={title}
      subtitle={subtitle}
      placement="right"
      widthClass="md:w-[480px]"
    >
      <div className="space-y-4">
        {headerSummary}

        {error ? (
          <ErrorBanner message={error} onRetry={onRetry} />
        ) : null}

        {loading ? (
          <div className="space-y-3" aria-busy="true" aria-label="Loading audit history">
            <Skeleton variant="table-row" count={4} />
          </div>
        ) : entries.length === 0 ? (
          <EmptyState
            title={emptyTitle}
            description={emptyDescription}
            icon={<History className="w-5 h-5" strokeWidth={1.75} aria-hidden="true" />}
          />
        ) : (
          <ol className="space-y-3" aria-label="Chronological audit timeline">
            {entries.map((entry) => {
              const hasDiff =
                (entry.beforeSnapshot && Object.keys(entry.beforeSnapshot).length > 0) ||
                (entry.afterSnapshot && Object.keys(entry.afterSnapshot).length > 0);

              return (
                <li
                  key={entry.id}
                  className="rounded-md bg-surface border border-border-subtle p-3.5 space-y-2.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-vivid-cyan-100 border border-status-info-border px-2.5 py-0.5 font-mono text-[11px] font-semibold text-status-info-text">
                      <ShieldCheck className="w-3.5 h-3.5" strokeWidth={1.75} aria-hidden="true" />
                      <span>{entry.action}</span>
                    </span>
                    <span className="inline-flex items-center gap-1 text-xs text-text-muted tabular-nums">
                      <Clock className="w-3.5 h-3.5" strokeWidth={1.75} aria-hidden="true" />
                      <span>{formatWibDateTime(entry.createdAt, includeSeconds)}</span>
                    </span>
                  </div>

                  <div className="flex items-center gap-1.5 text-xs text-text-secondary">
                    <User className="w-3.5 h-3.5 text-text-muted" strokeWidth={1.75} aria-hidden="true" />
                    <span className="font-semibold text-text-primary">{entry.actorLabel}</span>
                    {entry.actorRole ? (
                      <span className="rounded-sm bg-surface-subtle px-1.5 py-0.5 font-mono text-[11px] text-text-secondary">
                        {entry.actorRole}
                      </span>
                    ) : null}
                  </div>

                  {entry.summary ? (
                    <div className="space-y-1.5 pt-0.5">
                      <p className="text-xs font-medium text-text-primary leading-relaxed">
                        {entry.summary}
                      </p>
                      {entry.details && entry.details.length > 0 ? (
                        <ul className="list-disc list-inside space-y-0.5 text-xs text-text-secondary tabular-nums">
                          {entry.details.map((detail, idx) => (
                            <li key={`${entry.id}-detail-${idx}`}>{detail}</li>
                          ))}
                        </ul>
                      ) : null}
                    </div>
                  ) : (
                    <>
                      {hasDiff ? (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                          <div className="rounded-sm bg-surface-subtle border border-border-subtle p-2">
                            <p className="text-[11px] font-semibold uppercase tracking-wide text-text-muted">
                              Before
                            </p>
                            <pre className="mt-1 font-mono text-[11px] text-text-secondary whitespace-pre-wrap break-words tabular-nums">
                              {formatSnapshotJson(entry.beforeSnapshot)}
                            </pre>
                          </div>
                          <div className="rounded-sm bg-vivid-cyan-100/60 border border-status-info-border p-2">
                            <p className="text-[11px] font-semibold uppercase tracking-wide text-accent-text">
                              After
                            </p>
                            <pre className="mt-1 font-mono text-[11px] text-text-primary whitespace-pre-wrap break-words tabular-nums">
                              {formatSnapshotJson(entry.afterSnapshot)}
                            </pre>
                          </div>
                        </div>
                      ) : null}

                      {entry.metadata && Object.keys(entry.metadata).length > 0 ? (
                        <p className="font-mono text-[11px] text-text-muted break-words">
                          Meta: {JSON.stringify(entry.metadata)}
                        </p>
                      ) : null}
                    </>
                  )}
                </li>
              );
            })}
          </ol>
        )}
      </div>
    </Drawer>
  );
}
