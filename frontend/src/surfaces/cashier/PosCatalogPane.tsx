import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Minus, Plus, Search, SlidersHorizontal, X } from 'lucide-react';
import {
  formatIdr,
  type CategoryDto,
  type OptionGroupDto,
  type OrderDto,
  type ProductDto,
} from '@starsglu/contracts';
import { Button, EmptyState, Modal, Skeleton } from '../../shared/components';
import { formatDestination } from '../../shared/destination';

export interface PosCatalogSelectedOption {
  group_name: string;
  option_id: string;
  option_name: string;
  price_delta_idr: number;
}

export interface PosCatalogAddItemPayload {
  product: ProductDto;
  selectedOptions: PosCatalogSelectedOption[];
  quantity: number;
  optionalRequest: string | null;
}

export interface PosCatalogPaneProps {
  categories: CategoryDto[];
  products: ProductDto[];
  loading: boolean;
  editingOrder: OrderDto | null;
  isWalkInDraft: boolean;
  productQtyMap: Map<string, number>;
  busyProductId: string | null;
  onAddProductToActiveOrder: (payload: PosCatalogAddItemPayload) => void | Promise<void>;
  onToggleAvailability: (product: ProductDto) => void | Promise<void>;
  onBackToQueue: () => void;
  onDiscardWalkIn?: () => void;
}

function CategoryLineArt({ slug }: { slug: string }) {
  const normalized = slug.toLowerCase();
  if (normalized === 'all') {
    return (
      <svg
        width="52"
        height="52"
        viewBox="0 0 52 52"
        fill="none"
        aria-hidden="true"
        className="pointer-events-none select-none"
      >
        <rect x="10" y="10" width="14" height="14" rx="3" stroke="currentColor" strokeWidth="2" />
        <rect x="28" y="10" width="14" height="14" rx="3" stroke="currentColor" strokeWidth="2" />
        <rect x="10" y="28" width="14" height="14" rx="3" stroke="currentColor" strokeWidth="2" />
        <rect x="28" y="28" width="14" height="14" rx="3" stroke="currentColor" strokeWidth="2" />
      </svg>
    );
  }
  if (normalized.includes('non-coffee') || normalized.includes('tea')) {
    return (
      <svg
        width="54"
        height="54"
        viewBox="0 0 54 54"
        fill="none"
        aria-hidden="true"
        className="pointer-events-none select-none"
      >
        <path
          d="M15 16H39L36 42C35.8 43.7 34.4 45 32.7 45H21.3C19.6 45 18.2 43.7 18 42L15 16Z"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinejoin="round"
        />
        <path d="M27 8V16" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
        <path d="M18 24H36" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
      </svg>
    );
  }
  if (normalized.includes('pastr') || normalized.includes('snack') || normalized.includes('food')) {
    return (
      <svg
        width="54"
        height="54"
        viewBox="0 0 54 54"
        fill="none"
        aria-hidden="true"
        className="pointer-events-none select-none"
      >
        <path
          d="M11 33C11 23 18 17 27 17C36 17 43 23 43 33C43 36.5 40 39 36.5 39H17.5C14 39 11 36.5 11 33Z"
          stroke="currentColor"
          strokeWidth="2"
        />
        <path d="M20 19L23 38" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
        <path d="M34 19L31 38" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
      </svg>
    );
  }
  return (
    <svg
      width="56"
      height="56"
      viewBox="0 0 56 56"
      fill="none"
      aria-hidden="true"
      className="pointer-events-none select-none"
    >
      <circle cx="28" cy="28" r="18" stroke="currentColor" strokeWidth="2" />
      <circle cx="28" cy="28" r="13" stroke="currentColor" strokeWidth="1.5" />
      <path
        d="M28 19C25 22 25 26 28 29C31 26 31 22 28 19Z"
        stroke="currentColor"
        strokeWidth="1.75"
      />
      <path d="M22 30C25 32.5 31 32.5 34 30" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" />
    </svg>
  );
}

