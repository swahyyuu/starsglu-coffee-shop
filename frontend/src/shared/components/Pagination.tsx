import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Button } from './Button';

export interface PaginationProps {
  page: number;
  totalPages: number;
  total: number;
  from: number;
  to: number;
  onPageChange: (page: number) => void;
  /** Used for the nav landmark label and `data-testid`, e.g. `orders` -> `orders-pagination`. */
  name: string;
}

/** Accessible `Showing X–Y of Z` / `Page P of T` bar with Previous and Next controls. */
export function Pagination({ page, totalPages, total, from, to, onPageChange, name }: PaginationProps) {
  return (
    <nav
      aria-label={`${name} pagination`}
      data-testid={`${name}-pagination`}
      className="px-5 py-3 border-t border-border-subtle bg-surface-subtle/40 flex flex-wrap items-center justify-between gap-2 text-xs text-text-secondary tabular-nums"
    >
      <span data-testid={`${name}-pagination-range`}>
        Showing {from}–{to} of {total}
      </span>
      <div className="flex items-center gap-2">
        <Button
          variant="secondary"
          size="sm"
          disabled={page <= 1}
          leftIcon={<ChevronLeft className="w-3.5 h-3.5" aria-hidden="true" />}
          onClick={() => onPageChange(page - 1)}
        >
          Previous
        </Button>
        <span aria-live="polite" data-testid={`${name}-pagination-page`} className="px-1 font-medium">
          Page {page} of {totalPages}
        </span>
        <Button
          variant="secondary"
          size="sm"
          disabled={page >= totalPages}
          rightIcon={<ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />}
          onClick={() => onPageChange(page + 1)}
        >
          Next
        </Button>
      </div>
    </nav>
  );
}
