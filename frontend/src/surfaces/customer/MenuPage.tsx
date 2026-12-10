import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { ChevronLeft, ChevronRight, Plus, Search, ShoppingBag, X } from 'lucide-react';
import {
  formatIdr,
  type CategoryDto,
  type MenuResponse,
  type ProductDto,
  type StockValidationResponse,
  type UnavailableItem,
} from '@starsglu/contracts';
import { ApiClientError, apiFetch } from '../../shared/apiClient';
import { Button, EmptyState, ErrorBanner, Skeleton, StatusPill } from '../../shared/components';
import { CustomerShell } from '../../shared/shells';
import { useGuestCart, type AddCartItemInput, type GuestCartItem } from './cartStore';
import { CustomerCartDrawer } from './CustomerCartDrawer';
import { HeroAdCarousel } from './HeroAdCarousel';
import { OutOfStockPromptModal } from './OutOfStockPromptModal';
import { ProductDetailDrawer } from './ProductDetailDrawer';
import { StickyCartBar } from './StickyCartBar';

type SortOrder = 'recommended' | 'price_asc' | 'price_desc';
type TempTag = 'Hot' | 'Iced';

type SearchSuggestion =
  | { kind: 'category'; id: string; category: CategoryDto }
  | { kind: 'product'; id: string; product: ProductDto };

const MENU_PAGE_SIZE = 6;

