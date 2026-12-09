export interface PageSlice<T> {
  items: T[];
  page: number;
  totalPages: number;
  total: number;
  /** 1-based inclusive range shown on this page; both `0` when empty. */
  from: number;
  to: number;
}

/** Client-side pagination that clamps `page` into the valid range. */
export function paginate<T>(all: T[], page: number, pageSize: number): PageSlice<T> {
  const size = Math.max(1, pageSize);
  const total = all.length;
  const totalPages = Math.max(1, Math.ceil(total / size));
  const safePage = Math.min(Math.max(1, page), totalPages);
  const start = (safePage - 1) * size;
  const items = all.slice(start, start + size);
  return {
    items,
    page: safePage,
    totalPages,
    total,
    from: total === 0 ? 0 : start + 1,
    to: total === 0 ? 0 : start + items.length,
  };
}
