import { useCallback, useEffect, useState } from 'react';
import { Coins, Download, FileText, Landmark, ReceiptText, Settings2 } from 'lucide-react';
import {
  formatIdr,
  formatWibDateTime,
  type SalesExportLogDto,
  type SalesPeriod,
  type SalesSummaryResponse,
  type StoreSettingsDto,
} from '@starsglu/contracts';
import { apiFetch, apiFetchBlob } from '../../shared/apiClient';
import { Button, EmptyState, ErrorBanner, Skeleton, StatusPill } from '../../shared/components';
import { AdminShell } from '../../shared/shells';
import { useAuth } from '../auth/authContext';

const PERIOD_TABS: readonly { value: SalesPeriod; label: string }[] = [
  { value: 'TODAY', label: 'Today' },
  { value: 'WEEKLY', label: 'Weekly' },
  { value: 'MONTHLY', label: 'Monthly' },
];

export function AdminSalesPage() {
  const { user, logout } = useAuth();
  const [period, setPeriod] = useState<SalesPeriod>('TODAY');
  const [paymentMethod, setPaymentMethod] = useState<'ALL' | 'QR' | 'CASH'>('ALL');
  const [couponCode, setCouponCode] = useState('');

  const [summary, setSummary] = useState<SalesSummaryResponse | null>(null);
  const [exportHistory, setExportHistory] = useState<SalesExportLogDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [serviceChargeInput, setServiceChargeInput] = useState('2000');
  const [savingSetting, setSavingSetting] = useState(false);
  const [settingSavedMsg, setSettingSavedMsg] = useState<string | null>(null);

  const loadSalesAndHistory = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ period });
      if (paymentMethod !== 'ALL') params.set('payment_method', paymentMethod);
      if (couponCode.trim()) params.set('coupon_code', couponCode.trim().toUpperCase());

      const [salesRes, historyRes, settingsRes] = await Promise.all([
        apiFetch<SalesSummaryResponse>(`/api/v1/admin/sales?${params.toString()}`),
        apiFetch<SalesExportLogDto[]>('/api/v1/admin/sales/export-history'),
        apiFetch<StoreSettingsDto>('/api/v1/admin/settings'),
      ]);
      setSummary(salesRes);
      setExportHistory(historyRes);
      setServiceChargeInput(String(settingsRes.service_charge_idr));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load sales summary.');
    } finally {
      setLoading(false);
    }
  }, [period, paymentMethod, couponCode]);

  const handleSaveServiceCharge = async () => {
    const parsed = Number.parseInt(serviceChargeInput, 10);
    if (!Number.isSafeInteger(parsed) || parsed < 0) {
      setError('Service charge must be a non-negative integer IDR.');
      return;
    }
    setSavingSetting(true);
    setSettingSavedMsg(null);
    setError(null);
    try {
      const updated = await apiFetch<StoreSettingsDto>('/api/v1/admin/settings', {
        method: 'PUT',
        body: JSON.stringify({ service_charge_idr: parsed }),
      });
      setServiceChargeInput(String(updated.service_charge_idr));
      setSettingSavedMsg(`Active Service Charge updated to ${formatIdr(updated.service_charge_idr)}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update service charge.');
    } finally {
      setSavingSetting(false);
    }
  };

  useEffect(() => {
    void loadSalesAndHistory();
  }, [loadSalesAndHistory]);

  const handleExportPdf = async () => {
    setExporting(true);
    setError(null);
    try {
      const blob = await apiFetchBlob('/api/v1/admin/sales/export-pdf', {
        method: 'POST',
        body: JSON.stringify({
          period,
          payment_method: paymentMethod,
          ...(couponCode.trim() ? { coupon_code: couponCode.trim().toUpperCase() } : {}),
        }),
      });

      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `starsglu-sales-${period.toLowerCase()}.pdf`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);

      const historyRes = await apiFetch<SalesExportLogDto[]>('/api/v1/admin/sales/export-history');
      setExportHistory(historyRes);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to export sales PDF.');
    } finally {
      setExporting(false);
    }
  };

  return (
    <AdminShell
      pageTitle="Sales Summary & PDF Reporting"
      staffName={user?.full_name ?? user?.username ?? 'Admin'}
      staffRole={user?.role}
      onLogout={() => void logout()}
      headerActions={
        <Button
          variant="highlight"
          size="sm"
          loading={exporting}
          leftIcon={<Download className="w-4 h-4" aria-hidden="true" />}
          onClick={() => void handleExportPdf()}
        >
          Export PDF Report
        </Button>
      }
    >
      <div className="space-y-5">
        {error ? <ErrorBanner message={error} onRetry={() => void loadSalesAndHistory()} /> : null}

        {/* Period & Filter Bar */}
        <section className="rounded-lg bg-surface border border-border-subtle p-4 flex flex-wrap items-center justify-between gap-3">
          <div
            role="group"
            aria-label="Sales reporting period"
            className="inline-flex items-center rounded-md bg-surface-subtle p-1 border border-border-subtle"
          >
            {PERIOD_TABS.map((tab) => {
              const active = period === tab.value;
              return (
                <button
                  key={tab.value}
                  type="button"
                  onClick={() => setPeriod(tab.value)}
                  aria-pressed={active}
                  className={[
                    'min-h-[36px] px-4 rounded-sm text-xs font-semibold transition-colors duration-150 cursor-pointer',
                    active
                      ? 'bg-storm-green text-text-inverse'
                      : 'text-text-secondary hover:text-text-primary',
                  ].join(' ')}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <select
              aria-label="Filter sales by payment method"
              value={paymentMethod}
              onChange={(e) => setPaymentMethod(e.target.value as 'ALL' | 'QR' | 'CASH')}
              className="h-[40px] px-3 rounded-sm bg-surface border border-border-strong text-xs font-semibold text-text-primary"
            >
              <option value="ALL">All Payment Methods</option>
              <option value="QR">QRIS Only</option>
              <option value="CASH">Cash Only</option>
            </select>

            <input
              type="text"
              aria-label="Filter by coupon code"
              value={couponCode}
              onChange={(e) => setCouponCode(e.target.value.toUpperCase())}
              placeholder="Coupon code (e.g. STARS20)"
              className="h-[40px] w-44 px-3 rounded-sm bg-surface-subtle border border-border-subtle font-mono text-xs uppercase text-text-primary"
            />
          </div>
        </section>

        {/* Financial KPIs */}
        {loading || !summary ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <Skeleton variant="kpi" count={4} />
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <article className="min-h-[104px] rounded-md bg-surface border border-border-subtle p-4 flex flex-col justify-between">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-text-secondary">Net Product Sales</span>
                <ReceiptText className="w-4 h-4 text-text-muted" aria-hidden="true" />
              </div>
              <div>
                <p className="font-display text-2xl font-bold text-text-primary tabular-nums">
                  {formatIdr(summary.net_product_sales_idr)}
                </p>
                <p className="mt-1 text-xs text-text-muted tabular-nums">
                  Gross {formatIdr(summary.gross_subtotal_idr)} − Disc {formatIdr(summary.total_discount_idr)}
                </p>
              </div>
            </article>

            <article className="min-h-[104px] rounded-md bg-surface border border-border-subtle p-4 flex flex-col justify-between">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-text-secondary">
                  Service Charge Revenue
                </span>
                <Settings2 className="w-4 h-4 text-text-muted" aria-hidden="true" />
              </div>
              <div>
                <p
                  data-testid="sales-service-charge-kpi"
                  className="font-display text-2xl font-bold text-text-primary tabular-nums"
                >
                  {formatIdr(summary.total_service_charge_idr)}
                </p>
                <p className="mt-1 text-xs text-text-muted tabular-nums">
                  Across {summary.invoice_count} immutable invoice(s)
                </p>
              </div>
            </article>

            <article
              data-testid="sales-rounding-kpi"
              className="min-h-[104px] rounded-md bg-gradient-brand-card text-text-inverse p-4 flex flex-col justify-between border border-storm-green"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-vivid-cyan-200">
                  Rounding Nominal (Dibuletin)
                </span>
                <Coins className="w-4 h-4 text-vivid-cyan" aria-hidden="true" />
              </div>
              <div>
                <p className="font-display text-2xl font-bold text-white tabular-nums">
                  {formatIdr(summary.total_rounding_nominal_idr)}
                </p>
                <p className="mt-1 text-xs text-vivid-cyan-100">Standalone Cash Rp 500 surplus</p>
              </div>
            </article>

            <article
              data-testid="sales-total-revenue-kpi"
              className="min-h-[104px] rounded-md bg-surface border border-storm-green p-4 flex flex-col justify-between"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-text-primary">Net Shop Revenue</span>
                <span className="rounded-full bg-vivid-cyan px-2 py-0.5 text-[11px] font-bold text-text-on-cyan">
                  {summary.period}
                </span>
              </div>
              <div>
                <p className="font-display text-2xl font-bold text-text-primary tabular-nums">
                  {formatIdr(summary.net_shop_revenue_idr)}
                </p>
                <p className="mt-1 text-xs text-text-muted tabular-nums">
                  WIB {summary.date_from_wib} → {summary.date_to_wib} (excl. 11% PB1)
                </p>
              </div>
            </article>
          </div>
        )}

        {/* Separated Government Tax Payable (11% PB1) + Service Charge Store Setting */}
        {!loading && summary ? (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <section
              data-testid="sales-tax-payable-card"
              className="lg:col-span-7 rounded-lg bg-surface border border-border-subtle p-4 flex flex-wrap items-center justify-between gap-4"
            >
              <div className="flex items-center gap-3">
                <span className="w-9 h-9 rounded-full bg-surface-subtle text-storm-green flex items-center justify-center shrink-0">
                  <Landmark className="w-4 h-4" aria-hidden="true" />
                </span>
                <div>
                  <h2 className="text-xs font-semibold uppercase tracking-wide text-text-secondary">
                    Government Tax Payable (11% PB1)
                  </h2>
                  <p className="text-xs text-text-muted">
                    Tracked separately from Net Shop Revenue · 11% on (Net Sales + Service Charge)
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-5 tabular-nums">
                <div className="text-right">
                  <p className="text-[11px] font-medium text-text-muted">PB1 Payable</p>
                  <p
                    data-testid="sales-tax-payable-value"
                    className="font-display text-xl font-bold text-text-primary"
                  >
                    {formatIdr(summary.total_tax_11_idr)}
                  </p>
                </div>
                <div className="text-right border-l border-border-subtle pl-5">
                  <p className="text-[11px] font-medium text-text-muted">Gross Collected (Drawer)</p>
                  <p
                    data-testid="sales-gross-collected-value"
                    className="font-display text-xl font-bold text-text-primary"
                  >
                    {formatIdr(summary.gross_collected_idr)}
                  </p>
                </div>
              </div>
            </section>

            <section
              data-testid="sales-service-charge-setting"
              className="lg:col-span-5 rounded-lg bg-surface border border-border-subtle p-4 flex flex-wrap items-center justify-between gap-3"
            >
              <div>
                <label
                  htmlFor="sales-service-charge-input"
                  className="block text-xs font-semibold text-text-primary"
                >
                  Store Service Charge (IDR)
                </label>
                <p className="text-[11px] text-text-muted">
                  Applied automatically to all new orders
                </p>
              </div>
              <div className="flex items-center gap-2">
                <input
                  id="sales-service-charge-input"
                  type="number"
                  min={0}
                  step={500}
                  value={serviceChargeInput}
                  onChange={(e) => {
                    setServiceChargeInput(e.target.value);
                    setSettingSavedMsg(null);
                  }}
                  className="h-9 w-28 px-2.5 rounded-sm border border-border-strong bg-surface font-mono text-xs font-semibold text-text-primary tabular-nums"
                />
                <Button
                  variant="primary"
                  size="sm"
                  loading={savingSetting}
                  onClick={() => void handleSaveServiceCharge()}
                >
                  Save
                </Button>
              </div>
              {settingSavedMsg ? (
                <p className="w-full text-xs font-semibold text-status-success-text tabular-nums">
                  {settingSavedMsg}
                </p>
              ) : null}
            </section>
          </div>
        ) : null}

        {/* Revenue Category Summary + Payment Split */}
        {loading || !summary ? (
          <Skeleton variant="table-row" count={4} />
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <section
              data-testid="sales-category-breakdown"
              className="lg:col-span-7 rounded-lg bg-surface border border-border-subtle p-5 space-y-3"
            >
              <div className="flex items-center justify-between">
                <h2 className="font-display text-base font-semibold text-text-primary">
                  Revenue Category Summary
                </h2>
                <span className="text-xs text-text-muted tabular-nums">
                  Net Sales + Service Charge + Rounding Nominal (Excl. 11% PB1)
                </span>
              </div>

              <div className="overflow-x-auto" tabIndex={0}>
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-surface-subtle border-b border-border-subtle text-[12px] font-semibold uppercase tracking-wide text-text-muted">
                      <th scope="col" className="py-2.5 px-3">
                        Category
                      </th>
                      <th scope="col" className="py-2.5 px-3 text-right">
                        Amount (IDR)
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border-subtle text-sm">
                    {summary.revenue_by_category.map((row) => {
                      const isRounding = row.category_name === 'Rounding Nominal';
                      return (
                        <tr
                          key={row.category_name}
                          className={`h-[48px] ${isRounding ? 'bg-vivid-cyan-100/70' : ''}`}
                        >
                          <td className="px-3 font-medium text-text-primary">
                            {isRounding ? (
                              <span className="inline-flex items-center gap-2 font-semibold">
                                <span>Rounding Nominal</span>
                                <span className="rounded-full bg-vivid-cyan border border-storm-green px-2 py-0.5 text-[11px] font-bold text-text-on-cyan">
                                  Dibuletin
                                </span>
                              </span>
                            ) : (
                              row.category_name
                            )}
                          </td>
                          <td className="px-3 text-right font-semibold text-text-primary tabular-nums">
                            {formatIdr(row.amount_idr)}
                          </td>
                        </tr>
                      );
                    })}
                    <tr className="h-[48px]">
                      <td className="px-3 font-medium text-text-secondary">
                        Discounts Applied
                      </td>
                      <td className="px-3 text-right font-semibold text-status-danger-text tabular-nums">
                        -{formatIdr(summary.total_discount_idr)}
                      </td>
                    </tr>
                  </tbody>
                  <tfoot>
                    <tr className="border-t-2 border-storm-green bg-surface-subtle/60 h-[52px]">
                      <th scope="row" className="px-3 text-sm font-bold text-text-primary">
                        Net Shop Revenue (Excl. 11% PB1 Tax)
                      </th>
                      <td className="px-3 text-right text-base font-bold text-text-primary tabular-nums">
                        {formatIdr(summary.net_shop_revenue_idr)}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </section>

            <section className="lg:col-span-5 rounded-lg bg-surface border border-border-subtle p-5 space-y-4">
              <h2 className="font-display text-base font-semibold text-text-primary">
                Payment Channel Split
              </h2>
              <div className="space-y-3">
                <div className="rounded-md border border-border-subtle p-3.5 flex items-center justify-between">
                  <div>
                    <p className="text-xs font-semibold text-text-secondary">Static QRIS (QR)</p>
                    <p className="text-[11px] text-text-muted">Exact Rupiah settlement</p>
                  </div>
                  <p className="font-display text-lg font-bold text-text-primary tabular-nums">
                    {formatIdr(summary.payment_split.qr_total_idr)}
                  </p>
                </div>

                <div className="rounded-md border border-border-subtle p-3.5 flex items-center justify-between">
                  <div>
                    <p className="text-xs font-semibold text-text-secondary">Cash Counter</p>
                    <p className="text-[11px] text-text-muted">
                      Includes {formatIdr(summary.total_rounding_nominal_idr)} Dibuletin rounding
                    </p>
                  </div>
                  <p className="font-display text-lg font-bold text-text-primary tabular-nums">
                    {formatIdr(summary.payment_split.cash_total_idr)}
                  </p>
                </div>
              </div>
            </section>
          </div>
        )}

        {/* PDF Export Audit History */}
        <section
          data-testid="pdf-export-history-table"
          className="rounded-lg bg-surface border border-border-subtle overflow-hidden"
        >
          <div className="px-5 py-4 border-b border-border-subtle flex items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-base font-semibold text-text-primary">
                PDF Export History
              </h2>
              <p className="text-xs text-text-secondary">
                Immutable sales_report_export_logs recording every report download
              </p>
            </div>
            <FileText className="w-4 h-4 text-text-muted" aria-hidden="true" />
          </div>

          {exportHistory.length === 0 ? (
            <div className="p-6">
              <EmptyState
                title="No PDF exports recorded yet"
                description="Click Export PDF Report above to download a report and log an audit entry."
                icon={<FileText className="w-5 h-5" aria-hidden="true" />}
              />
            </div>
          ) : (
            <div className="overflow-x-auto" tabIndex={0}>
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-surface-subtle border-b border-border-subtle text-[12px] font-semibold uppercase tracking-wide text-text-muted">
                    <th scope="col" className="py-3 px-4">
                      Exported At (WIB)
                    </th>
                    <th scope="col" className="py-3 px-4">
                      Actor
                    </th>
                    <th scope="col" className="py-3 px-4">
                      Period
                    </th>
                    <th scope="col" className="py-3 px-4 text-right">
                      Invoices
                    </th>
                    <th scope="col" className="py-3 px-4 text-right">
                      Rounding Nominal
                    </th>
                    <th scope="col" className="py-3 px-4 text-right">
                      Total Revenue
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border-subtle text-sm tabular-nums">
                  {exportHistory.map((log) => (
                    <tr key={log.id} className="h-[52px]">
                      <td className="py-3 px-4 text-xs text-text-secondary whitespace-nowrap">
                        {formatWibDateTime(log.exported_at)}
                      </td>
                      <td className="py-3 px-4 font-semibold text-text-primary">
                        {log.actor_username ?? 'admin'}
                      </td>
                      <td className="py-3 px-4">
                        <StatusPill status="IN_PROGRESS" label={log.period} />
                      </td>
                      <td className="py-3 px-4 text-right text-text-secondary">
                        {log.invoice_count}
                      </td>
                      <td className="py-3 px-4 text-right font-medium text-accent-text">
                        {formatIdr(log.total_rounding_nominal_idr)}
                      </td>
                      <td className="py-3 px-4 text-right font-semibold text-text-primary">
                        {formatIdr(log.total_revenue_idr)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </AdminShell>
  );
}
