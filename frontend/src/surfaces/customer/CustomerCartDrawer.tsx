import { useState } from 'react';
import { ArrowRight, Minus, Pencil, Plus, ShoppingBag, Trash2 } from 'lucide-react';
import { formatIdr } from '@starsglu/contracts';
import { Button, Drawer, EmptyState } from '../../shared/components';
import { MAX_ITEM_QUANTITY, useGuestCart, type GuestCartItem } from './cartStore';

export interface CustomerCartDrawerProps {
  open: boolean;
  onClose: () => void;
  onEditItem: (item: GuestCartItem) => void;
  onProceedToPayment?: () => void;
  validatingStock?: boolean;
}

export function CustomerCartDrawer({
  open,
  onClose,
  onEditItem,
  onProceedToPayment,
  validatingStock = false,
}: CustomerCartDrawerProps) {
  const { items, itemCount, subtotalIdr, updateQuantity, removeItem } = useGuestCart();
  const [feedbackMessage, setFeedbackMessage] = useState<string | null>(null);

  const handleRemove = (item: GuestCartItem) => {
    removeItem(item.cartItemId);
    setFeedbackMessage(`Removed "${item.productName}" from cart.`);
  };

  return (
    <Drawer
      open={open}
      onClose={onClose}
      placement="responsive"
      widthClass="md:w-[460px]"
      title="Your Cart"
      subtitle={`${itemCount} ${itemCount === 1 ? 'item' : 'items'} · ${formatIdr(subtotalIdr)}`}
      footer={
        items.length > 0 ? (
          <div className="space-y-3">
            <div className="flex items-center justify-between text-sm">
              <span className="font-medium text-text-secondary">Subtotal</span>
              <span
                data-testid="cart-drawer-subtotal"
                className="font-display text-lg font-bold text-text-primary tabular-nums"
              >
                {formatIdr(subtotalIdr)}
              </span>
            </div>
            {onProceedToPayment ? (
              <Button
                variant="highlight"
                size="lg"
                fullWidth
                loading={validatingStock}
                onClick={onProceedToPayment}
                rightIcon={<ArrowRight className="w-4 h-4" strokeWidth={2} aria-hidden="true" />}
              >
                Proceed to Payment
              </Button>
            ) : (
              <Button variant="primary" size="lg" fullWidth onClick={onClose}>
                Done
              </Button>
            )}
          </div>
        ) : (
          <Button variant="secondary" size="lg" fullWidth onClick={onClose}>
            Back to Menu
          </Button>
        )
      }
    >
      <div data-testid="customer-cart-drawer" className="space-y-4">
        {feedbackMessage ? (
          <div
            role="status"
            data-testid="cart-drawer-feedback"
            className="flex items-center justify-between gap-2 rounded-sm border border-status-info-border bg-vivid-cyan-100 px-3 py-2 text-xs font-semibold text-status-info-text"
          >
            <span>{feedbackMessage}</span>
            <button
              type="button"
              onClick={() => setFeedbackMessage(null)}
              className="text-xs font-bold underline cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        ) : null}

        {items.length === 0 ? (
          <EmptyState
            icon={<ShoppingBag className="w-5 h-5" strokeWidth={1.75} aria-hidden="true" />}
            title="Your cart is empty"
            description="Tap any item on the menu to customize options and add it to your order."
          />
        ) : (
          <ul className="divide-y divide-border-subtle" aria-label="Cart items list">
            {items.map((item) => (
              <li
                key={item.cartItemId}
                data-testid={`cart-drawer-item-${item.productId}`}
                className="py-3.5 first:pt-1 last:pb-1 flex items-start gap-3"
              >
                <div className="w-14 h-14 rounded-[12px] bg-surface-subtle overflow-hidden shrink-0 border border-border-subtle">
                  <img
                    src={item.imageUrl ?? '/images/cappuccino-latte.svg'}
                    alt={item.productName}
                    className="w-full h-full object-cover"
                  />
                </div>

                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h3 className="font-display text-[15px] font-semibold text-text-primary leading-snug">
                        {item.productName}
                      </h3>
                      <p className="text-xs text-text-muted tabular-nums">
                        {formatIdr(item.unitTotalIdr)} each
                      </p>
                    </div>
                    <span className="font-sans text-sm font-bold text-text-primary tabular-nums whitespace-nowrap">
                      {formatIdr(item.unitTotalIdr * item.quantity)}
                    </span>
                  </div>

                  {item.selectedOptions.length > 0 ? (
                    <p className="text-xs text-text-secondary">
                      {item.selectedOptions.map((o) => o.optionName).join(' · ')}
                    </p>
                  ) : null}

                  {item.optionalRequest ? (
                    <p className="text-xs text-accent-text font-medium">
                      Note: {item.optionalRequest}
                    </p>
                  ) : null}

                  <div className="pt-1.5 flex flex-wrap items-center justify-between gap-2">
                    <div className="inline-flex items-center rounded-md border border-border-subtle bg-surface">
                      <button
                        type="button"
                        onClick={() => updateQuantity(item.cartItemId, item.quantity - 1)}
                        aria-label={`Decrease quantity of ${item.productName}`}
                        className="w-8 h-8 inline-flex items-center justify-center text-text-secondary hover:bg-surface-subtle hover:text-text-primary rounded-l-md cursor-pointer"
                      >
                        <Minus className="w-3.5 h-3.5" strokeWidth={2} aria-hidden="true" />
                      </button>
                      <span
                        data-testid={`cart-drawer-qty-${item.productId}`}
                        className="w-7 text-center text-xs font-bold text-text-primary tabular-nums"
                      >
                        {item.quantity}
                      </span>
                      <button
                        type="button"
                        onClick={() => updateQuantity(item.cartItemId, item.quantity + 1)}
                        disabled={item.quantity >= MAX_ITEM_QUANTITY}
                        aria-label={`Increase quantity of ${item.productName}`}
                        className="w-8 h-8 inline-flex items-center justify-center text-text-secondary hover:bg-surface-subtle hover:text-text-primary rounded-r-md disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
                      >
                        <Plus className="w-3.5 h-3.5" strokeWidth={2} aria-hidden="true" />
                      </button>
                    </div>

                    <div className="inline-flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => onEditItem(item)}
                        aria-label={`Edit ${item.productName}`}
                        className="inline-flex items-center gap-1 min-h-[32px] px-2.5 rounded-sm text-xs font-semibold text-accent-text hover:bg-vivid-cyan-100 transition-colors duration-150 cursor-pointer"
                      >
                        <Pencil className="w-3.5 h-3.5" strokeWidth={1.75} aria-hidden="true" />
                        <span>Edit</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => handleRemove(item)}
                        aria-label={`Remove ${item.productName}`}
                        className="inline-flex items-center gap-1 min-h-[32px] px-2 rounded-sm text-xs font-medium text-text-muted hover:text-status-danger-text hover:bg-status-danger-bg transition-colors duration-150 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} aria-hidden="true" />
                        <span>Remove</span>
                      </button>
                    </div>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Drawer>
  );
}
