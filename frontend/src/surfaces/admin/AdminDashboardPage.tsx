import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowUpRight,
  Coffee,
  Coins,
  PackageCheck,
  ReceiptText,
  TrendingUp,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  formatIdr,
  formatWibDateTime,
  type DashboardRange,
  type DashboardResponse,
  type StoreSettingsDto,
} from '@starsglu/contracts';
import { apiFetch } from '../../shared/apiClient';
import { Button, ErrorBanner, Skeleton, StatusPill } from '../../shared/components';
import { formatDestination, isTableDestination } from '../../shared/destination';
import { AdminShell } from '../../shared/shells';
import { useAuth } from '../auth/authContext';

const CHART_PALETTE = ['#0F282F', '#007A7C', '#4A5D63', '#02EFF0', '#8D999D'];

const RANGE_OPTIONS: readonly { value: DashboardRange; label: string }[] = [
  { value: '7d', label: '7 Days' },
  { value: '30d', label: '30 Days' },
  { value: '12m', label: '12 Months' },
];

function formatCompactIdrAxis(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1_000) return `${Math.round(value / 1_000)}K`;
  return String(value);
}

interface BarTooltipPayloadItem {
  name?: string;
  value?: number;
  payload?: {
    date_wib: string;
    total_revenue_idr: number;
    rounding_nominal_idr: number;
  };
}

function RevenueTooltip({
  active,
  payload,
}: {
  active?: boolean;
  payload?: BarTooltipPayloadItem[];
}) {
  if (!active || !payload || payload.length === 0) return null;
  const point = payload[0]?.payload;
  if (!point) return null;

  return (
    <div className="rounded-md bg-elevated border border-border-subtle shadow-[var(--shadow-modal)] px-3 py-2.5 text-xs space-y-1">
      <p className="font-mono font-semibold text-text-primary tabular-nums">{point.date_wib} (WIB)</p>
      <div className="flex items-center justify-between gap-4">
        <span className="text-text-secondary">Net Shop Revenue</span>
        <span className="font-semibold text-text-primary tabular-nums">
          {formatIdr(point.total_revenue_idr)}
        </span>
      </div>
      <div className="flex items-center justify-between gap-4">
        <span className="text-accent-text font-medium">Rounding Nominal</span>
        <span className="font-semibold text-accent-text tabular-nums">
          {formatIdr(point.rounding_nominal_idr)}
        </span>
      </div>
    </div>
  );
}

