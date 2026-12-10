import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { Pencil, Plus, Power, Search, TicketPercent, Trash2 } from 'lucide-react';
import {
  COUPON_CODE_REGEX,
  formatIdr,
  formatWibDateTime,
  type CategoryDto,
  type CouponConditionRule,
  type CouponConditionTargetType,
  type CouponDiscountType,
  type CouponDto,
  type DeleteCouponResponse,
  type ProductDto,
} from '@starsglu/contracts';
import { apiFetch } from '../../shared/apiClient';
import {
  Button,
  DisabledReasonTooltip,
  EmptyState,
  ErrorBanner,
  Modal,
  Pagination,
  RowActionMenu,
  Skeleton,
  StatusPill,
} from '../../shared/components';
import { paginate } from '../../shared/pagination';
import { AdminShell } from '../../shared/shells';
import { useAuth } from '../auth/useAuth';

const COUPONS_PER_PAGE = 8;

export function AdminCouponsPage() {
  const { user, logout } = useAuth();
  const [coupons, setCoupons] = useState<CouponDto[]>([]);
  const [categories, setCategories] = useState<CategoryDto[]>([]);
  const [products, setProducts] = useState<ProductDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'ACTIVE' | 'PAUSED'>('ALL');
  const [page, setPage] = useState(1);

  const [modalOpen, setModalOpen] = useState(false);
  const [editingCoupon, setEditingCoupon] = useState<CouponDto | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [deleteTarget, setDeleteTarget] = useState<CouponDto | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const [code, setCode] = useState('');
  const [discountType, setDiscountType] = useState<CouponDiscountType>('PERCENT');
  const [discountValue, setDiscountValue] = useState('15');
  const [minSubtotalIdr, setMinSubtotalIdr] = useState('50000');
  const [maxDiscountIdr, setMaxDiscountIdr] = useState('');
  const [maxUses, setMaxUses] = useState('50');
  const [startsAt, setStartsAt] = useState('2026-01-01');
  const [expiresAt, setExpiresAt] = useState('2027-12-31');
  const [isActive, setIsActive] = useState(true);
  const [termsDescription, setTermsDescription] = useState('');
  const [conditions, setConditions] = useState<CouponConditionRule[]>([]);

  const loadCoupons = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [couponsData, catalogData] = await Promise.all([
        apiFetch<CouponDto[]>('/api/v1/admin/coupons'),
        apiFetch<{ categories: CategoryDto[]; products: ProductDto[] }>('/api/v1/admin/products'),
      ]);
      setCoupons(couponsData);
      setCategories(catalogData.categories.filter((c) => c.is_active));
      setProducts(catalogData.products.filter((p) => p.archived_at === null));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load discount coupons.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadCoupons();
  }, [loadCoupons]);

  const filteredCoupons = useMemo(() => {
    const q = search.trim().toLowerCase();
    return coupons.filter((c) => {
      if (statusFilter === 'ACTIVE' && !c.is_active) return false;
      if (statusFilter === 'PAUSED' && c.is_active) return false;
      if (q && !`${c.code} ${c.terms_description ?? ''}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [coupons, search, statusFilter]);
  const pagedCoupons = paginate(filteredCoupons, page, COUPONS_PER_PAGE);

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
    setTermsDescription('');
    setConditions([]);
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
    setTermsDescription(coupon.terms_description ?? '');
    setConditions(Array.isArray(coupon.conditions_json) ? coupon.conditions_json : []);
    setFormError(null);
    setModalOpen(true);
  };

  const handleAddConditionRule = () => {
    const firstCat = categories[0];
    const firstProd = products[0];
    if (firstCat) {
      setConditions((prev) => [
        ...prev,
        {
          target_type: 'CATEGORY',
          target_id: firstCat.id,
          target_label: firstCat.name,
          min_qty: 1,
        },
      ]);
    } else if (firstProd) {
      setConditions((prev) => [
        ...prev,
        {
          target_type: 'PRODUCT',
          target_id: firstProd.id,
          target_label: firstProd.name,
          min_qty: 1,
        },
      ]);
    }
  };

  const handleUpdateConditionRule = (
    idx: number,
    patch: Partial<{ target_type: CouponConditionTargetType; target_id: string; min_qty: number }>,
  ) => {
    setConditions((prev) =>
      prev.map((rule, i) => {
        if (i !== idx) return rule;
        const nextType = patch.target_type ?? rule.target_type;
        let nextTargetId = patch.target_id ?? rule.target_id;
        let nextLabel = rule.target_label;

        if (patch.target_type && patch.target_type !== rule.target_type) {
          if (nextType === 'CATEGORY' && categories[0]) {
            nextTargetId = categories[0].id;
            nextLabel = categories[0].name;
          } else if (nextType === 'PRODUCT' && products[0]) {
            nextTargetId = products[0].id;
            nextLabel = products[0].name;
          }
        } else if (patch.target_id) {
          if (nextType === 'CATEGORY') {
            nextLabel = categories.find((c) => c.id === nextTargetId)?.name ?? nextLabel;
          } else {
            nextLabel = products.find((p) => p.id === nextTargetId)?.name ?? nextLabel;
          }
        }

        return {
          target_type: nextType,
          target_id: nextTargetId,
          target_label: nextLabel,
          min_qty: patch.min_qty ?? rule.min_qty,
        };
      }),
    );
  };

  const handleRemoveConditionRule = (idx: number) => {
    setConditions((prev) => prev.filter((_, i) => i !== idx));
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

  const handleConfirmDeleteCoupon = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      await apiFetch<DeleteCouponResponse>(`/api/v1/admin/coupons/${deleteTarget.id}`, {
        method: 'DELETE',
      });
      setCoupons((prev) => prev.filter((c) => c.id !== deleteTarget.id));
      setDeleteTarget(null);
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : 'Failed to delete coupon.');
    } finally {
      setDeleting(false);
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
        terms_description: termsDescription.trim() || null,
        conditions_json: conditions,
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
          {coupons.length > 0 ? (
            <div className="p-4 border-b border-border-subtle flex flex-wrap items-center justify-between gap-3">
              <div className="relative flex-1 min-w-[220px] max-w-sm">
                <Search
                  className="w-4 h-4 text-text-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  aria-label="Search coupons"
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    setPage(1);
                  }}
                  placeholder="Search coupon code..."
                  className="w-full h-[40px] pl-9 pr-3 rounded-sm bg-surface-subtle border border-border-subtle text-sm text-text-primary"
                />
              </div>
              <select
                aria-label="Filter by coupon status"
                value={statusFilter}
                onChange={(e) => {
                  setStatusFilter(e.target.value as 'ALL' | 'ACTIVE' | 'PAUSED');
                  setPage(1);
                }}
                className="h-[40px] px-3 rounded-sm bg-surface border border-border-strong text-xs font-semibold text-text-primary"
              >
                <option value="ALL">All Statuses</option>
                <option value="ACTIVE">Active</option>
                <option value="PAUSED">Paused</option>
              </select>
            </div>
          ) : null}
          {loading ? (
            <Skeleton variant="table-row" count={5} />
          ) : filteredCoupons.length === 0 && coupons.length > 0 ? (
            <div className="p-6">
              <EmptyState
                title="No coupons match your filters"
                description="Try clearing the search query or status filter."
                icon={<TicketPercent className="w-5 h-5" aria-hidden="true" />}
                actionLabel="Reset Filters"
                onAction={() => {
                  setSearch('');
                  setStatusFilter('ALL');
                  setPage(1);
                }}
              />
            </div>
          ) : coupons.length === 0 ? (
            <div className="p-6">
              <EmptyState
                title="No coupons configured"
                description="Create a percentage or fixed IDR coupon with an available quota cap."
                icon={<TicketPercent className="w-5 h-5" aria-hidden="true" />}
                actionLabel="Create Coupon"
                onAction={openCreateModal}
              />
            </div>
          ) : (
            <>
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
                      Available Quota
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
                  {pagedCoupons.items.map((coupon) => {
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
                        <td className="py-3 px-4 font-semibold text-text-primary tabular-nums">
                          <div>
                            {coupon.discount_type === 'PERCENT'
                              ? `${coupon.discount_value}% OFF`
                              : `${formatIdr(coupon.discount_value)} OFF`}
                            {coupon.max_discount_idr ? (
                              <span className="ml-1.5 text-xs font-normal text-text-muted">
                                (cap {formatIdr(coupon.max_discount_idr)})
                              </span>
                            ) : null}
                          </div>
                          {coupon.terms_description ? (
                            <p className="mt-0.5 text-xs font-normal text-text-secondary">
                              {coupon.terms_description}
                            </p>
                          ) : null}
                          {coupon.conditions_json.length > 0 ? (
                            <div className="mt-1 flex flex-wrap gap-1">
                              {coupon.conditions_json.map((rule) => (
                                <span
                                  key={`${rule.target_type}:${rule.target_id}`}
                                  className="inline-flex items-center rounded-full bg-surface-subtle border border-border-subtle px-2 py-0.5 text-[11px] font-medium text-text-secondary"
                                >
                                  Min {rule.min_qty}× {rule.target_label}
                                </span>
                              ))}
                            </div>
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
                          <StatusPill
                            status={coupon.is_active ? 'ACTIVE' : 'DEACTIVATED'}
                            label={coupon.is_active ? 'Active' : 'Paused'}
                          />
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <RowActionMenu
                            ariaLabel={`Actions for coupon ${coupon.code}`}
                            triggerTestId={`coupon-actions-${coupon.code}`}
                            items={[
                              {
                                id: 'edit',
                                label: 'Edit',
                                icon: <Pencil className="w-3.5 h-3.5" aria-hidden="true" />,
                                testId: `coupon-menu-edit-${coupon.code}`,
                                onClick: () => openEditModal(coupon),
                              },
                              {
                                id: 'toggle',
                                label: coupon.is_active ? 'Deactivate' : 'Activate',
                                icon: <Power className="w-3.5 h-3.5" aria-hidden="true" />,
                                testId: `coupon-menu-toggle-${coupon.code}`,
                                onClick: () => void handleToggleActive(coupon),
                              },
                              {
                                id: 'delete',
                                label: 'Delete',
                                icon: <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />,
                                danger: true,
                                dividerBefore: true,
                                testId: `coupon-menu-delete-${coupon.code}`,
                                onClick: () => {
                                  setDeleteTarget(coupon);
                                  setDeleteError(null);
                                },
                              },
                            ]}
                          />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <Pagination
              name="coupons"
              page={pagedCoupons.page}
              totalPages={pagedCoupons.totalPages}
              total={pagedCoupons.total}
              from={pagedCoupons.from}
              to={pagedCoupons.to}
              onPageChange={setPage}
            />
            </>
          )}
        </section>
      </div>

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editingCoupon ? `Edit Coupon — ${editingCoupon.code}` : 'Create Discount Coupon'}
        description="Coupons apply manually (max 1 per order) before 11% tax with available quota enforcement."
        footer={(() => {
          const normalizedCode = code.trim().toUpperCase();
          const parsedVal = Number.parseInt(discountValue, 10);
          const couponReasons: string[] = [];
          if (!COUPON_CODE_REGEX.test(normalizedCode)) {
            couponReasons.push('Coupon code must be 3–32 uppercase letters, numbers, _ or -');
          }
          if (!Number.isSafeInteger(parsedVal) || parsedVal <= 0) {
            couponReasons.push('Discount value must be a positive integer');
          } else if (discountType === 'PERCENT' && parsedVal > 100) {
            couponReasons.push('Percentage discount cannot exceed 100%');
          }
          if (!startsAt || !expiresAt || expiresAt < startsAt) {
            couponReasons.push('Expiry date must be on or after start date');
          }
          const canSaveCoupon = couponReasons.length === 0;
          return (
            <>
              <Button variant="secondary" onClick={() => setModalOpen(false)} disabled={saving}>
                Cancel
              </Button>
              <DisabledReasonTooltip
                disabled={!canSaveCoupon}
                reasons={couponReasons}
                testId="coupon-save-disabled-tooltip"
              >
                <Button
                  type="submit"
                  form="admin-coupon-form"
                  variant="primary"
                  disabled={!canSaveCoupon}
                  loading={saving}
                >
                  Save Coupon
                </Button>
              </DisabledReasonTooltip>
            </>
          );
        })()}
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
              {code.length > 0 && !COUPON_CODE_REGEX.test(code.trim().toUpperCase()) ? (
                <p className="mt-1 text-[11px] font-medium text-status-danger-text">
                  Use 3–32 uppercase letters, digits, _ or -.
                </p>
              ) : null}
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

            <div className="sm:col-span-2">
              <label htmlFor="coupon-terms" className="block text-xs font-semibold text-text-primary mb-1">
                Terms &amp; Conditions Description
              </label>
              <input
                id="coupon-terms"
                type="text"
                maxLength={300}
                value={termsDescription}
                onChange={(e) => setTermsDescription(e.target.value)}
                placeholder="e.g. Buy min 1 Pastry + 1 Cappuccino Latte for 15% off"
                className="w-full h-[44px] px-3 rounded-sm border border-border-strong text-sm"
              />
            </div>

            <div className="sm:col-span-2 space-y-2.5 rounded-md border border-border-subtle bg-surface-subtle/50 p-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <p className="text-xs font-semibold text-text-primary">
                    Combo Condition Builder (AND Rules)
                  </p>
                  <p className="text-[11px] text-text-muted">
                    Require minimum quantities by Category or Product.
                  </p>
                </div>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={categories.length === 0 && products.length === 0}
                  leftIcon={<Plus className="w-3.5 h-3.5" aria-hidden="true" />}
                  onClick={handleAddConditionRule}
                >
                  Add Rule
                </Button>
              </div>

              {conditions.length === 0 ? (
                <p className="text-xs text-text-muted">No combo item requirements (subtotal rule only).</p>
              ) : (
                <div className="space-y-2">
                  {conditions.map((rule, idx) => (
                    <div
                      key={`${idx}-${rule.target_type}-${rule.target_id}`}
                      data-testid={`coupon-condition-row-${idx}`}
                      className="grid grid-cols-1 sm:grid-cols-[110px_1fr_76px_36px] gap-2 items-center"
                    >
                      <select
                        aria-label={`Rule ${idx + 1} target type`}
                        value={rule.target_type}
                        onChange={(e) =>
                          handleUpdateConditionRule(idx, {
                            target_type: e.target.value as CouponConditionTargetType,
                          })
                        }
                        className="h-9 px-2 rounded-sm border border-border-strong bg-surface text-xs font-semibold text-text-primary"
                      >
                        <option value="CATEGORY">Category</option>
                        <option value="PRODUCT">Product</option>
                      </select>

                      <select
                        aria-label={`Rule ${idx + 1} target item`}
                        value={rule.target_id}
                        onChange={(e) =>
                          handleUpdateConditionRule(idx, { target_id: e.target.value })
                        }
                        className="h-9 px-2 rounded-sm border border-border-strong bg-surface text-xs text-text-primary"
                      >
                        {rule.target_type === 'CATEGORY'
                          ? categories.map((cat) => (
                              <option key={cat.id} value={cat.id}>
                                {cat.name}
                              </option>
                            ))
                          : products.map((prod) => (
                              <option key={prod.id} value={prod.id}>
                                {prod.name}
                              </option>
                            ))}
                      </select>

                      <input
                        type="number"
                        min={1}
                        max={100}
                        aria-label={`Rule ${idx + 1} min qty`}
                        value={rule.min_qty}
                        onChange={(e) =>
                          handleUpdateConditionRule(idx, {
                            min_qty: Math.max(1, Number.parseInt(e.target.value || '1', 10) || 1),
                          })
                        }
                        className="h-9 px-2 rounded-sm border border-border-strong bg-surface text-xs text-center font-semibold tabular-nums"
                      />

                      <button
                        type="button"
                        aria-label={`Remove rule ${idx + 1}`}
                        onClick={() => handleRemoveConditionRule(idx)}
                        className="w-9 h-9 inline-flex items-center justify-center rounded-sm text-status-danger-text hover:bg-status-danger-bg cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" aria-hidden="true" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(deleteTarget)}
        onClose={() => {
          if (!deleting) {
            setDeleteTarget(null);
            setDeleteError(null);
          }
        }}
        title={deleteTarget ? `Delete Coupon — ${deleteTarget.code}` : 'Delete Coupon'}
        description="This permanently removes the coupon from active promotions. Past orders retain their saved discount and coupon code snapshot."
        maxWidthClass="max-w-[440px]"
        footer={
          <>
            <Button
              variant="secondary"
              onClick={() => {
                setDeleteTarget(null);
                setDeleteError(null);
              }}
              disabled={deleting}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              data-testid="confirm-delete-coupon-btn"
              onClick={() => void handleConfirmDeleteCoupon()}
              loading={deleting}
            >
              Delete Coupon
            </Button>
          </>
        }
      >
        <div className="space-y-3 text-sm text-text-secondary">
          {deleteError ? <ErrorBanner message={deleteError} /> : null}
          <p>
            Are you sure you want to delete{' '}
            <strong className="font-mono text-text-primary">{deleteTarget?.code}</strong>? This action
            cannot be undone and will be recorded in the audit log.
          </p>
        </div>
      </Modal>
    </AdminShell>
  );
}