export function MenuPage() {
  // Search/filters/pagination live only in local state (never in the URL) so a refresh resets them cleanly.
  const [searchInput, setSearchInput] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('All');
  const [inStockOnly, setInStockOnly] = useState(false);
  const [selectedTag, setSelectedTag] = useState<TempTag | null>(null);
  const [sortOrder, setSortOrder] = useState<SortOrder>('recommended');
  const [currentPage, setCurrentPage] = useState(1);

  const [categories, setCategories] = useState<CategoryDto[]>([]);
  const [products, setProducts] = useState<ProductDto[]>([]);
  const [allProducts, setAllProducts] = useState<ProductDto[]>([]);
  const catalogByIdRef = useRef<Map<string, ProductDto>>(new Map());
  const [autocompleteOpen, setAutocompleteOpen] = useState(false);
  const [activeSuggestionIndex, setActiveSuggestionIndex] = useState(-1);
  const searchBoxContainerRef = useRef<HTMLDivElement | null>(null);
  const autocompleteListboxId = useId();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const location = useLocation();
  const navigate = useNavigate();
  const [activeProduct, setActiveProduct] = useState<ProductDto | null>(null);
  const [editingCartItem, setEditingCartItem] = useState<GuestCartItem | null>(null);
  const [returnToCartAfterEdit, setReturnToCartAfterEdit] = useState(false);
  const [cartDrawerOpen, setCartDrawerOpen] = useState(false);

  const [validatingStock, setValidatingStock] = useState(false);
  const [stockErrorMessage, setStockErrorMessage] = useState<string | null>(null);
  const [unavailableItems, setUnavailableItems] = useState<UnavailableItem[]>([]);
  const [stockModalOpen, setStockModalOpen] = useState(false);

  const {
    items,
    itemCount,
    subtotalIdr,
    addItem,
    updateItem,
    removeUnavailableProducts,
    setTableCode,
  } = useGuestCart();

  // 200ms debounced search (resets page to 1 when query changes)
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
      for (const product of data.products) {
        catalogByIdRef.current.set(product.id, product);
      }
      if (!debouncedQuery && selectedCategory === 'All' && !inStockOnly && !selectedTag) {
        setAllProducts(data.products);
      } else {
        setAllProducts((prev) =>
          prev.length > 0 ? prev : Array.from(catalogByIdRef.current.values()),
        );
      }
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

  useEffect(() => {
    if (!autocompleteOpen) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (!searchBoxContainerRef.current?.contains(event.target as Node)) {
        setAutocompleteOpen(false);
        setActiveSuggestionIndex(-1);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    return () => document.removeEventListener('mousedown', handlePointerDown);
  }, [autocompleteOpen]);

  const suggestions = useMemo<SearchSuggestion[]>(() => {
    const q = searchInput.trim().toLowerCase();
    if (!q) return [];
    const sourceProducts = allProducts.length > 0 ? allProducts : products;
    const matchedCategories = categories
      .filter((cat) => cat.name.toLowerCase().includes(q))
      .slice(0, 3)
      .map(
        (category): SearchSuggestion => ({
          kind: 'category',
          id: `cat-${category.id}`,
          category,
        }),
      );
    const matchedProducts = sourceProducts
      .filter(
        (p) =>
          p.name.toLowerCase().includes(q) ||
          (p.category_name ?? '').toLowerCase().includes(q) ||
          p.description.toLowerCase().includes(q),
      )
      .slice(0, 6)
      .map(
        (product): SearchSuggestion => ({
          kind: 'product',
          id: `prod-${product.id}`,
          product,
        }),
      );
    return [...matchedCategories, ...matchedProducts];
  }, [searchInput, categories, allProducts, products]);

  const isAutocompleteVisible =
    autocompleteOpen && searchInput.trim().length > 0 && suggestions.length > 0;
  const activeSuggestionId =
    isAutocompleteVisible && activeSuggestionIndex >= 0 && activeSuggestionIndex < suggestions.length
      ? `${autocompleteListboxId}-${activeSuggestionIndex}`
      : undefined;

  const handleSelectSuggestion = (suggestion: SearchSuggestion) => {
    setAutocompleteOpen(false);
    setActiveSuggestionIndex(-1);
    if (suggestion.kind === 'category') {
      setSelectedCategory(suggestion.category.name);
      setSearchInput('');
      setDebouncedQuery('');
      setCurrentPage(1);
      return;
    }
    const product = suggestion.product;
    setSearchInput(product.name);
    setDebouncedQuery(product.name);
    setSelectedCategory('All');
    setCurrentPage(1);
    setEditingCartItem(null);
    setReturnToCartAfterEdit(false);
    setActiveProduct(product);
  };

  const productQtyMap = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of items) {
      counts.set(item.productId, (counts.get(item.productId) ?? 0) + item.quantity);
    }
    return counts;
  }, [items]);

  const totalPages = Math.max(1, Math.ceil(products.length / MENU_PAGE_SIZE));
  const safePage = Math.min(currentPage, totalPages);
  const startIndex = (safePage - 1) * MENU_PAGE_SIZE;
  const paginatedProducts = products.slice(startIndex, startIndex + MENU_PAGE_SIZE);
  const rangeStart = products.length === 0 ? 0 : startIndex + 1;
  const rangeEnd = Math.min(startIndex + MENU_PAGE_SIZE, products.length);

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
    setCurrentPage(1);
  };

  const handleQuickAddClick = (product: ProductDto) => {
    if (!product.is_available) return;

    const hasRequiredGroup = product.option_groups.some((group) => group.is_required);
    if (hasRequiredGroup) {
      setEditingCartItem(null);
      setReturnToCartAfterEdit(false);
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

  const handleOpenEditFromCart = async (cartItem: GuestCartItem) => {
    let targetProduct =
      products.find((p) => p.id === cartItem.productId) ??
      catalogByIdRef.current.get(cartItem.productId) ??
      null;

    if (!targetProduct) {
      try {
        const fullMenu = await apiFetch<MenuResponse>('/api/v1/menu');
        for (const prod of fullMenu.products) {
          catalogByIdRef.current.set(prod.id, prod);
        }
        targetProduct = catalogByIdRef.current.get(cartItem.productId) ?? null;
      } catch {
        // Fallback minimal DTO if offline
      }
    }

    if (!targetProduct) {
      targetProduct = {
        id: cartItem.productId,
        category_id: cartItem.productId,
        category_name: cartItem.categoryName,
        name: cartItem.productName,
        description: '',
        price_idr: cartItem.basePriceIdr,
        image_key: null,
        image_url: cartItem.imageUrl,
        is_available: true,
        archived_at: null,
        option_groups: [],
      };
    }

    setCartDrawerOpen(false);
    setReturnToCartAfterEdit(true);
    setEditingCartItem(cartItem);
    setActiveProduct(targetProduct);
  };

  const handleCloseProductDrawer = () => {
    setActiveProduct(null);
    setEditingCartItem(null);
    if (returnToCartAfterEdit) {
      setReturnToCartAfterEdit(false);
      setCartDrawerOpen(true);
    }
  };

  const handleSaveEditedCartItem = (targetCartItemId: string, updatedInput: AddCartItemInput) => {
    updateItem(targetCartItemId, updatedInput);
  };

  const handleProceedToPayment = async () => {
    if (items.length === 0) return;
    setValidatingStock(true);
    setStockErrorMessage(null);

    try {
      await apiFetch<StockValidationResponse>('/api/v1/cart/validate-stock', {
        method: 'POST',
        body: JSON.stringify({
          items: items.map((item) => ({
            product_id: item.productId,
            option_ids: item.selectedOptions.map((o) => o.optionId),
          })),
        }),
      });
      setCartDrawerOpen(false);
      navigate('/checkout');
    } catch (err) {
      if (err instanceof ApiClientError && err.code === 'ITEM_SOLD_OUT') {
        const rawUnavailable = err.details?.unavailable_items;
        setUnavailableItems(
          Array.isArray(rawUnavailable) ? (rawUnavailable as UnavailableItem[]) : [],
        );
        setCartDrawerOpen(false);
        setStockModalOpen(true);
      } else {
        setStockErrorMessage(
          err instanceof Error ? err.message : 'Could not verify stock. Please try again.',
        );
      }
    } finally {
      setValidatingStock(false);
    }
  };

  const handleRemoveSoldOutAndContinue = () => {
    const blockedIds = unavailableItems.map((u) => u.product_id);
    const remainingCount = items.filter((item) => !blockedIds.includes(item.productId)).length;
    removeUnavailableProducts(blockedIds);
    setStockModalOpen(false);
    setUnavailableItems([]);

    if (remainingCount > 0) {
      navigate('/checkout');
    }
  };

  const stickyToolbar = (
    <div
      data-testid="menu-sticky-toolbar"
      className="min-h-[var(--toolbar-customer-height)] py-2 flex flex-col justify-center gap-2"
    >
      {/* Row 1: Search + Sort */}
      <div className="flex items-center gap-2">
        <div ref={searchBoxContainerRef} className="relative flex-1 min-w-0">
          <Search
            className="w-4 h-4 text-text-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
            strokeWidth={1.75}
            aria-hidden="true"
          />
          <input
            type="search"
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={isAutocompleteVisible}
            aria-controls={isAutocompleteVisible ? autocompleteListboxId : undefined}
            aria-activedescendant={activeSuggestionId}
            value={searchInput}
            maxLength={64}
            onBlur={(e) => {
              if (!searchBoxContainerRef.current?.contains(e.relatedTarget as Node | null)) {
                setAutocompleteOpen(false);
                setActiveSuggestionIndex(-1);
              }
            }}
            onChange={(e) => {
              const next = e.target.value.slice(0, 64);
              setSearchInput(next);
              setCurrentPage(1);
              setActiveSuggestionIndex(-1);
              setAutocompleteOpen(next.trim().length > 0);
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                if (suggestions.length === 0) return;
                e.preventDefault();
                if (!isAutocompleteVisible) {
                  setAutocompleteOpen(true);
                  setActiveSuggestionIndex(0);
                } else {
                  setActiveSuggestionIndex((prev) => (prev + 1) % suggestions.length);
                }
              } else if (e.key === 'ArrowUp') {
                if (!isAutocompleteVisible || suggestions.length === 0) return;
                e.preventDefault();
                setActiveSuggestionIndex((prev) =>
                  prev <= 0 ? suggestions.length - 1 : prev - 1,
                );
              } else if (e.key === 'Enter') {
                if (
                  isAutocompleteVisible &&
                  activeSuggestionIndex >= 0 &&
                  activeSuggestionIndex < suggestions.length
                ) {
                  e.preventDefault();
                  const chosen = suggestions[activeSuggestionIndex];
                  if (chosen) handleSelectSuggestion(chosen);
                } else if (isAutocompleteVisible) {
                  setAutocompleteOpen(false);
                  setActiveSuggestionIndex(-1);
                }
              } else if (e.key === 'Escape') {
                if (isAutocompleteVisible) {
                  e.preventDefault();
                  setAutocompleteOpen(false);
                  setActiveSuggestionIndex(-1);
                }
              }
            }}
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
                setCurrentPage(1);
                setAutocompleteOpen(false);
                setActiveSuggestionIndex(-1);
              }}
              aria-label="Clear search"
              className="absolute right-2 top-1/2 -translate-y-1/2 w-7 h-7 rounded-full inline-flex items-center justify-center text-text-muted hover:bg-surface hover:text-text-primary cursor-pointer"
            >
              <X className="w-3.5 h-3.5" strokeWidth={2} aria-hidden="true" />
            </button>
          ) : null}

          {isAutocompleteVisible ? (
            <ul
              id={autocompleteListboxId}
              role="listbox"
              aria-label="Menu search suggestions"
              data-testid="menu-search-autocomplete"
              className="absolute left-0 right-0 mt-1.5 z-40 rounded-lg bg-elevated border border-border-subtle shadow-[var(--shadow-modal)] max-h-72 overflow-y-auto divide-y divide-border-subtle py-1"
            >
              {suggestions.map((suggestion, idx) => {
                const isActive = idx === activeSuggestionIndex;
                const optionId = `${autocompleteListboxId}-${idx}`;
                if (suggestion.kind === 'category') {
                  return (
                    <li
                      key={suggestion.id}
                      id={optionId}
                      role="option"
                      aria-selected={isActive}
                      data-testid={`menu-autocomplete-category-${suggestion.category.name}`}
                      onMouseDown={(e) => e.preventDefault()}
                      onMouseMove={() => {
                        if (activeSuggestionIndex !== idx) setActiveSuggestionIndex(idx);
                      }}
                      onClick={() => handleSelectSuggestion(suggestion)}
                      className={`px-3.5 py-2.5 flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                        isActive ? 'bg-vivid-cyan-100/70' : 'hover:bg-surface-subtle'
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="rounded-full bg-storm-green px-2 py-0.5 text-[11px] font-semibold text-white shrink-0">
                          Category
                        </span>
                        <span className="text-sm font-semibold text-text-primary truncate">
                          {suggestion.category.name}
                        </span>
                      </div>
                      <span className="text-xs font-medium text-accent-text shrink-0">
                        Filter category
                      </span>
                    </li>
                  );
                }
                const { product } = suggestion;
                return (
                  <li
                    key={suggestion.id}
                    id={optionId}
                    role="option"
                    aria-selected={isActive}
                    data-testid={`menu-autocomplete-product-${product.id}`}
                    onMouseDown={(e) => e.preventDefault()}
                    onMouseMove={() => {
                      if (activeSuggestionIndex !== idx) setActiveSuggestionIndex(idx);
                    }}
                    onClick={() => handleSelectSuggestion(suggestion)}
                    className={`px-3.5 py-2.5 flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                      isActive ? 'bg-vivid-cyan-100/70' : 'hover:bg-surface-subtle'
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="text-sm font-semibold text-text-primary truncate">
                        {product.name}
                      </span>
                      <span className="rounded-full bg-surface-subtle border border-border-subtle px-2 py-0.5 text-[11px] font-medium text-text-secondary shrink-0">
                        {product.category_name ?? 'Menu'}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <StatusPill status={product.is_available ? 'In Stock' : 'Sold Out'} />
                      <span className="text-xs font-bold text-text-primary tabular-nums">
                        {formatIdr(product.price_idr)}
                      </span>
                    </div>
                  </li>
                );
              })}
            </ul>
          ) : null}
        </div>

        <select
          value={sortOrder}
          onChange={(e) => {
            setSortOrder(e.target.value as SortOrder);
            setCurrentPage(1);
          }}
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
                onClick={() => {
                  setSelectedCategory(catName);
                  setCurrentPage(1);
                }}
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
            onClick={() => {
              setInStockOnly((prev) => !prev);
              setCurrentPage(1);
            }}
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
                onClick={() => {
                  setSelectedTag((prev) => (prev === tag ? null : tag));
                  setCurrentPage(1);
                }}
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

  const headerCartTrigger = (
    <button
      type="button"
      data-testid="header-cart-button"
      onClick={() => setCartDrawerOpen(true)}
      aria-label={
        itemCount > 0
          ? `Open cart with ${itemCount} items totaling ${formatIdr(subtotalIdr)}`
          : 'Open cart (empty)'
      }
      className="inline-flex items-center gap-1.5 min-h-[44px] sm:min-h-[38px] px-3 rounded-md border border-border-strong bg-surface hover:bg-surface-subtle text-xs sm:text-sm font-semibold text-text-primary transition-colors duration-150 cursor-pointer shrink-0 tabular-nums"
    >
      <ShoppingBag className="w-4 h-4 text-accent-text shrink-0" strokeWidth={1.75} aria-hidden="true" />
      <span>Cart</span>
      <span
        data-testid="header-cart-count"
        className={`inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-full text-[11px] font-bold ${
          itemCount > 0
            ? 'bg-vivid-cyan text-text-on-cyan border border-storm-green'
            : 'bg-surface-subtle text-text-secondary'
        }`}
      >
        {itemCount}
      </span>
      {itemCount > 0 ? (
        <span data-testid="header-cart-subtotal" className="hidden sm:inline text-xs font-bold text-accent-text">
          · {formatIdr(subtotalIdr)}
        </span>
      ) : null}
    </button>
  );

  return (
    <CustomerShell
      variant="menu"
      headerActions={headerCartTrigger}
      stickyToolbar={stickyToolbar}
      bottomBar={
        itemCount > 0 ? (
          <StickyCartBar
            onOpenCart={() => setCartDrawerOpen(true)}
            onProceedToPayment={() => void handleProceedToPayment()}
            validating={validatingStock}
          />
        ) : undefined
      }
    >
      <div className="space-y-4">
        <HeroAdCarousel
          availableCategories={categories.map((c) => c.name)}
          onSelectCategory={(cat) => {
            setSelectedCategory(cat);
            setCurrentPage(1);
          }}
        />

        <div className="flex items-baseline justify-between gap-2">
          <h1 className="font-display text-xl sm:text-2xl font-bold text-text-primary">
            StarsGlu Cafe Menu
          </h1>
          <span data-testid="menu-item-summary" className="text-xs font-medium text-text-muted tabular-nums">
            {loading
              ? 'Loading...'
              : products.length === 0
                ? '0 items'
                : `Showing ${rangeStart}–${rangeEnd} of ${products.length} items`}
          </span>
        </div>

        {error ? (
          <ErrorBanner
            title="Could not load menu"
            message={error}
            onRetry={() => void fetchMenu()}
          />
        ) : null}

        {stockErrorMessage ? (
          <ErrorBanner
            message={stockErrorMessage}
            onRetry={() => void handleProceedToPayment()}
            onDismiss={() => setStockErrorMessage(null)}
          />
        ) : null}

        {loading ? (
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 sm:gap-5">
            <Skeleton variant="product-card" count={6} />
          </div>
        ) : !error && products.length === 0 ? (
          <EmptyState
            title="No products match your search/filters"
            description="Try adjusting your search keywords or resetting the active category and availability filters."
            actionLabel="Reset Filters"
            onAction={handleResetFilters}
          />
        ) : !error ? (
          <>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 sm:gap-5">
              {paginatedProducts.map((product) => {
                const inCartCount = productQtyMap.get(product.id) ?? 0;

                return (
                  <article
                    key={product.id}
                    data-testid={`product-card-${product.id}`}
                    className="rounded-[16px] bg-surface border border-border-subtle p-3 flex flex-col hover:border-storm-green-400 transition-colors duration-150"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setEditingCartItem(null);
                        setReturnToCartAfterEdit(false);
                        setActiveProduct(product);
                      }}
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

            {totalPages > 1 ? (
              <nav
                aria-label="Menu pagination"
                data-testid="menu-pagination"
                className="pt-2 flex flex-wrap items-center justify-between gap-3 border-t border-border-subtle"
              >
                <span className="text-xs font-medium text-text-secondary tabular-nums">
                  Showing {rangeStart}–{rangeEnd} of {products.length} items · Page {safePage} of{' '}
                  {totalPages}
                </span>

                <div className="inline-flex items-center gap-1.5">
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={safePage <= 1}
                    leftIcon={<ChevronLeft className="w-3.5 h-3.5" aria-hidden="true" />}
                    onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                  >
                    Previous
                  </Button>

                  <div className="inline-flex items-center gap-1">
                    {Array.from({ length: totalPages }, (_, idx) => idx + 1).map((pageNum) => {
                      const isCurrent = pageNum === safePage;
                      return (
                        <button
                          key={pageNum}
                          type="button"
                          aria-label={`Page ${pageNum}`}
                          aria-current={isCurrent ? 'page' : undefined}
                          onClick={() => setCurrentPage(pageNum)}
                          className={`min-w-[36px] h-9 px-2.5 rounded-md text-xs font-semibold tabular-nums border transition-colors cursor-pointer ${
                            isCurrent
                              ? 'bg-storm-green text-text-inverse border-storm-green'
                              : 'bg-surface text-text-secondary border-border-strong hover:bg-surface-subtle hover:text-text-primary'
                          }`}
                        >
                          {pageNum}
                        </button>
                      );
                    })}
                  </div>

                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={safePage >= totalPages}
                    rightIcon={<ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />}
                    onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                  >
                    Next
                  </Button>
                </div>
              </nav>
            ) : null}
          </>
        ) : null}
      </div>

      <CustomerCartDrawer
        open={cartDrawerOpen}
        onClose={() => setCartDrawerOpen(false)}
        onEditItem={(item) => void handleOpenEditFromCart(item)}
        onProceedToPayment={() => void handleProceedToPayment()}
        validatingStock={validatingStock}
      />

      <ProductDetailDrawer
        product={activeProduct}
        editingItem={editingCartItem}
        onClose={handleCloseProductDrawer}
        onAddToCart={addItem}
        onSaveEditedItem={handleSaveEditedCartItem}
      />

      <OutOfStockPromptModal
        open={stockModalOpen}
        unavailableItems={unavailableItems}
        onRemoveAndContinue={handleRemoveSoldOutAndContinue}
        onReturnToMenu={() => setStockModalOpen(false)}
      />
    </CustomerShell>
  );
}
