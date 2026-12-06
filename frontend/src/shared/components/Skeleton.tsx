export type SkeletonVariant = 'product-card' | 'kpi' | 'chart' | 'table-row' | 'text';

export interface SkeletonProps {
  variant?: SkeletonVariant;
  count?: number;
  className?: string;
}

export function Skeleton({ variant = 'text', count = 1, className = '' }: SkeletonProps) {
  const items = Array.from({ length: Math.max(1, count) });

  if (variant === 'product-card') {
    return (
      <>
        {items.map((_, index) => (
          <div
            key={index}
            aria-hidden="true"
            className={`rounded-md bg-surface border border-border-subtle p-3 flex flex-col gap-3 ${className}`}
          >
            <div className="aspect-square w-full rounded-sm bg-surface-subtle motion-safe:animate-pulse" />
            <div className="h-4 w-3/4 rounded-sm bg-surface-subtle motion-safe:animate-pulse" />
            <div className="flex items-center justify-between gap-2 pt-1">
              <div className="h-4 w-1/2 rounded-sm bg-surface-subtle motion-safe:animate-pulse" />
              <div className="w-9 h-9 rounded-full bg-surface-subtle motion-safe:animate-pulse shrink-0" />
            </div>
          </div>
        ))}
      </>
    );
  }

  if (variant === 'kpi') {
    return (
      <>
        {items.map((_, index) => (
          <div
            key={index}
            aria-hidden="true"
            className={`h-[104px] rounded-md bg-surface border border-border-subtle p-4 flex flex-col justify-between ${className}`}
          >
            <div className="h-3.5 w-24 rounded-sm bg-surface-subtle motion-safe:animate-pulse" />
            <div className="h-7 w-32 rounded-sm bg-surface-subtle motion-safe:animate-pulse" />
          </div>
        ))}
      </>
    );
  }

  if (variant === 'chart') {
    return (
      <>
        {items.map((_, index) => (
          <div
            key={index}
            aria-hidden="true"
            className={`h-[300px] rounded-md bg-surface border border-border-subtle p-4 flex items-end gap-3 ${className}`}
          >
            <div className="flex-1 h-1/3 rounded-sm bg-surface-subtle motion-safe:animate-pulse" />
            <div className="flex-1 h-2/3 rounded-sm bg-surface-subtle motion-safe:animate-pulse" />
            <div className="flex-1 h-1/2 rounded-sm bg-surface-subtle motion-safe:animate-pulse" />
            <div className="flex-1 h-5/6 rounded-sm bg-surface-subtle motion-safe:animate-pulse" />
            <div className="flex-1 h-2/5 rounded-sm bg-surface-subtle motion-safe:animate-pulse" />
            <div className="flex-1 h-3/4 rounded-sm bg-surface-subtle motion-safe:animate-pulse" />
          </div>
        ))}
      </>
    );
  }

  if (variant === 'table-row') {
    return (
      <>
        {items.map((_, index) => (
          <div
            key={index}
            aria-hidden="true"
            className={`h-[52px] border-b border-border-subtle px-4 flex items-center gap-4 ${className}`}
          >
            <div className="h-4 w-24 rounded-sm bg-surface-subtle motion-safe:animate-pulse" />
            <div className="h-4 flex-1 rounded-sm bg-surface-subtle motion-safe:animate-pulse" />
            <div className="h-4 w-20 rounded-sm bg-surface-subtle motion-safe:animate-pulse" />
            <div className="h-6 w-20 rounded-full bg-surface-subtle motion-safe:animate-pulse" />
          </div>
        ))}
      </>
    );
  }

  return (
    <>
      {items.map((_, index) => (
        <div
          key={index}
          aria-hidden="true"
          className={`h-4 w-full rounded-sm bg-surface-subtle motion-safe:animate-pulse ${className}`}
        />
      ))}
    </>
  );
}
