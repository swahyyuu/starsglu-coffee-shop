import { useEffect, useState } from 'react';
import { Check, Minus, Plus } from 'lucide-react';
import { formatIdr, type OptionGroupDto, type ProductDto } from '@starsglu/contracts';
import { Button, Drawer, StatusPill } from '../../shared/components';
import type { AddCartItemInput, GuestCartItem, SelectedCartOption } from './cartStore';

export interface ProductDetailDrawerProps {
  product: ProductDto | null;
  editingItem?: GuestCartItem | null;
  onClose: () => void;
  onAddToCart: (item: AddCartItemInput) => void;
  onSaveEditedItem?: (targetCartItemId: string, item: AddCartItemInput) => void;
}

const MAX_REQUEST_CHARS = 140;

export function ProductDetailDrawer({
  product,
  editingItem = null,
  onClose,
  onAddToCart,
  onSaveEditedItem,
}: ProductDetailDrawerProps) {
  const [singleSelections, setSingleSelections] = useState<Record<string, string>>({});
  const [multiSelections, setMultiSelections] = useState<Record<string, string[]>>({});
  const [optionalRequest, setOptionalRequest] = useState('');
  const [quantity, setQuantity] = useState(1);
  const [missingGroupIds, setMissingGroupIds] = useState<string[]>([]);

  useEffect(() => {
    if (product && editingItem && editingItem.productId === product.id) {
      const selectedOptionIds = new Set(editingItem.selectedOptions.map((o) => o.optionId));
      const nextSingles: Record<string, string> = {};
      const nextMultis: Record<string, string[]> = {};

      for (const group of product.option_groups) {
        if (group.selection_type === 'SINGLE') {
          const matched = group.options.find((opt) => selectedOptionIds.has(opt.id));
          if (matched) {
            nextSingles[group.id] = matched.id;
          }
        } else {
          const matchedIds = group.options
            .filter((opt) => selectedOptionIds.has(opt.id))
            .map((opt) => opt.id);
          if (matchedIds.length > 0) {
            nextMultis[group.id] = matchedIds;
          }
        }
      }

      setSingleSelections(nextSingles);
      setMultiSelections(nextMultis);
      setOptionalRequest(editingItem.optionalRequest ?? '');
      setQuantity(editingItem.quantity);
      setMissingGroupIds([]);
      return;
    }

    setSingleSelections({});
    setMultiSelections({});
    setOptionalRequest('');
    setQuantity(1);
    setMissingGroupIds([]);
  }, [product, editingItem]);

  const sortedGroups: OptionGroupDto[] = product
    ? [...product.option_groups].sort((a, b) => a.display_order - b.display_order)
    : [];

  const collectSelectedOptions = (): SelectedCartOption[] => {
    const selected: SelectedCartOption[] = [];
    for (const group of sortedGroups) {
      if (group.selection_type === 'SINGLE') {
        const chosenId = singleSelections[group.id];
        if (!chosenId) continue;
        const opt = group.options.find((o) => o.id === chosenId);
        if (opt) {
          selected.push({
            groupName: group.name,
            optionId: opt.id,
            optionName: opt.name,
            priceDeltaIdr: opt.price_delta_idr,
          });
        }
      } else {
        const chosenIds = multiSelections[group.id] ?? [];
        for (const opt of group.options) {
          if (chosenIds.includes(opt.id)) {
            selected.push({
              groupName: group.name,
              optionId: opt.id,
              optionName: opt.name,
              priceDeltaIdr: opt.price_delta_idr,
            });
          }
        }
      }
    }
    return selected;
  };

  const selectedOptions = collectSelectedOptions();
  const deltaTotal = selectedOptions.reduce((sum, o) => sum + o.priceDeltaIdr, 0);
  const unitPriceIdr = (product?.price_idr ?? 0) + deltaTotal;
  const lineTotalIdr = unitPriceIdr * quantity;

  const handleSelectSingle = (groupId: string, optionId: string, isRequired: boolean) => {
    setSingleSelections((prev) => {
      if (!isRequired && prev[groupId] === optionId) {
        const copy = { ...prev };
        delete copy[groupId];
        return copy;
      }
      return { ...prev, [groupId]: optionId };
    });
    setMissingGroupIds((prev) => prev.filter((id) => id !== groupId));
  };

  const handleToggleMulti = (groupId: string, optionId: string) => {
    setMultiSelections((prev) => {
      const current = prev[groupId] ?? [];
      const exists = current.includes(optionId);
      return {
        ...prev,
        [groupId]: exists ? current.filter((id) => id !== optionId) : [...current, optionId],
      };
    });
  };

  const handleSubmit = () => {
    if (!product || !product.is_available) return;

    const missing = sortedGroups
      .filter((group) => group.is_required && group.selection_type === 'SINGLE')
      .filter((group) => !singleSelections[group.id])
      .map((group) => group.id);

    if (missing.length > 0) {
      setMissingGroupIds(missing);
      return;
    }

    const payload: AddCartItemInput = {
      productId: product.id,
      productName: product.name,
      categoryName: product.category_name ?? 'Menu',
      imageUrl: product.image_url,
      basePriceIdr: product.price_idr,
      selectedOptions,
      quantity,
      optionalRequest,
    };

    if (editingItem && onSaveEditedItem) {
      onSaveEditedItem(editingItem.cartItemId, payload);
    } else {
      onAddToCart(payload);
    }
    onClose();
  };

  const isEditing = Boolean(editingItem && product && editingItem.productId === product.id);

  return (
    <Drawer
      open={Boolean(product)}
      onClose={onClose}
      placement="responsive"
      widthClass="md:w-[440px]"
      title={product?.name ?? 'Product Details'}
      subtitle={
        isEditing
          ? `${product?.category_name ?? 'Menu'} · Editing Cart Item`
          : (product?.category_name ?? 'Menu')
      }
      footer={
        product ? (
          <div className="flex items-center gap-3">
            <div
              className="inline-flex items-center rounded-md border border-border-strong bg-surface h-11 px-1"
              aria-label="Quantity selector"
            >
              <button
                type="button"
                onClick={() => setQuantity((q) => Math.max(1, q - 1))}
                disabled={quantity <= 1 || !product.is_available}
                aria-label="Decrease quantity"
                className="w-9 h-9 inline-flex items-center justify-center rounded-sm text-text-primary hover:bg-surface-subtle disabled:text-text-muted disabled:hover:bg-transparent cursor-pointer disabled:cursor-not-allowed"
              >
                <Minus className="w-4 h-4" strokeWidth={2} aria-hidden="true" />
              </button>
              <span
                data-testid="drawer-qty-value"
                className="w-8 text-center text-sm font-bold text-text-primary tabular-nums"
              >
                {quantity}
              </span>
              <button
                type="button"
                onClick={() => setQuantity((q) => Math.min(20, q + 1))}
                disabled={quantity >= 20 || !product.is_available}
                aria-label="Increase quantity"
                className="w-9 h-9 inline-flex items-center justify-center rounded-sm text-text-primary hover:bg-surface-subtle disabled:text-text-muted disabled:hover:bg-transparent cursor-pointer disabled:cursor-not-allowed"
              >
                <Plus className="w-4 h-4" strokeWidth={2} aria-hidden="true" />
              </button>
            </div>

            <Button
              variant="primary"
              size="lg"
              fullWidth
              disabled={!product.is_available}
              onClick={handleSubmit}
              className="tabular-nums"
            >
              {product.is_available
                ? isEditing
                  ? `Update Cart Item — ${formatIdr(lineTotalIdr)}`
                  : `Add to Cart — ${formatIdr(lineTotalIdr)}`
                : 'Currently Sold Out'}
            </Button>
          </div>
        ) : null
      }
    >
      {product ? (
        <div className="space-y-5 pb-2">
          {/* Spacious Centered Studio Visual */}
          <div className="relative aspect-[16/10] w-full rounded-[16px] bg-surface-subtle p-3 overflow-hidden flex items-center justify-center border border-border-subtle">
            <div className="h-full aspect-square rounded-[14px] overflow-hidden">
              <img
                src={product.image_url ?? '/images/cappuccino-latte.svg'}
                alt={product.name}
                className="w-full h-full object-cover"
              />
            </div>
            {!product.is_available ? (
              <div className="absolute top-3 left-3">
                <StatusPill status="Sold Out" />
              </div>
            ) : null}
          </div>

          {/* Product Summary */}
          <div className="flex items-start justify-between gap-3">
            <p className="text-sm leading-relaxed text-text-secondary flex-1">
              {product.description}
            </p>
            <span className="font-sans text-base font-bold text-text-primary tabular-nums whitespace-nowrap">
              {formatIdr(product.price_idr)}
            </span>
          </div>

          {/* Option Groups */}
          {sortedGroups.map((group) => {
            const hasError = missingGroupIds.includes(group.id);
            const sortedOptions = [...group.options].sort(
              (a, b) => a.display_order - b.display_order,
            );

            return (
              <fieldset
                key={group.id}
                className={`rounded-[14px] border p-3.5 space-y-2.5 ${
                  hasError
                    ? 'border-status-danger-text bg-status-danger-bg/40'
                    : 'border-border-subtle bg-surface'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <legend className="font-display text-sm font-semibold text-text-primary">
                    {group.name}
                  </legend>
                  <span
                    className={`text-xs font-semibold px-2 py-0.5 rounded-full ${
                      group.is_required
                        ? 'bg-vivid-cyan-100 text-accent-text border border-status-info-border'
                        : 'text-text-muted bg-surface-subtle'
                    }`}
                  >
                    {group.is_required ? 'Required' : 'Optional'}
                  </span>
                </div>

                <div className="divide-y divide-border-subtle">
                  {sortedOptions.map((option) => {
                    const isSingle = group.selection_type === 'SINGLE';
                    const isChecked = isSingle
                      ? singleSelections[group.id] === option.id
                      : (multiSelections[group.id] ?? []).includes(option.id);
                    const isDisabled = !option.is_available || !product.is_available;

                    return (
                      <label
                        key={option.id}
                        className={`flex items-center justify-between gap-3 py-2.5 first:pt-1 last:pb-1 ${
                          isDisabled ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'
                        }`}
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <input
                            type={isSingle ? 'radio' : 'checkbox'}
                            name={`option-group-${group.id}`}
                            value={option.id}
                            checked={isChecked}
                            disabled={isDisabled}
                            onChange={() => {
                              if (isSingle) {
                                handleSelectSingle(group.id, option.id, group.is_required);
                              } else {
                                handleToggleMulti(group.id, option.id);
                              }
                            }}
                            onClick={() => {
                              if (isSingle && !group.is_required && isChecked) {
                                handleSelectSingle(group.id, option.id, false);
                              }
                            }}
                            className="sr-only"
                          />

                          <span
                            aria-hidden="true"
                            className={`w-5 h-5 shrink-0 flex items-center justify-center border transition-colors duration-150 ${
                              isSingle ? 'rounded-full' : 'rounded-[6px]'
                            } ${
                              isChecked
                                ? 'bg-storm-green border-storm-green text-text-inverse'
                                : 'bg-surface border-border-strong'
                            }`}
                          >
                            {isChecked ? (
                              isSingle ? (
                                <span className="w-2 h-2 rounded-full bg-vivid-cyan" />
                              ) : (
                                <Check className="w-3.5 h-3.5" strokeWidth={2.5} />
                              )
                            ) : null}
                          </span>

                          <span className="text-sm font-medium text-text-primary">
                            {option.name}
                          </span>
                        </div>

                        <span className="text-xs font-semibold text-text-secondary tabular-nums whitespace-nowrap">
                          {option.price_delta_idr > 0
                            ? `+${formatIdr(option.price_delta_idr)}`
                            : 'Included'}
                        </span>
                      </label>
                    );
                  })}
                </div>

                {hasError ? (
                  <p role="alert" className="text-xs font-medium text-status-danger-text">
                    Please select an option for {group.name}.
                  </p>
                ) : null}
              </fieldset>
            );
          })}

          {/* Optional Request */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="optional-request-input"
                className="font-display text-sm font-semibold text-text-primary"
              >
                Optional Request
              </label>
              <span className="text-xs text-text-muted tabular-nums">
                {optionalRequest.length}/{MAX_REQUEST_CHARS}
              </span>
            </div>
            <textarea
              id="optional-request-input"
              rows={2}
              maxLength={MAX_REQUEST_CHARS}
              value={optionalRequest}
              onChange={(e) => setOptionalRequest(e.target.value.slice(0, MAX_REQUEST_CHARS))}
              placeholder="e.g. Extra hot foam, separate sugar sachet..."
              disabled={!product.is_available}
              className="w-full rounded-sm border border-border-strong bg-surface px-3 py-2 text-sm text-text-primary placeholder:text-text-muted focus:border-storm-green"
            />
          </div>
        </div>
      ) : null}
    </Drawer>
  );
}
