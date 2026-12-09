import { useCallback, useEffect, useMemo, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { Plus, Search, X } from 'lucide-react';
import { formatIdr, type CategoryDto, type MenuResponse, type ProductDto } from '@starsglu/contracts';
import { apiFetch } from '../../shared/apiClient';
import { Button, EmptyState, ErrorBanner, Skeleton, StatusPill } from '../../shared/components';
import { CustomerShell } from '../../shared/shells';
import { useGuestCart } from './cartStore';
import { ProductDetailDrawer } from './ProductDetailDrawer';
import { StickyCartBar } from './StickyCartBar';

type SortOrder = 'recommended' | 'price_asc' | 'price_desc';
type TempTag = 'Hot' | 'Iced';

export function MenuPage() {
  // Search/filters live only in local state (never in the URL) so a refresh always resets them.
  const [searchInput, setSearchInput] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('All');
  const [inStockOnly, setInStockOnly] = useState(false);
  const [selectedTag, setSelectedTag] = useState<TempTag | null>(null);
  const [sortOrder, setSortOrder] = useState<SortOrder>('recommended');

  const [categories, setCategories] = useState<CategoryDto[]>([]);
  const [products, setProducts] = useState<ProductDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const location = useLocation();
  const [activeProduct, setActiveProduct] = useState<ProductDto | null>(null);
  const { items, itemCount, addItem, setTableCode } = useGuestCart();

  // 200ms debounced search
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(searchInput.trim());
    }, 200);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const fetchMenu = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (debouncedQuery) params.set('q', debouncedQuery);
      if (selectedCategory !== 'All') params.set('category', selectedCategory);
      if (inStockOnly) params.set('inStock', 'true');
      if (selectedTag) params.set('tag', selectedTag);
      if (sortOrder !== 'recommended') params.set('sort', sortOrder);

      const queryString = params.toString();
      const url = queryString ? `/api/v1/menu?${queryString}` : '/api/v1/menu';
      const data = await apiFetch<MenuResponse>(url);
      setCategories(data.categories);
      setProducts(data.products);
      const tableParam = new URLSearchParams(location.search).get('table')?.trim().toUpperCase();
      if (
        tableParam &&
        data.tables.some((t) => t.is_active && t.table_code === tableParam)
      ) {
        setTableCode(tableParam);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load menu items.');
    } finally {
      setLoading(false);
    }
  }, [debouncedQuery, selectedCategory, inStockOnly, selectedTag, sortOrder, location.search, setTableCode]);

  useEffect(() => {
    void fetchMenu();
  }, [fetchMenu]);

  const productQtyMap = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of items) {
      counts.set(item.productId, (counts.get(item.productId) ?? 0) + item.quantity);
    }
    return counts;
  }, [items]);

  const hasActiveFilters =
    Boolean(searchInput.trim()) ||
    selectedCategory !== 'All' ||
    inStockOnly ||
    selectedTag !== null ||
    sortOrder !== 'recommended';

  const handleResetFilters = () => {
    setSearchInput('');
    setDebouncedQuery('');
    setSelectedCategory('All');
    setInStockOnly(false);
    setSelectedTag(null);
    setSortOrder('recommended');
  };

  const handleQuickAddClick = (product: ProductDto) => {
    if (!product.is_available) return;

    const hasRequiredGroup = product.option_groups.some((group) => group.is_required);
    if (hasRequiredGroup) {
      setActiveProduct(product);
      return;
    }

    addItem({
      productId: product.id,
      productName: product.name,
      categoryName: product.category_name ?? 'Menu',
      imageUrl: product.image_url,
      basePriceIdr: product.price_idr,
      selectedOptions: [],
      quantity: 1,
      optionalRequest: null,
    });
  };

  const stickyToolbar = (
    <div
      data-testid="menu-sticky-toolbar"
      className="min-h-[var(--toolbar-customer-height)] py-2 flex flex-col justify-center gap-2"
    >
      {/* Row 1: Search + Sort */}
      <div className="flex items-center gap-2">
        <div className="relative flex-1 min-w-0">
          <Search
            className="w-4 h-4 text-text-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
            strokeWidth={1.75}
            aria-hidden="true"
          />
          <input
            type="search"
            value={searchInput}
            maxLength={64}
            onChange={(e) => setSearchInput(e.target.value.slice(0, 64))}
            placeholder="Search coffee, matcha, pastries..."
            aria-label="Search menu"
            className="w-full h-10 rounded-full bg-surface-subtle border border-border-subtle pl-9 pr-9 text-sm text-text-primary placeholder:text-text-muted focus:bg-surface focus:border-storm-green"
          />
          {searchInput ? (
            <button
              type="button"
              onClick={() => {
                setSearchInput('');
                setDebouncedQuery('');
              }}
              aria-label="Clear search"
              className="absolute right-2 top-1/2 -translate-y-1/2 w-7 h-7 rounded-full inline-flex items-center justify-center text-text-muted hover:bg-surface hover:text-text-primary cursor-pointer"
            >
              <X className="w-3.5 h-3.5" strokeWidth={2} aria-hidden="true" />
            </button>
          ) : null}
        </div>

        <select
          value={sortOrder}
          onChange={(e) => setSortOrder(e.target.value as SortOrder)}
          aria-label="Sort menu products"
          className="h-10 rounded-full bg-surface border border-border-strong px-3 text-xs sm:text-sm font-medium text-text-primary focus:border-storm-green shrink-0 cursor-pointer"
        >
          <option value="recommended">Recommended</option>
          <option value="price_asc">Price: Low to High</option>
          <option value="price_desc">Price: High to Low</option>
        </select>
      </div>

      {/* Row 2: Category Pills + Quick Filter Chips (stacked on mobile so all chips stay visible, inline on desktop) */}
      <div className="flex flex-col sm:flex-row sm:items-center gap-2">
        <div
          role="tablist"
          aria-label="Menu categories"
          className="flex items-center gap-1.5 overflow-x-auto pb-0.5 shrink-0"
        >
          {['All', ...categories.map((c) => c.name)].map((catName) => {
            const isActive = selectedCategory === catName;
            return (
              <button
                key={catName}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => setSelectedCategory(catName)}
                className={`h-8 px-3.5 rounded-full text-xs font-semibold whitespace-nowrap transition-colors duration-150 cursor-pointer border ${
                  isActive
                    ? 'bg-storm-green text-text-inverse border-storm-green'
                    : 'bg-surface text-text-secondary border-border-subtle hover:bg-surface-subtle hover:text-text-primary'
                }`}
              >
                {catName}
              </button>
            );
          })}
        </div>

        <span className="hidden sm:block h-4 w-px bg-border-strong shrink-0" aria-hidden="true" />

        <div className="flex items-center gap-1.5 flex-wrap">
          <button
            type="button"
            aria-pressed={inStockOnly}
            onClick={() => setInStockOnly((prev) => !prev)}
            className={`h-8 px-3 rounded-full text-xs font-semibold whitespace-nowrap transition-colors duration-150 cursor-pointer border ${
              inStockOnly
                ? 'bg-vivid-cyan-100 text-accent-text border-accent-text'
                : 'bg-surface text-text-secondary border-border-subtle hover:bg-surface-subtle'
            }`}
          >
            In Stock Only
          </button>

          {(['Hot', 'Iced'] as const).map((tag) => {
            const active = selectedTag === tag;
            return (
              <button
                key={tag}
                type="button"
                aria-pressed={active}
                onClick={() => setSelectedTag((prev) => (prev === tag ? null : tag))}
                className={`h-8 px-3 rounded-full text-xs font-semibold whitespace-nowrap transition-colors duration-150 cursor-pointer border ${
                  active
                    ? 'bg-vivid-cyan-100 text-accent-text border-accent-text'
                    : 'bg-surface text-text-secondary border-border-subtle hover:bg-surface-subtle'
                }`}
              >
                {tag}
              </button>
            );
          })}

          {hasActiveFilters ? (
            <button
              type="button"
              onClick={handleResetFilters}
              className="h-8 px-3 rounded-full text-xs font-semibold text-accent-text hover:bg-vivid-cyan-100 whitespace-nowrap cursor-pointer"
            >
              Reset Filters
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );

  return (
    <CustomerShell
      variant="menu"
      stickyToolbar={stickyToolbar}
      bottomBar={itemCount > 0 ? <StickyCartBar /> : undefined}
    >
      <div className="space-y-4">
        <div className="flex items-baseline justify-between gap-2">
          <h1 className="font-display text-xl sm:text-2xl font-bold text-text-primary">
            StarsGlu Cafe Menu
          </h1>
          <span className="text-xs font-medium text-text-muted tabular-nums">
            {loading ? 'Loading...' : `${products.length} items`}
          </span>
        </div>

        {error ? (
          <ErrorBanner
            title="Could not load menu"
            message={error}
            onRetry={() => void fetchMenu()}
          />
        ) : null}

        {loading ? (
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 sm:gap-5">
            <Skeleton variant="product-card" count={8} />
          </div>
        ) : !error && products.length === 0 ? (
          <EmptyState
            title="No products match your search/filters"
            description="Try adjusting your search keywords or resetting the active category and availability filters."
            actionLabel="Reset Filters"
            onAction={handleResetFilters}
          />
        ) : !error ? (
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 sm:gap-5">
            {products.map((product) => {
              const inCartCount = productQtyMap.get(product.id) ?? 0;

              return (
                <article
                  key={product.id}
                  data-testid={`product-card-${product.id}`}
                  className="rounded-[16px] bg-surface border border-border-subtle p-3 flex flex-col hover:border-storm-green-400 transition-colors duration-150"
                >
                  <button
                    type="button"
                    onClick={() => setActiveProduct(product)}
                    className="text-left group cursor-pointer focus-visible:rounded-[12px]"
                  >
                    <div className="relative aspect-square w-full rounded-[12px] bg-surface-subtle overflow-hidden">
                      <img
                        src={product.image_url ?? '/images/cappuccino-latte.svg'}
                        alt={product.name}
                        className="w-full h-full object-cover transition-transform duration-200 group-hover:scale-[1.03]"
                      />
                      {!product.is_available ? (
                        <div className="absolute top-2 left-2">
                          <StatusPill status="Sold Out" />
                        </div>
                      ) : null}
                      {inCartCount > 0 ? (
                        <span className="absolute top-2 right-2 inline-flex items-center justify-center min-w-[24px] h-6 px-2 rounded-full bg-vivid-cyan text-text-on-cyan border border-storm-green text-xs font-bold tabular-nums">
                          {inCartCount}
                        </span>
                      ) : null}
                    </div>

                    <h2 className="mt-2.5 font-display text-[15px] font-semibold leading-[1.35] text-text-primary line-clamp-2 min-h-[2.7em]">
                      {product.name}
                    </h2>
                  </button>

                  <div className="mt-auto pt-2 flex items-center justify-between gap-2">
                    <span className="font-sans text-sm font-bold text-text-primary tabular-nums">
                      {formatIdr(product.price_idr)}
                    </span>

                    <Button
                      variant="quick-add"
                      disabled={!product.is_available}
                      onClick={() => handleQuickAddClick(product)}
                      aria-label={
                        product.is_available
                          ? `Add ${product.name}`
                          : `${product.name} is sold out`
                      }
                    >
                      <Plus className="w-4 h-4" strokeWidth={2.25} aria-hidden="true" />
                    </Button>
                  </div>
                </article>
              );
            })}
          </div>
        ) : null}
      </div>

      <ProductDetailDrawer
        product={activeProduct}
        onClose={() => setActiveProduct(null)}
        onAddToCart={addItem}
      />
    </CustomerShell>
  );
}
