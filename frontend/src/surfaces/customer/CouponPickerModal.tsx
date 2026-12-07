import { useCallback, useEffect, useState } from 'react';
import { Check, Tag, X } from 'lucide-react';
import { formatIdr, type CouponDto } from '@starsglu/contracts';
import { apiFetch } from '../../shared/apiClient';
import { Button, EmptyState, ErrorBanner, Modal, Skeleton } from '../../shared/components';

export interface CouponPickerModalProps {
  open: boolean;
  onClose: () => void;
  subtotalIdr: number;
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

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Available Coupons"
      description="Select one coupon to apply to your current order."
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
      <div className="space-y-3">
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
          <ul className="space-y-3" aria-label="Active discount coupons">
            {coupons.map((coupon) => {
              const isApplied = appliedCouponCode === coupon.code;
              const isEligible = subtotalIdr >= coupon.min_subtotal_idr;
              const remainingUses =
                coupon.max_uses !== null ? Math.max(0, coupon.max_uses - coupon.used_count) : null;
              const shortfallIdr = Math.max(0, coupon.min_subtotal_idr - subtotalIdr);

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
                            Min. spend not met
                          </span>
                        )}
                      </div>

                      <p className="text-sm font-semibold text-text-primary tabular-nums">
                        {formatDiscountRule(coupon)}
                      </p>

                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-text-secondary tabular-nums">
                        <span>
                          {coupon.min_subtotal_idr > 0
                            ? `Min. order ${formatIdr(coupon.min_subtotal_idr)}`
                            : 'No minimum order'}
                        </span>
                        {remainingUses !== null ? (
                          <span>
                            {remainingUses} {remainingUses === 1 ? 'use' : 'uses'} left
                          </span>
                        ) : null}
                      </div>

                      {!isEligible ? (
                        <p className="text-xs font-medium text-status-warning-text tabular-nums">
                          Add {formatIdr(shortfallIdr)} more to unlock this coupon.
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
            })}
          </ul>
        ) : null}
      </div>
    </Modal>
  );
}
