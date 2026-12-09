import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, ShoppingBag } from 'lucide-react';
import {
  formatIdr,
  type StockValidationResponse,
  type UnavailableItem,
} from '@starsglu/contracts';
import { ApiClientError, apiFetch } from '../../shared/apiClient';
import { Button, ErrorBanner } from '../../shared/components';
import { useGuestCart } from './cartStore';
import { OutOfStockPromptModal } from './OutOfStockPromptModal';

export interface StickyCartBarProps {
  onOpenCart?: () => void;
  onProceedToPayment?: () => void;
  validating?: boolean;
}

export function StickyCartBar({
  onOpenCart,
  onProceedToPayment,
  validating: validatingOverride,
}: StickyCartBarProps = {}) {
  const navigate = useNavigate();
  const { items, itemCount, subtotalIdr, removeUnavailableProducts } = useGuestCart();
  const [internalValidating, setInternalValidating] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [unavailableItems, setUnavailableItems] = useState<UnavailableItem[]>([]);
  const [stockModalOpen, setStockModalOpen] = useState(false);

  const validating = validatingOverride ?? internalValidating;

  if (itemCount === 0) {
    return null;
  }

  const handleProceedToPayment = async () => {
    if (onProceedToPayment) {
      onProceedToPayment();
      return;
    }

    setInternalValidating(true);
    setErrorMessage(null);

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
      navigate('/checkout');
    } catch (err) {
      if (err instanceof ApiClientError && err.code === 'ITEM_SOLD_OUT') {
        const rawUnavailable = err.details?.unavailable_items;
        const parsedUnavailable = Array.isArray(rawUnavailable)
          ? (rawUnavailable as UnavailableItem[])
          : [];
        setUnavailableItems(parsedUnavailable);
        setStockModalOpen(true);
      } else {
        setErrorMessage(
          err instanceof Error ? err.message : 'Could not verify stock. Please try again.',
        );
      }
    } finally {
      setInternalValidating(false);
    }
  };

  const handleRemoveAndContinue = () => {
    const blockedIds = unavailableItems.map((u) => u.product_id);
    const remainingCount = items.filter((item) => !blockedIds.includes(item.productId)).length;
    removeUnavailableProducts(blockedIds);
    setStockModalOpen(false);
    setUnavailableItems([]);

    if (remainingCount > 0) {
      navigate('/checkout');
    }
  };

  return (
    <>
      {errorMessage ? (
        <div className="pt-2">
          <ErrorBanner
            message={errorMessage}
            onRetry={() => void handleProceedToPayment()}
            onDismiss={() => setErrorMessage(null)}
          />
        </div>
      ) : null}

      <div
        data-testid="sticky-cart-bar"
        className="h-[var(--cart-bar-height)] flex items-center justify-between gap-3 py-2"
      >
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-full bg-storm-green text-vivid-cyan flex items-center justify-center shrink-0">
            <ShoppingBag className="w-5 h-5" strokeWidth={1.75} aria-hidden="true" />
          </div>

          <div className="min-w-0">
            <p className="text-xs font-medium text-text-secondary tabular-nums">
              {itemCount} {itemCount === 1 ? 'item' : 'items'} in cart
            </p>
            <p className="font-sans text-base font-bold text-text-primary tabular-nums truncate">
              {formatIdr(subtotalIdr)}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {onOpenCart ? (
            <Button
              variant="secondary"
              size="md"
              data-testid="sticky-view-cart-btn"
              onClick={onOpenCart}
            >
              View Cart
            </Button>
          ) : null}

          <Button
            variant="highlight"
            size="md"
            loading={validating}
            onClick={() => void handleProceedToPayment()}
            rightIcon={<ArrowRight className="w-4 h-4" strokeWidth={2} aria-hidden="true" />}
            className="shrink-0"
          >
            Proceed to Payment
          </Button>
        </div>
      </div>

      <OutOfStockPromptModal
        open={stockModalOpen}
        unavailableItems={unavailableItems}
        onRemoveAndContinue={handleRemoveAndContinue}
        onReturnToMenu={() => setStockModalOpen(false)}
      />
    </>
  );
}