export function AdminDashboardPage() {
  const { user, logout } = useAuth();
  const [range, setRange] = useState<DashboardRange>('30d');
  const [data, setData] = useState<DashboardResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [serviceChargeInput, setServiceChargeInput] = useState('2000');
  const [savingServiceCharge, setSavingServiceCharge] = useState(false);
  const [serviceChargeFeedback, setServiceChargeFeedback] = useState<string | null>(null);

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<DashboardResponse>(`/api/v1/admin/dashboard?range=${range}`);
      setData(res);
      setServiceChargeInput(String(res.service_charge_idr));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load dashboard analytics.');
    } finally {
      setLoading(false);
    }
  }, [range]);

  const handleSaveServiceCharge = async () => {
    const parsed = Number.parseInt(serviceChargeInput, 10);
    if (!Number.isSafeInteger(parsed) || parsed < 0) {
      setError('Service charge must be a non-negative integer IDR.');
      return;
    }
    setSavingServiceCharge(true);
    setServiceChargeFeedback(null);
    setError(null);
    try {
      const updated = await apiFetch<StoreSettingsDto>('/api/v1/admin/settings', {
        method: 'PUT',
        body: JSON.stringify({ service_charge_idr: parsed }),
      });
      setServiceChargeInput(String(updated.service_charge_idr));
      setData((prev) =>
        prev ? { ...prev, service_charge_idr: updated.service_charge_idr } : prev,
      );
      setServiceChargeFeedback(`Saved Service Charge: ${formatIdr(updated.service_charge_idr)}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update service charge.');
    } finally {
      setSavingServiceCharge(false);
    }
  };

  useEffect(() => {
    void loadDashboard();
  }, [loadDashboard]);

  const categoryChartData = useMemo(() => {
    if (!data) return [];
    const total = data.revenue_by_category.reduce((sum, c) => sum + c.amount_idr, 0);
    return data.revenue_by_category.map((item) => ({
      ...item,
      sharePct: total > 0 ? Math.round((item.amount_idr / total) * 100) : 0,
    }));
  }, [data]);

  const rangeToolbar = (
    <div
      role="group"
      aria-label="Dashboard timeframe"
      className="inline-flex items-center rounded-md bg-surface-subtle p-1 border border-border-subtle"
    >
      {RANGE_OPTIONS.map((opt) => {
        const active = range === opt.value;
        return (
          <button
            key={opt.value}
            type="button"
            onClick={() => setRange(opt.value)}
            aria-pressed={active}
            className={[
              'min-h-[34px] px-3 rounded-sm text-xs font-semibold transition-colors duration-150 cursor-pointer',
              active
                ? 'bg-storm-green text-text-inverse'
                : 'text-text-secondary hover:text-text-primary',
            ].join(' ')}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );

  return (
    <AdminShell
      pageTitle="Dashboard Overview"
      headerActions={rangeToolbar}
      staffName={user?.full_name ?? user?.username ?? 'Admin'}
      staffRole={user?.role}
      onLogout={() => void logout()}
    >
      <div className="space-y-5">
        {error ? <ErrorBanner message={error} onRetry={() => void loadDashboard()} /> : null}

        {/* 4-Card KPI Strip (Summary.jpg layout + Document.jpg Brand Gradient Highlight Card) */}
        {loading || !data ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <Skeleton variant="kpi" count={4} />
          </div>
        ) : (
          <section aria-label="Key store performance indicators" className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <article
              data-testid="kpi-total-revenue"
              className="min-h-[104px] rounded-md bg-surface border border-border-subtle p-4 flex flex-col justify-between"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-text-secondary">
                  Net Shop Revenue
                </span>
                <span className="w-8 h-8 rounded-full bg-surface-subtle text-storm-green flex items-center justify-center">
                  <TrendingUp className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />
                </span>
              </div>
              <div>
                <p className="kpi-value font-display text-[26px] font-bold tracking-tight text-text-primary leading-tight">
                  {formatIdr(data.net_shop_revenue_idr)}
                </p>
                <p className="mt-1 text-xs text-text-muted tabular-nums">
                  Excl. {formatIdr(data.total_tax_11_idr)} 11% PB1 Tax Payable
                </p>
              </div>
            </article>

            <article
              data-testid="kpi-rounding-nominal"
              className="min-h-[104px] rounded-md bg-gradient-brand-card text-text-inverse p-4 flex flex-col justify-between border border-storm-green"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-vivid-cyan-200">
                  Rounding Nominal (Dibuletin)
                </span>
                <span className="w-8 h-8 rounded-full bg-vivid-cyan text-text-on-cyan flex items-center justify-center">
                  <Coins className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />
                </span>
              </div>
              <div>
                <p className="kpi-value font-display text-[26px] font-bold tracking-tight text-white leading-tight">
                  {formatIdr(data.total_rounding_nominal_idr)}
                </p>
                <p className="mt-1 text-xs text-vivid-cyan-100">Standalone Cash Rp 500 surplus</p>
              </div>
            </article>

            <article
              data-testid="kpi-total-products"
              className="min-h-[104px] rounded-md bg-surface border border-border-subtle p-4 flex flex-col justify-between"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-text-secondary">Total Products</span>
                <span className="w-8 h-8 rounded-full bg-surface-subtle text-storm-green flex items-center justify-center">
                  <Coffee className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />
                </span>
              </div>
              <div>
                <p className="kpi-value font-display text-[26px] font-bold tracking-tight text-text-primary leading-tight">
                  {data.total_products}
                </p>
                <p className="mt-1 text-xs text-text-muted">Active non-archived menu items</p>
              </div>
            </article>

            <article
              data-testid="kpi-completed-orders"
              className="min-h-[104px] rounded-md bg-surface border border-border-subtle p-4 flex flex-col justify-between"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-text-secondary">Completed Orders</span>
                <span className="w-8 h-8 rounded-full bg-vivid-cyan-100 text-accent-text flex items-center justify-center">
                  <PackageCheck className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />
                </span>
              </div>
              <div>
                <p className="kpi-value font-display text-[26px] font-bold tracking-tight text-text-primary leading-tight">
                  {data.all_time_completed_orders}
                </p>
                <p className="mt-1 text-xs text-text-muted">All-time paid &amp; settled orders</p>
              </div>
            </article>
          </section>
        )}

        {/* Store Service Charge Setting + Separated PB1 Tax Summary Strip */}
        {loading || !data ? (
          <div
            className="min-h-[76px] rounded-lg bg-surface border border-border-subtle p-4 animate-pulse"
            aria-hidden="true"
          />
        ) : (
          <section
            data-testid="service-charge-setting-card"
            aria-label="Store Service Charge and Tax Payable"
            className="min-h-[76px] rounded-lg bg-surface border border-border-subtle p-4 flex flex-wrap items-center justify-between gap-4"
          >
            <div className="flex flex-wrap items-center gap-4 text-xs tabular-nums">
              <div>
                <p className="font-semibold text-text-secondary">Government Tax Payable (11% PB1)</p>
                <p
                  data-testid="dashboard-tax-payable"
                  className="font-display text-base font-bold text-text-primary"
                >
                  {formatIdr(data.total_tax_11_idr)}
                </p>
              </div>
              <div className="h-7 w-px bg-border-subtle hidden sm:block" aria-hidden="true" />
              <div>
                <p className="font-semibold text-text-secondary">Service Charge Collected</p>
                <p className="font-display text-base font-bold text-text-primary">
                  {formatIdr(data.total_service_charge_idr)}
                </p>
              </div>
              <div className="h-7 w-px bg-border-subtle hidden sm:block" aria-hidden="true" />
              <div>
                <p className="font-semibold text-text-secondary">Gross Collected (Drawer)</p>
                <p className="font-display text-base font-bold text-text-primary">
                  {formatIdr(data.gross_collected_idr)}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <label
                htmlFor="dashboard-service-charge-input"
                className="text-xs font-semibold text-text-primary"
              >
                Service Charge (IDR)
              </label>
              <input
                id="dashboard-service-charge-input"
                type="number"
                min={0}
                step={500}
                value={serviceChargeInput}
                onChange={(e) => {
                  setServiceChargeInput(e.target.value);
                  setServiceChargeFeedback(null);
                }}
                className="h-9 w-28 px-2.5 rounded-sm border border-border-strong bg-surface font-mono text-xs font-semibold text-text-primary tabular-nums"
              />
              <Button
                variant="primary"
                size="sm"
                loading={savingServiceCharge}
                onClick={() => void handleSaveServiceCharge()}
              >
                Save Service Charge
              </Button>
              {serviceChargeFeedback ? (
                <span
                  data-testid="service-charge-feedback"
                  className="text-xs font-semibold text-status-success-text tabular-nums"
                >
                  {serviceChargeFeedback}
                </span>
              ) : null}
            </div>
          </section>
        )}

        {/* Charts Row: Sales Revenue Bar Chart + Category Breakdown Donut & Table */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <section className="lg:col-span-7 rounded-lg bg-surface border border-border-subtle p-5">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
              <div>
                <h2 className="font-display text-base font-semibold text-text-primary">
                  Sales Revenue (WIB)
                </h2>
                <p className="text-xs text-text-secondary">
                  Daily settled revenue and Cash Dibuletin rounding surplus
                </p>
              </div>
              <div className="flex items-center gap-4 text-xs text-text-secondary">
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-full bg-storm-green" aria-hidden="true" />
                  <span>Net Shop Revenue</span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-full bg-accent-text" aria-hidden="true" />
                  <span>Rounding Nominal</span>
                </span>
              </div>
            </div>

            {loading || !data ? (
              <Skeleton variant="chart" />
            ) : (
              <div data-testid="sales-revenue-chart" className="h-[300px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={data.revenue_series}
                    margin={{ top: 10, right: 12, left: 4, bottom: 4 }}
                  >
                    <CartesianGrid stroke="#E2E8EA" strokeDasharray="3 3" vertical={false} />
                    <XAxis
                      dataKey="date_wib"
                      tick={{ fill: '#5D7075', fontSize: 11 }}
                      tickFormatter={(val: string) => val.slice(5)}
                      axisLine={{ stroke: '#E2E8EA' }}
                      tickLine={false}
                    />
                    <YAxis
                      tick={{ fill: '#5D7075', fontSize: 11 }}
                      tickFormatter={formatCompactIdrAxis}
                      axisLine={false}
                      tickLine={false}
                      width={48}
                    />
                    <Tooltip content={<RevenueTooltip />} cursor={{ fill: '#EEF2F3' }} />
                    <Bar
                      dataKey="total_revenue_idr"
                      name="Total Revenue"
                      fill="#0F282F"
                      radius={[6, 6, 0, 0]}
                      maxBarSize={36}
                    />
                    <Bar
                      dataKey="rounding_nominal_idr"
                      name="Rounding Nominal"
                      fill="#007A7C"
                      radius={[4, 4, 0, 0]}
                      maxBarSize={18}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </section>

          <section
            data-testid="dashboard-revenue-by-category"
            className="lg:col-span-5 rounded-lg bg-surface border border-border-subtle p-5 flex flex-col justify-between"
          >
            <div className="flex items-center justify-between gap-2 mb-3">
              <h2 className="font-display text-base font-semibold text-text-primary">
                Revenue by Category
              </h2>
              <Link
                to="/admin/sales"
                className="inline-flex items-center gap-1 text-xs font-semibold text-accent-text hover:underline"
              >
                <span>Sales Report</span>
                <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
              </Link>
            </div>

            {loading || !data ? (
              <Skeleton variant="chart" />
            ) : (
              <div className="space-y-4">
                <div data-testid="category-mix-chart" className="h-[180px] w-full relative">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={categoryChartData}
                        dataKey="amount_idr"
                        nameKey="category_name"
                        cx="50%"
                        cy="50%"
                        innerRadius={52}
                        outerRadius={78}
                        paddingAngle={2}
                      >
                        {categoryChartData.map((entry, idx) => (
                          <Cell
                            key={entry.category_name}
                            fill={
                              entry.category_name === 'Rounding Nominal'
                                ? '#02EFF0'
                                : CHART_PALETTE[idx % CHART_PALETTE.length]
                            }
                            stroke="#FFFFFF"
                            strokeWidth={2}
                          />
                        ))}
                      </Pie>
                      <Tooltip
                        formatter={(val) => formatIdr(Number(val ?? 0))}
                        contentStyle={{
                          backgroundColor: '#FFFFFF',
                          borderColor: '#E2E8EA',
                          borderRadius: '8px',
                          fontSize: '12px',
                        }}
                      />
                    </PieChart>
                  </ResponsiveContainer>
                </div>

                <div className="divide-y divide-border-subtle border-t border-border-subtle">
                  {categoryChartData.map((cat, idx) => {
                    const isRounding = cat.category_name === 'Rounding Nominal';
                    return (
                      <div
                        key={cat.category_name}
                        className={`py-2.5 flex items-center justify-between gap-2 text-sm ${
                          isRounding ? 'bg-vivid-cyan-100/70 px-2.5 rounded-sm' : ''
                        }`}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className="w-2.5 h-2.5 rounded-full shrink-0"
                            style={{
                              backgroundColor: isRounding
                                ? '#02EFF0'
                                : CHART_PALETTE[idx % CHART_PALETTE.length],
                              border: isRounding ? '1px solid #0F282F' : undefined,
                            }}
                            aria-hidden="true"
                          />
                          <span
                            className={`truncate ${
                              isRounding
                                ? 'font-semibold text-text-primary'
                                : 'font-medium text-text-primary'
                            }`}
                          >
                            {cat.category_name}
                          </span>
                        </div>
                        <div className="flex items-center gap-3 shrink-0 tabular-nums">
                          <span className="font-semibold text-text-primary">
                            {formatIdr(cat.amount_idr)}
                          </span>
                          <span className="w-10 text-right text-xs text-text-muted">
                            {cat.sharePct}%
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </section>
        </div>

        {/* Bottom Row: Recent Orders Feed + Top 5 Product Sales Table */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <section className="lg:col-span-5 rounded-lg bg-surface border border-border-subtle p-5">
            <div className="flex items-center justify-between gap-2 mb-3">
              <h2 className="font-display text-base font-semibold text-text-primary">
                Recent Orders
              </h2>
              <Link
                to="/admin/orders"
                className="inline-flex items-center gap-1 text-xs font-semibold text-accent-text hover:underline"
              >
                <span>See All</span>
                <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
              </Link>
            </div>

            {loading || !data ? (
              <Skeleton variant="table-row" count={5} />
            ) : (
              <ul className="divide-y divide-border-subtle">
                {data.recent_orders.slice(0, 6).map((order) => (
                  <li key={order.id} className="py-3 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="w-9 h-9 rounded-md bg-surface-subtle text-storm-green flex items-center justify-center shrink-0">
                        <ReceiptText className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />
                      </span>
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-text-primary truncate">
                          {order.customer_name}{' '}
                          <span className="font-mono text-xs font-medium text-text-secondary">
                            · {order.receipt_lookup_code ?? order.slip_code}
                          </span>
                        </p>
                        <p className="text-xs text-text-muted tabular-nums">
                          {isTableDestination(order.table_code) ? 'Table ' : ''}
                          {formatDestination(order.table_code)} ·{' '}
                          {formatWibDateTime(order.created_at)}
                        </p>
                      </div>
                    </div>
                    <div className="flex flex-col items-end gap-1 shrink-0">
                      <StatusPill status={order.order_status} />
                      <span className="text-xs font-semibold text-text-primary tabular-nums">
                        {formatIdr(order.final_total_idr)}
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="lg:col-span-7 rounded-lg bg-surface border border-border-subtle p-5">
            <div className="flex items-center justify-between gap-2 mb-3">
              <h2 className="font-display text-base font-semibold text-text-primary">
                Top 5 Product Sales
              </h2>
              <Link
                to="/admin/products"
                className="inline-flex items-center gap-1 text-xs font-semibold text-accent-text hover:underline"
              >
                <span>Manage Catalog</span>
                <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
              </Link>
            </div>

            {loading || !data ? (
              <Skeleton variant="table-row" count={5} />
            ) : (
              <div className="overflow-x-auto" tabIndex={0}>
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-border-subtle bg-surface-subtle text-[12px] font-semibold uppercase tracking-wide text-text-muted">
                      <th scope="col" className="py-2.5 px-3 rounded-l-sm">
                        Product
                      </th>
                      <th scope="col" className="py-2.5 px-3 text-right">
                        Units Sold
                      </th>
                      <th scope="col" className="py-2.5 px-3 text-right rounded-r-sm">
                        Gross Sales
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border-subtle text-sm">
                    {data.top_products.map((prod, index) => (
                      <tr key={prod.product_id} className="h-[52px] hover:bg-surface-subtle/40">
                        <td className="px-3 font-medium text-text-primary">
                          <span className="inline-flex items-center gap-2">
                            <span className="w-6 h-6 rounded-full bg-surface-subtle text-xs font-semibold text-text-secondary inline-flex items-center justify-center tabular-nums">
                              {index + 1}
                            </span>
                            <span>{prod.product_name}</span>
                          </span>
                        </td>
                        <td className="px-3 text-right text-text-secondary tabular-nums">
                          {prod.units_sold}
                        </td>
                        <td className="px-3 text-right font-semibold text-text-primary tabular-nums">
                          {formatIdr(prod.revenue_idr)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      </div>
    </AdminShell>
  );
}
