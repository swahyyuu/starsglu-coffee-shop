import { useCallback, useEffect, useState } from 'react';
import { Check, Tag, X } from 'lucide-react';
import {
  evaluateCouponEligibility,
  formatIdr,
  type CouponConditionCartItem,
  type CouponDto,
  type CouponEligibilityEvaluation,
} from '@starsglu/contracts';
import { apiFetch } from '../../shared/apiClient';
import { Button, EmptyState, ErrorBanner, Modal, Skeleton } from '../../shared/components';

export interface CouponPickerModalProps {
  open: boolean;
  onClose: () => void;
  subtotalIdr: number;
  cartItems: CouponConditionCartItem[];
  appliedCouponCode: string | null;
  onApplyCoupon: (coupon: CouponDto) => void;
  onRemoveCoupon: () => void;
}

function formatDiscountRule(coupon: CouponDto): string {
  if (coupon.discount_type === 'PERCENT') {
    const capSuffix =
      coupon.max_discount_idr !== null ? ` (max ${formatIdr(coupon.max_discount_idr)})` : '';
    return `${coupon.discount_value}% off${capSuffix}`;
  }
  return `${formatIdr(coupon.discount_value)} off`;
}

export function CouponPickerModal({
  open,
  onClose,
  subtotalIdr,
  cartItems,
  appliedCouponCode,
  onApplyCoupon,
  onRemoveCoupon,
}: CouponPickerModalProps) {
  const [coupons, setCoupons] = useState<CouponDto[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadCoupons = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiFetch<CouponDto[]>('/api/v1/coupons/active');
      setCoupons(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load active coupons.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (open) {
      void loadCoupons();
    }
  }, [open, loadCoupons]);

  const evaluatedCoupons = coupons.map((coupon) => ({
    coupon,
    evaluation: evaluateCouponEligibility(coupon, subtotalIdr, cartItems),
  }));
  const availableCoupons = evaluatedCoupons.filter((entry) => entry.evaluation.eligible);
  const unavailableCoupons = evaluatedCoupons.filter((entry) => !entry.evaluation.eligible);

  const renderCouponCard = (coupon: CouponDto, evaluation: CouponEligibilityEvaluation) => {
    const isApplied = appliedCouponCode === coupon.code;
    const isEligible = evaluation.eligible;

    return (
      <li
        key={coupon.id}
        data-testid={`coupon-option-${coupon.code}`}
        className={`rounded-[14px] border p-4 transition-colors duration-150 ${
          isApplied
            ? 'border-storm-green bg-vivid-cyan-100/60'
            : isEligible
              ? 'border-border-subtle bg-surface'
              : 'border-border-subtle bg-surface-subtle/60'
        }`}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-storm-green px-2.5 py-0.5 font-mono text-xs font-bold tracking-wide text-text-inverse">
                <Tag className="w-3 h-3 text-vivid-cyan" strokeWidth={2} aria-hidden="true" />
                <span>{coupon.code}</span>
              </span>

              {isApplied ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-vivid-cyan px-2.5 py-0.5 text-xs font-semibold text-text-on-cyan border border-storm-green">
                  <Check className="w-3 h-3" strokeWidth={2.5} aria-hidden="true" />
                  <span>Applied</span>
                </span>
              ) : isEligible ? (
                <span className="inline-flex items-center rounded-full bg-status-success-bg border border-status-success-border px-2.5 py-0.5 text-xs font-semibold text-status-success-text">
                  Eligible
                </span>
              ) : (
                <span className="inline-flex items-center rounded-full bg-status-warning-bg border border-status-warning-border px-2.5 py-0.5 text-xs font-semibold text-status-warning-text">
                  {evaluation.reason_badge ?? 'Unavailable'}
                </span>
              )}
            </div>

            <p className="text-sm font-semibold text-text-primary tabular-nums">
              {formatDiscountRule(coupon)}
            </p>

            {coupon.terms_description ? (
              <p className="text-xs text-text-secondary leading-snug">
                {coupon.terms_description}
              </p>
            ) : null}

            {coupon.conditions_json.length > 0 ? (
              <div className="flex flex-wrap gap-1.5 pt-0.5">
                {coupon.conditions_json.map((rule) => {
                  const unmet = evaluation.unmet_conditions.find(
                    (u) => u.target_type === rule.target_type && u.target_id === rule.target_id,
                  );
                  return (
                    <span
                      key={`${rule.target_type}:${rule.target_id}`}
                      className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium ${
                        unmet
                          ? 'bg-status-warning-bg border-status-warning-border text-status-warning-text'
                          : 'bg-status-success-bg border-status-success-border text-status-success-text'
                      }`}
                    >
                      Min {rule.min_qty}× {rule.target_label}
                    </span>
                  );
                })}
              </div>
            ) : null}

            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-text-secondary tabular-nums">
              <span>
                {coupon.min_subtotal_idr > 0
                  ? `Min. order ${formatIdr(coupon.min_subtotal_idr)}`
                  : 'No minimum order'}
              </span>
              {evaluation.remaining_uses !== null ? (
                <span>
                  {evaluation.remaining_uses} {evaluation.remaining_uses === 1 ? 'use' : 'uses'} left
                </span>
              ) : null}
            </div>

            {!isEligible && evaluation.reason_detail ? (
              <p className="text-xs font-medium text-status-warning-text tabular-nums">
                {evaluation.reason_detail}
              </p>
            ) : null}
          </div>

          <div className="shrink-0">
            {isApplied ? (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  onRemoveCoupon();
                  onClose();
                }}
              >
                Remove
              </Button>
            ) : (
              <Button
                variant="primary"
                size="sm"
                disabled={!isEligible}
                onClick={() => {
                  onApplyCoupon(coupon);
                  onClose();
                }}
                aria-label={`Apply coupon ${coupon.code}`}
              >
                Apply
              </Button>
            )}
          </div>
        </div>
      </li>
    );
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Discount Coupons"
      description="Select one eligible coupon to apply to your current order."
      footer={
        <>
          {appliedCouponCode ? (
            <Button
              variant="ghost"
              onClick={() => {
                onRemoveCoupon();
                onClose();
              }}
              leftIcon={<X className="w-4 h-4" strokeWidth={2} aria-hidden="true" />}
            >
              Remove Active Coupon
            </Button>
          ) : null}
          <Button variant="secondary" onClick={onClose}>
            Close
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {error ? (
          <ErrorBanner
            title="Could not load coupons"
            message={error}
            onRetry={() => void loadCoupons()}
          />
        ) : null}

        {loading ? (
          <div className="space-y-2.5">
            <Skeleton variant="table-row" count={3} />
          </div>
        ) : !error && coupons.length === 0 ? (
          <EmptyState
            icon={<Tag className="w-5 h-5" strokeWidth={1.75} aria-hidden="true" />}
            title="No active coupons right now"
            description="Proceed with your order without a coupon, or check back later."
          />
        ) : !error ? (
          <div className="space-y-5">
            <section
              aria-labelledby="available-coupons-heading"
              data-testid="available-coupons-section"
              className="space-y-2.5"
            >
              <div className="flex items-center justify-between gap-2">
                <h3
                  id="available-coupons-heading"
                  className="text-xs font-bold uppercase tracking-wide text-text-primary"
                >
                  Available Coupons (To Use)
                </h3>
                <span className="rounded-full bg-status-success-bg border border-status-success-border px-2 py-0.5 text-[11px] font-bold text-status-success-text tabular-nums">
                  {availableCoupons.length}
                </span>
              </div>

              {availableCoupons.length === 0 ? (
                <p className="rounded-[12px] border border-dashed border-border-strong bg-surface-subtle/50 px-3.5 py-3 text-xs text-text-secondary">
                  No coupons are eligible for your current cart yet.
                </p>
              ) : (
                <ul className="space-y-2.5" aria-label="Available Coupons (To Use)">
                  {availableCoupons.map(({ coupon, evaluation }) =>
                    renderCouponCard(coupon, evaluation),
                  )}
                </ul>
              )}
            </section>

            <section
              aria-labelledby="unavailable-coupons-heading"
              data-testid="unavailable-coupons-section"
              className="space-y-2.5"
            >
              <div className="flex items-center justify-between gap-2">
                <h3
                  id="unavailable-coupons-heading"
                  className="text-xs font-bold uppercase tracking-wide text-text-secondary"
                >
                  Unavailable Coupons (To Use)
                </h3>
                <span className="rounded-full bg-surface-subtle border border-border-subtle px-2 py-0.5 text-[11px] font-bold text-text-secondary tabular-nums">
                  {unavailableCoupons.length}
                </span>
              </div>

              {unavailableCoupons.length === 0 ? (
                <p className="rounded-[12px] border border-dashed border-border-subtle bg-surface-subtle/40 px-3.5 py-2.5 text-xs text-text-muted">
                  All active coupons are eligible for your cart.
                </p>
              ) : (
                <ul className="space-y-2.5" aria-label="Unavailable Coupons (To Use)">
                  {unavailableCoupons.map(({ coupon, evaluation }) =>
                    renderCouponCard(coupon, evaluation),
                  )}
                </ul>
              )}
            </section>
          </div>
        ) : null}
      </div>
    </Modal>
  );
}
