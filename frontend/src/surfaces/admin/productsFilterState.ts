export type ProductStockFilter = 'ALL' | 'IN_STOCK' | 'SOLD_OUT';

export interface ProductsFilterState {
  categoryId: string;
  stock: ProductStockFilter;
}

export function createDefaultProductsFilter(): ProductsFilterState {
  return { categoryId: 'ALL', stock: 'ALL' };
}

/** Counts non-default facets shown on the unified Products Filter button badge. */
export function countActiveProductsFilters(filter: ProductsFilterState): number {
  return (filter.categoryId !== 'ALL' ? 1 : 0) + (filter.stock !== 'ALL' ? 1 : 0);
}