export function PosCatalogPane({
  categories,
  products,
  loading,
  editingOrder,
  isWalkInDraft,
  productQtyMap,
  busyProductId,
  onAddProductToActiveOrder,
  onToggleAvailability,
  onBackToQueue,
  onDiscardWalkIn,
}: PosCatalogPaneProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategoryId, setSelectedCategoryId] = useState<string>('ALL');
  const [customizingProduct, setCustomizingProduct] = useState<ProductDto | null>(null);
  const [singleSelections, setSingleSelections] = useState<Record<string, string>>({});
  const [multiSelections, setMultiSelections] = useState<Record<string, string[]>>({});
  const [optionalRequest, setOptionalRequest] = useState('');
  const [qty, setQty] = useState(1);
  const [missingGroupIds, setMissingGroupIds] = useState<string[]>([]);

  const searchInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        searchInputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const openOptionModal = (product: ProductDto) => {
    const defaults: Record<string, string> = {};
    for (const group of product.option_groups) {
      if (group.selection_type === 'SINGLE' && group.is_required) {
        const firstAvailable = group.options.find((opt) => opt.is_available);
        if (firstAvailable) {
          defaults[group.id] = firstAvailable.id;
        }
      }
    }
    setSingleSelections(defaults);
    setMultiSelections({});
    setOptionalRequest('');
    setQty(1);
    setMissingGroupIds([]);
    setCustomizingProduct(product);
  };

  const handleQuickAdd = (product: ProductDto) => {
    if (!product.is_available) return;
    const hasRequired = product.option_groups.some((group) => group.is_required);
    if (hasRequired) {
      openOptionModal(product);
      return;
    }
    void onAddProductToActiveOrder({
      product,
      selectedOptions: [],
      quantity: 1,
      optionalRequest: null,
    });
  };

  const categoryCards = useMemo(() => {
    const activeProducts = products.filter((p) => p.archived_at === null);
    const allOutOfStock = activeProducts.filter((p) => !p.is_available).length;

    const cards = [
      {
        id: 'ALL',
        name: 'All Menu',
        slug: 'all',
        itemCount: activeProducts.length,
        needsRestock: allOutOfStock > 0,
      },
      ...categories
        .filter((cat) => cat.is_active)
        .map((cat) => {
          const catProducts = activeProducts.filter((p) => p.category_id === cat.id);
          const needsRestock = catProducts.some((p) => !p.is_available);
          return {
            id: cat.id,
            name: cat.name,
            slug: cat.slug,
            itemCount: catProducts.length,
            needsRestock,
          };
        }),
    ];
    return cards;
  }, [categories, products]);

  const filteredProducts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return products.filter((product) => {
      if (product.archived_at !== null) return false;
      if (selectedCategoryId !== 'ALL' && product.category_id !== selectedCategoryId) {
        return false;
      }
      if (!q) return true;
      return (
        product.name.toLowerCase().includes(q) ||
        product.description.toLowerCase().includes(q) ||
        (product.category_name ?? '').toLowerCase().includes(q)
      );
    });
  }, [products, selectedCategoryId, searchQuery]);

  const sortedOptionGroups: OptionGroupDto[] = customizingProduct
    ? [...customizingProduct.option_groups].sort((a, b) => a.display_order - b.display_order)
    : [];

  const selectedModalOptions: PosCatalogSelectedOption[] = [];
  for (const group of sortedOptionGroups) {
    if (group.selection_type === 'SINGLE') {
      const chosenId = singleSelections[group.id];
      const opt = group.options.find((o) => o.id === chosenId);
      if (opt) {
        selectedModalOptions.push({
          group_name: group.name,
          option_id: opt.id,
          option_name: opt.name,
          price_delta_idr: opt.price_delta_idr,
        });
      }
    } else {
      const chosenIds = multiSelections[group.id] ?? [];
      for (const opt of group.options) {
        if (chosenIds.includes(opt.id)) {
          selectedModalOptions.push({
            group_name: group.name,
            option_id: opt.id,
            option_name: opt.name,
            price_delta_idr: opt.price_delta_idr,
          });
        }
      }
    }
  }

  const modalUnitPrice =
    (customizingProduct?.price_idr ?? 0) +
    selectedModalOptions.reduce((sum, opt) => sum + opt.price_delta_idr, 0);

  const handleConfirmModalAdd = async () => {
    if (!customizingProduct) return;
    const missing = sortedOptionGroups
      .filter((g) => g.is_required && g.selection_type === 'SINGLE')
      .filter((g) => !singleSelections[g.id])
      .map((g) => g.id);

    if (missing.length > 0) {
      setMissingGroupIds(missing);
      return;
    }

    await onAddProductToActiveOrder({
      product: customizingProduct,
      selectedOptions: selectedModalOptions,
      quantity: qty,
      optionalRequest: optionalRequest.trim() || null,
    });
    setCustomizingProduct(null);
  };

  return (
    <div className="space-y-4">
      <h2 className="sr-only">POS Product Catalog</h2>
      {/* Mode Context Strip */}
      <div className="rounded-lg bg-surface border border-border-subtle px-4 py-3 flex flex-wrap items-center justify-between gap-2">
        {isWalkInDraft ? (
          <>
            <div className="text-xs sm:text-sm">
              <span className="font-semibold text-text-primary">Walk-In Order Mode</span>
              <span className="text-text-secondary">
                {' '}
                — Tap <strong className="font-semibold">+</strong> on menu items to build a counter or table order.
              </span>
            </div>
            {onDiscardWalkIn ? (
              <Button variant="ghost" size="sm" onClick={onDiscardWalkIn}>
                Discard Draft
              </Button>
            ) : null}
          </>
        ) : editingOrder ? (
          <>
            <div className="text-xs sm:text-sm">
              <span className="font-semibold text-text-primary">
                Editing <span className="font-mono">{editingOrder.slip_code}</span>
              </span>
              <span className="text-text-secondary">
                {' '}
                ({editingOrder.customer_name} · {formatDestination(editingOrder.table_code)}) — Tap{' '}
                <strong className="font-semibold">+</strong> to add items directly.
              </span>
            </div>
            <Button variant="secondary" size="sm" onClick={onBackToQueue}>
              Back to Queue
            </Button>
          </>
        ) : (
          <>
            <div className="text-xs sm:text-sm text-text-secondary">
              Select an unpaid order from the queue or tap{' '}
              <strong className="font-semibold text-text-primary">+</strong> to start a new Walk-In order.
            </div>
            <Button variant="secondary" size="sm" onClick={onBackToQueue}>
              View Live Queue
            </Button>
          </>
        )}
      </div>

      {/* Top Search Bar with Keyboard Shortcut Hint (Matching Cashier Reference) */}
      <div className="relative">
        <Search
          className="w-4 h-4 text-text-muted absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none"
          strokeWidth={1.75}
          aria-hidden="true"
        />
        <input
          ref={searchInputRef}
          type="search"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder="Search menu items, categories, or flavor notes..."
          aria-label="Search POS catalog"
          className="w-full h-12 rounded-full bg-surface border border-border-strong pl-11 pr-24 text-sm text-text-primary placeholder:text-text-muted focus:border-storm-green"
        />
        {searchQuery ? (
          <button
            type="button"
            onClick={() => setSearchQuery('')}
            aria-label="Clear catalog search"
            className="absolute right-14 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full inline-flex items-center justify-center text-text-muted hover:bg-surface-subtle hover:text-text-primary cursor-pointer"
          >
            <X className="w-4 h-4" strokeWidth={2} aria-hidden="true" />
          </button>
        ) : null}
        <kbd
          aria-hidden="true"
          className="hidden sm:inline-flex items-center rounded-sm border border-border-subtle bg-surface-subtle px-2 py-0.5 font-mono text-[11px] font-semibold text-text-muted absolute right-4 top-1/2 -translate-y-1/2"
        >
          ⌘K
        </kbd>
      </div>

      {/* Horizontal Category Summary Cards */}
      <div
        role="tablist"
        aria-label="POS product categories"
        className="grid grid-cols-2 sm:grid-cols-4 gap-3"
      >
        {categoryCards.map((cat) => {
          const isActive = selectedCategoryId === cat.id;
          return (
            <button
              key={cat.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              onClick={() => setSelectedCategoryId(cat.id)}
              className={[
                'relative overflow-hidden rounded-lg border p-3.5 text-left transition-colors duration-150 cursor-pointer min-h-[104px] flex flex-col justify-between',
                isActive
                  ? 'bg-storm-green text-text-inverse border-storm-green'
                  : 'bg-surface text-text-primary border-border-subtle hover:border-border-strong',
              ].join(' ')}
            >
              <div className="relative z-10 flex items-center justify-between gap-2">
                <span
                  className={[
                    'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold',
                    cat.needsRestock
                      ? 'bg-status-danger-bg text-status-danger-text border-status-danger-border'
                      : 'bg-status-success-bg text-status-success-text border-status-success-border',
                  ].join(' ')}
                >
                  {cat.needsRestock ? 'Need to re-stock' : 'Available'}
                </span>
              </div>

              <div className="relative z-10 mt-3">
                <p
                  className={[
                    'font-display text-base font-bold leading-tight',
                    isActive ? 'text-text-inverse' : 'text-text-primary',
                  ].join(' ')}
                >
                  {cat.name}
                </p>
                <p
                  className={[
                    'mt-0.5 text-xs font-medium tabular-nums',
                    isActive ? 'text-storm-green-200' : 'text-text-secondary',
                  ].join(' ')}
                >
                  {cat.itemCount} {cat.itemCount === 1 ? 'item' : 'items'}
                </p>
              </div>

              <div
                className={[
                  'absolute -right-1 -bottom-1',
                  isActive ? 'text-white/15' : 'text-storm-green/10',
                ].join(' ')}
              >
                <CategoryLineArt slug={cat.slug} />
              </div>
            </button>
          );
        })}
      </div>

      {/* 4-Column Product Grid */}
      {loading ? (
        <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-3.5" aria-busy="true">
          <Skeleton variant="product-card" count={8} />
        </div>
      ) : filteredProducts.length === 0 ? (
        <EmptyState
          title="No catalog items match your search"
          description="Try clearing your search or selecting All Menu."
          actionLabel="Show All Menu"
          onAction={() => {
            setSearchQuery('');
            setSelectedCategoryId('ALL');
          }}
        />
      ) : (
        <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-3.5">
          {filteredProducts.map((product) => {
            const activeQty = productQtyMap.get(product.id) ?? 0;
            const isTogglingStock = busyProductId === product.id;

            return (
              <article
                key={product.id}
                data-testid={`pos-product-card-${product.id}`}
                className="rounded-md bg-surface border border-border-subtle p-3 flex flex-col justify-between gap-2.5"
              >
                <div className="flex items-center justify-between gap-1.5">
                  <button
                    type="button"
                    disabled={isTogglingStock}
                    onClick={() => void onToggleAvailability(product)}
                    aria-label={`Mark ${product.name} as ${product.is_available ? 'Sold Out' : 'In Stock'}`}
                    className={[
                      'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold transition-colors duration-150 cursor-pointer disabled:opacity-60',
                      product.is_available
                        ? 'bg-status-success-bg text-status-success-text border-status-success-border hover:bg-status-success-border/40'
                        : 'bg-status-danger-bg text-status-danger-text border-status-danger-border hover:bg-status-danger-border/40',
                    ].join(' ')}
                  >
                    <span
                      className={[
                        'w-1.5 h-1.5 rounded-full',
                        product.is_available ? 'bg-status-success-text' : 'bg-status-danger-text',
                      ].join(' ')}
                      aria-hidden="true"
                    />
                    <span>{product.is_available ? 'In Stock' : 'Sold Out'}</span>
                  </button>

                  {activeQty > 0 ? (
                    <span
                      data-testid={`pos-qty-badge-${product.id}`}
                      className="inline-flex items-center justify-center min-w-[24px] h-6 px-1.5 rounded-full bg-vivid-cyan text-text-on-cyan border border-storm-green text-xs font-bold tabular-nums"
                    >
                      {activeQty}
                    </span>
                  ) : null}
                </div>

                <div className="aspect-square w-full rounded-sm bg-surface-subtle overflow-hidden flex items-center justify-center p-2">
                  {product.image_url ? (
                    <img
                      src={product.image_url}
                      alt={product.name}
                      className={[
                        'w-full h-full object-contain',
                        !product.is_available ? 'opacity-50 grayscale' : '',
                      ].join(' ')}
                    />
                  ) : (
                    <span className="text-xs font-semibold text-text-muted">{product.name}</span>
                  )}
                </div>

                <div className="flex items-end justify-between gap-2 pt-0.5">
                  <div className="min-w-0">
                    <h3 className="font-display text-sm font-semibold text-text-primary leading-snug line-clamp-2">
                      {product.name}
                    </h3>
                    <p className="mt-0.5 font-mono text-sm font-bold text-text-primary tabular-nums">
                      {formatIdr(product.price_idr)}
                    </p>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    {product.option_groups.length > 0 && product.is_available ? (
                      <button
                        type="button"
                        onClick={() => openOptionModal(product)}
                        aria-label={`Customize options for ${product.name}`}
                        className="w-8 h-8 rounded-full border border-border-strong bg-surface text-text-secondary hover:bg-surface-subtle hover:text-text-primary inline-flex items-center justify-center cursor-pointer"
                      >
                        <SlidersHorizontal className="w-3.5 h-3.5" strokeWidth={1.75} aria-hidden="true" />
                      </button>
                    ) : null}

                    <Button
                      variant="quick-add"
                      disabled={!product.is_available}
                      onClick={() => handleQuickAdd(product)}
                      aria-label={
                        product.is_available
                          ? `Add ${product.name}`
                          : `${product.name} is sold out`
                      }
                    >
                      <Plus className="w-4 h-4" strokeWidth={2.25} aria-hidden="true" />
                    </Button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Quick Option Customization Modal for POS */}
      <Modal
        open={Boolean(customizingProduct)}
        onClose={() => setCustomizingProduct(null)}
        title={customizingProduct ? `Customize ${customizingProduct.name}` : 'Customize Item'}
        description={
          customizingProduct
            ? `${formatIdr(customizingProduct.price_idr)} base price · Select required options before adding.`
            : undefined
        }
        maxWidthClass="max-w-[500px]"
        footer={
          customizingProduct ? (
            <div className="w-full flex items-center justify-between gap-3">
              <div className="inline-flex items-center rounded-md border border-border-strong bg-surface h-10 px-1">
                <button
                  type="button"
                  onClick={() => setQty((q) => Math.max(1, q - 1))}
                  disabled={qty <= 1}
                  aria-label="Decrease option quantity"
                  className="w-8 h-8 inline-flex items-center justify-center rounded-sm text-text-primary hover:bg-surface-subtle disabled:text-text-muted cursor-pointer"
                >
                  <Minus className="w-4 h-4" strokeWidth={2} aria-hidden="true" />
                </button>
                <span className="w-8 text-center text-sm font-bold tabular-nums">{qty}</span>
                <button
                  type="button"
                  onClick={() => setQty((q) => Math.min(20, q + 1))}
                  disabled={qty >= 20}
                  aria-label="Increase option quantity"
                  className="w-8 h-8 inline-flex items-center justify-center rounded-sm text-text-primary hover:bg-surface-subtle disabled:text-text-muted cursor-pointer"
                >
                  <Plus className="w-4 h-4" strokeWidth={2} aria-hidden="true" />
                </button>
              </div>

              <Button variant="highlight" onClick={() => void handleConfirmModalAdd()}>
                Add to Order — {formatIdr(modalUnitPrice * qty)}
              </Button>
            </div>
          ) : null
        }
      >
        {customizingProduct ? (
          <div className="space-y-4">
            {sortedOptionGroups.map((group) => {
              const isMissing = missingGroupIds.includes(group.id);
              return (
                <fieldset key={group.id} className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <legend className="text-sm font-semibold text-text-primary">
                      {group.name}
                    </legend>
                    <span
                      className={[
                        'text-[11px] font-semibold px-2 py-0.5 rounded-full',
                        group.is_required
                          ? 'bg-storm-green text-text-inverse'
                          : 'bg-surface-subtle text-text-secondary',
                      ].join(' ')}
                    >
                      {group.is_required ? 'Required' : 'Optional'}
                    </span>
                  </div>

                  {isMissing ? (
                    <p className="text-xs font-medium text-status-danger-text">
                      Please select an option for {group.name}.
                    </p>
                  ) : null}

                  <div className="grid grid-cols-2 gap-2">
                    {group.options.map((opt) => {
                      const isSelected =
                        group.selection_type === 'SINGLE'
                          ? singleSelections[group.id] === opt.id
                          : (multiSelections[group.id] ?? []).includes(opt.id);

                      return (
                        <button
                          key={opt.id}
                          type="button"
                          disabled={!opt.is_available}
                          aria-pressed={isSelected}
                          onClick={() => {
                            if (group.selection_type === 'SINGLE') {
                              setSingleSelections((prev) => ({ ...prev, [group.id]: opt.id }));
                              setMissingGroupIds((prev) => prev.filter((id) => id !== group.id));
                            } else {
                              setMultiSelections((prev) => {
                                const current = prev[group.id] ?? [];
                                return {
                                  ...prev,
                                  [group.id]: current.includes(opt.id)
                                    ? current.filter((id) => id !== opt.id)
                                    : [...current, opt.id],
                                };
                              });
                            }
                          }}
                          className={[
                            'flex items-center justify-between gap-2 rounded-sm border px-3 py-2 text-xs font-semibold text-left transition-colors duration-150 cursor-pointer disabled:opacity-50',
                            isSelected
                              ? 'bg-storm-green text-text-inverse border-storm-green'
                              : 'bg-surface text-text-primary border-border-strong hover:bg-surface-subtle',
                          ].join(' ')}
                        >
                          <span className="flex items-center gap-1.5 min-w-0 truncate">
                            {isSelected ? (
                              <Check className="w-3.5 h-3.5 shrink-0" strokeWidth={2.5} aria-hidden="true" />
                            ) : null}
                            <span className="truncate">{opt.name}</span>
                          </span>
                          {opt.price_delta_idr > 0 ? (
                            <span className="font-mono tabular-nums shrink-0">
                              +{formatIdr(opt.price_delta_idr)}
                            </span>
                          ) : null}
                        </button>
                      );
                    })}
                  </div>
                </fieldset>
              );
            })}

            <div>
              <label
                htmlFor="pos-optional-request"
                className="block text-sm font-semibold text-text-primary mb-1"
              >
                Optional Request
              </label>
              <textarea
                id="pos-optional-request"
                rows={2}
                maxLength={140}
                value={optionalRequest}
                onChange={(e) => setOptionalRequest(e.target.value.slice(0, 140))}
                placeholder="e.g. Less ice, extra hot foam"
                className="w-full rounded-sm border border-border-strong bg-surface px-3 py-2 text-sm text-text-primary placeholder:text-text-muted"
              />
            </div>
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
