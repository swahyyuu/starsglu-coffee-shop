import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Pencil, Plus, TicketPercent } from 'lucide-react';
import {
  COUPON_CODE_REGEX,
  formatIdr,
  formatWibDateTime,
  type CouponDiscountType,
  type CouponDto,
} from '@starsglu/contracts';
import { apiFetch } from '../../shared/apiClient';
import { Button, EmptyState, ErrorBanner, Modal, Skeleton, StatusPill } from '../../shared/components';
import { AdminShell } from '../../shared/shells';
import { useAuth } from '../auth/authContext';

export function AdminCouponsPage() {
  const { user, logout } = useAuth();
  const [coupons, setCoupons] = useState<CouponDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [editingCoupon, setEditingCoupon] = useState<CouponDto | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [code, setCode] = useState('');
  const [discountType, setDiscountType] = useState<CouponDiscountType>('PERCENT');
  const [discountValue, setDiscountValue] = useState('15');
  const [minSubtotalIdr, setMinSubtotalIdr] = useState('50000');
  const [maxDiscountIdr, setMaxDiscountIdr] = useState('');
  const [maxUses, setMaxUses] = useState('50');
  const [startsAt, setStartsAt] = useState('2026-01-01');
  const [expiresAt, setExpiresAt] = useState('2027-12-31');
  const [isActive, setIsActive] = useState(true);

  const loadCoupons = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiFetch<CouponDto[]>('/api/v1/admin/coupons');
      setCoupons(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load discount coupons.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadCoupons();
  }, [loadCoupons]);

  const openCreateModal = () => {
    setEditingCoupon(null);
    setCode('');
    setDiscountType('PERCENT');
    setDiscountValue('15');
    setMinSubtotalIdr('50000');
    setMaxDiscountIdr('');
    setMaxUses('50');
    setStartsAt('2026-01-01');
    setExpiresAt('2027-12-31');
    setIsActive(true);
    setFormError(null);
    setModalOpen(true);
  };

  const openEditModal = (coupon: CouponDto) => {
    setEditingCoupon(coupon);
    setCode(coupon.code);
    setDiscountType(coupon.discount_type);
    setDiscountValue(String(coupon.discount_value));
    setMinSubtotalIdr(String(coupon.min_subtotal_idr));
    setMaxDiscountIdr(coupon.max_discount_idr ? String(coupon.max_discount_idr) : '');
    setMaxUses(coupon.max_uses ? String(coupon.max_uses) : '');
    setStartsAt(coupon.starts_at.slice(0, 10));
    setExpiresAt(coupon.expires_at.slice(0, 10));
    setIsActive(coupon.is_active);
    setFormError(null);
    setModalOpen(true);
  };

  const handleToggleActive = async (coupon: CouponDto) => {
    try {
      const updated = await apiFetch<CouponDto>(`/api/v1/admin/coupons/${coupon.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ is_active: !coupon.is_active }),
      });
      setCoupons((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to toggle coupon state.');
    }
  };

  const handleSave = async (event: FormEvent) => {
    event.preventDefault();
    setFormError(null);
    const normalizedCode = code.trim().toUpperCase();
    const parsedVal = Number.parseInt(discountValue, 10);
    const parsedMin = Number.parseInt(minSubtotalIdr || '0', 10);
    const parsedMaxDiscount = maxDiscountIdr.trim()
      ? Number.parseInt(maxDiscountIdr, 10)
      : null;
    const parsedMaxUses = maxUses.trim() ? Number.parseInt(maxUses, 10) : null;

    if (!COUPON_CODE_REGEX.test(normalizedCode)) {
      setFormError('Coupon code must be 3–32 uppercase letters, digits, _ or -.');
      return;
    }
    if (!Number.isSafeInteger(parsedVal) || parsedVal <= 0) {
      setFormError('Discount value must be a positive integer.');
      return;
    }
    if (discountType === 'PERCENT' && parsedVal > 100) {
      setFormError('Percentage discount cannot exceed 100%.');
      return;
    }

    setSaving(true);
    try {
      const body = {
        code: normalizedCode,
        discount_type: discountType,
        discount_value: parsedVal,
        min_subtotal_idr: Number.isSafeInteger(parsedMin) && parsedMin >= 0 ? parsedMin : 0,
        max_discount_idr: parsedMaxDiscount,
        max_uses: parsedMaxUses,
        starts_at: `${startsAt}T00:00:00Z`,
        expires_at: `${expiresAt}T23:59:59Z`,
        is_active: isActive,
      };
      if (editingCoupon) {
        await apiFetch<CouponDto>(`/api/v1/admin/coupons/${editingCoupon.id}`, {
          method: 'PUT',
          body: JSON.stringify(body),
        });
      } else {
        await apiFetch<CouponDto>('/api/v1/admin/coupons', {
          method: 'POST',
          body: JSON.stringify(body),
        });
      }
      await loadCoupons();
      setModalOpen(false);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to save coupon.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <AdminShell
      pageTitle="Discount Coupons"
      staffName={user?.full_name ?? user?.username ?? 'Admin'}
      staffRole={user?.role}
      onLogout={() => void logout()}
      headerActions={
        <Button
          variant="primary"
          size="sm"
          leftIcon={<Plus className="w-4 h-4" aria-hidden="true" />}
          onClick={openCreateModal}
        >
          Create Coupon
        </Button>
      }
    >
      <div className="space-y-5">
        {error ? <ErrorBanner message={error} onRetry={() => void loadCoupons()} /> : null}

        <section className="rounded-lg bg-surface border border-border-subtle overflow-hidden">
          {loading ? (
            <Skeleton variant="table-row" count={5} />
          ) : coupons.length === 0 ? (
            <div className="p-6">
              <EmptyState
                title="No coupons configured"
                description="Create a percentage or fixed IDR coupon with an atomic global usage cap."
                icon={<TicketPercent className="w-5 h-5" aria-hidden="true" />}
                actionLabel="Create Coupon"
                onAction={openCreateModal}
              />
            </div>
          ) : (
            <div className="overflow-x-auto" tabIndex={0}>
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-surface-subtle border-b border-border-subtle text-[12px] font-semibold uppercase tracking-wide text-text-muted">
                    <th scope="col" className="py-3 px-4">
                      Code
                    </th>
                    <th scope="col" className="py-3 px-4">
                      Discount Rule
                    </th>
                    <th scope="col" className="py-3 px-4 text-right">
                      Min Subtotal
                    </th>
                    <th scope="col" className="py-3 px-4">
                      Atomic Quota
                    </th>
                    <th scope="col" className="py-3 px-4">
                      Expires (WIB)
                    </th>
                    <th scope="col" className="py-3 px-4">
                      Status
                    </th>
                    <th scope="col" className="py-3 px-4 text-right">
                      Actions
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border-subtle text-sm">
                  {coupons.map((coupon) => {
                    const pct =
                      coupon.max_uses && coupon.max_uses > 0
                        ? Math.min(100, Math.round((coupon.used_count / coupon.max_uses) * 100))
                        : 0;
                    return (
                      <tr key={coupon.id} className="h-[60px] hover:bg-surface-subtle/35">
                        <td className="py-3 px-4">
                          <span className="inline-flex items-center rounded-sm bg-vivid-cyan-100 border border-status-info-border px-2.5 py-1 font-mono text-xs font-bold text-text-primary">
                            {coupon.code}
                          </span>
                        </td>
                        <td className="py-3 px-4 font-semibold text-text-primary tabular-nums whitespace-nowrap">
                          {coupon.discount_type === 'PERCENT'
                            ? `${coupon.discount_value}% OFF`
                            : `${formatIdr(coupon.discount_value)} OFF`}
                          {coupon.max_discount_idr ? (
                            <span className="ml-1.5 text-xs font-normal text-text-muted">
                              (cap {formatIdr(coupon.max_discount_idr)})
                            </span>
                          ) : null}
                        </td>
                        <td className="py-3 px-4 text-right text-text-secondary tabular-nums whitespace-nowrap">
                          {formatIdr(coupon.min_subtotal_idr)}
                        </td>
                        <td className="py-3 px-4 min-w-[160px]">
                          <div className="space-y-1">
                            <div className="flex items-center justify-between text-xs tabular-nums">
                              <span className="font-semibold text-text-primary">
                                {coupon.used_count} / {coupon.max_uses ?? '∞'}
                              </span>
                              {coupon.max_uses ? (
                                <span className="text-text-muted">{pct}%</span>
                              ) : null}
                            </div>
                            {coupon.max_uses ? (
                              <div className="h-1.5 w-full rounded-full bg-surface-subtle overflow-hidden">
                                <div
                                  className="h-full rounded-full bg-storm-green transition-all duration-150"
                                  style={{ width: `${pct}%` }}
                                />
                              </div>
                            ) : null}
                          </div>
                        </td>
                        <td className="py-3 px-4 text-xs text-text-secondary tabular-nums whitespace-nowrap">
                          {formatWibDateTime(coupon.expires_at)}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          <div className="flex items-center gap-2">
                            <StatusPill
                              status={coupon.is_active ? 'ACTIVE' : 'DEACTIVATED'}
                              label={coupon.is_active ? 'Active' : 'Paused'}
                            />
                            <button
                              type="button"
                              onClick={() => void handleToggleActive(coupon)}
                              className="text-xs font-semibold text-accent-text hover:underline cursor-pointer"
                            >
                              {coupon.is_active ? 'Pause' : 'Enable'}
                            </button>
                          </div>
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <Button
                            variant="ghost"
                            size="sm"
                            leftIcon={<Pencil className="w-3.5 h-3.5" aria-hidden="true" />}
                            onClick={() => openEditModal(coupon)}
                          >
                            Edit
                          </Button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editingCoupon ? `Edit Coupon — ${editingCoupon.code}` : 'Create Discount Coupon'}
        description="Coupons apply manually (max 1 per order) before 11% tax with atomic quota enforcement."
        footer={
          <>
            <Button variant="secondary" onClick={() => setModalOpen(false)} disabled={saving}>
              Cancel
            </Button>
            <Button type="submit" form="admin-coupon-form" variant="primary" loading={saving}>
              Save Coupon
            </Button>
          </>
        }
      >
        <form id="admin-coupon-form" onSubmit={(e) => void handleSave(e)} className="space-y-4">
          {formError ? <ErrorBanner message={formError} /> : null}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div className="sm:col-span-2">
              <label htmlFor="coupon-code" className="block text-xs font-semibold text-text-primary mb-1">
                Coupon Code
              </label>
              <input
                id="coupon-code"
                type="text"
                value={code}
                onChange={(e) => setCode(e.target.value.toUpperCase())}
                placeholder="e.g. STARS20"
                className="w-full h-[44px] px-3 rounded-sm border border-border-strong font-mono text-sm uppercase"
              />
            </div>

            <div>
              <label htmlFor="coupon-type" className="block text-xs font-semibold text-text-primary mb-1">
                Discount Type
              </label>
              <select
                id="coupon-type"
                value={discountType}
                onChange={(e) => setDiscountType(e.target.value as CouponDiscountType)}
                className="w-full h-[44px] px-3 rounded-sm border border-border-strong bg-surface text-sm"
              >
                <option value="PERCENT">Percentage (%)</option>
                <option value="FIXED">Fixed Amount (IDR)</option>
              </select>
            </div>

            <div>
              <label htmlFor="coupon-val" className="block text-xs font-semibold text-text-primary mb-1">
                Discount Value
              </label>
              <input
                id="coupon-val"
                type="number"
                min={1}
                value={discountValue}
                onChange={(e) => setDiscountValue(e.target.value)}
                className="w-full h-[44px] px-3 rounded-sm border border-border-strong text-sm tabular-nums"
              />
            </div>

            <div>
              <label htmlFor="coupon-min" className="block text-xs font-semibold text-text-primary mb-1">
                Min Subtotal (IDR)
              </label>
              <input
                id="coupon-min"
                type="number"
                min={0}
                step={1000}
                value={minSubtotalIdr}
                onChange={(e) => setMinSubtotalIdr(e.target.value)}
                className="w-full h-[44px] px-3 rounded-sm border border-border-strong text-sm tabular-nums"
              />
            </div>

            <div>
              <label htmlFor="coupon-max-uses" className="block text-xs font-semibold text-text-primary mb-1">
                Max Global Uses
              </label>
              <input
                id="coupon-max-uses"
                type="number"
                min={1}
                value={maxUses}
                onChange={(e) => setMaxUses(e.target.value)}
                placeholder="Blank = unlimited"
                className="w-full h-[44px] px-3 rounded-sm border border-border-strong text-sm tabular-nums"
              />
            </div>

            <div>
              <label htmlFor="coupon-max-disc" className="block text-xs font-semibold text-text-primary mb-1">
                Max Discount Cap (IDR)
              </label>
              <input
                id="coupon-max-disc"
                type="number"
                min={1000}
                step={1000}
                value={maxDiscountIdr}
                onChange={(e) => setMaxDiscountIdr(e.target.value)}
                placeholder="Optional"
                className="w-full h-[44px] px-3 rounded-sm border border-border-strong text-sm tabular-nums"
              />
            </div>

            <div className="flex items-end pb-2">
              <label className="inline-flex items-center gap-2 text-xs font-semibold text-text-primary cursor-pointer">
                <input
                  type="checkbox"
                  checked={isActive}
                  onChange={(e) => setIsActive(e.target.checked)}
                  className="w-4 h-4 accent-[var(--color-storm-green)]"
                />
                <span>Coupon is Active</span>
              </label>
            </div>

            <div>
              <label htmlFor="coupon-starts" className="block text-xs font-semibold text-text-primary mb-1">
                Valid From
              </label>
              <input
                id="coupon-starts"
                type="date"
                value={startsAt}
                onChange={(e) => setStartsAt(e.target.value)}
                className="w-full h-[44px] px-3 rounded-sm border border-border-strong text-sm tabular-nums"
              />
            </div>

            <div>
              <label htmlFor="coupon-expires" className="block text-xs font-semibold text-text-primary mb-1">
                Expires On
              </label>
              <input
                id="coupon-expires"
                type="date"
                value={expiresAt}
                onChange={(e) => setExpiresAt(e.target.value)}
                className="w-full h-[44px] px-3 rounded-sm border border-border-strong text-sm tabular-nums"
              />
            </div>
          </div>
        </form>
      </Modal>
    </AdminShell>
  );
}
