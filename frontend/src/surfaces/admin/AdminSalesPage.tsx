import { useCallback, useEffect, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Coins,
  Download,
  FileSpreadsheet,
  FileText,
  Landmark,
  ReceiptText,
  Settings2,
} from 'lucide-react';
import {
  formatIdr,
  formatWibDateKey,
  formatWibDateTime,
  type AuditDateMode,
  type PaginatedSalesExportHistoryResponse,
  type SalesExportFormat,
  type SalesPeriod,
  type SalesSummaryResponse,
  type StoreSettingsDto,
} from '@starsglu/contracts';
import { apiFetch, apiFetchBlob } from '../../shared/apiClient';
import { Button, EmptyState, ErrorBanner, Modal, Skeleton, StatusPill } from '../../shared/components';
import { AdminShell } from '../../shared/shells';
import { useAuth } from '../auth/useAuth';

const PERIOD_TABS: readonly { value: SalesPeriod; label: string }[] = [
  { value: 'TODAY', label: 'Today' },
  { value: 'WEEKLY', label: 'Weekly' },
  { value: 'MONTHLY', label: 'Monthly' },
];

function getTodayWibIso(): string {
  const key = formatWibDateKey(new Date());
  return `${key.slice(0, 4)}-${key.slice(4, 6)}-${key.slice(6, 8)}`;
}

export function AdminSalesPage() {
  const { user, logout } = useAuth();
  const isDeveloper = user?.role === 'DEVELOPER';
  const [period, setPeriod] = useState<SalesPeriod>('TODAY');
  const [paymentMethod, setPaymentMethod] = useState<'ALL' | 'QR' | 'CASH'>('ALL');

  const [summary, setSummary] = useState<SalesSummaryResponse | null>(null);
  const [historyData, setHistoryData] = useState<PaginatedSalesExportHistoryResponse | null>(null);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyDateMode, setHistoryDateMode] = useState<AuditDateMode>('ALL');
  const [historySpecificDate, setHistorySpecificDate] = useState<string>(() => getTodayWibIso());
  const [historyDateFrom, setHistoryDateFrom] = useState<string>(() => getTodayWibIso());
  const [historyDateTo, setHistoryDateTo] = useState<string>(() => getTodayWibIso());
  const [historyPage, setHistoryPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Item #2: exact integer Service Charge input + double confirmation modal
  const [currentServiceChargeIdr, setCurrentServiceChargeIdr] = useState<number>(2000);
  const [serviceChargeInput, setServiceChargeInput] = useState('2000');
  const [pendingServiceCharge, setPendingServiceCharge] = useState<number | null>(null);
  const [serviceChargeValidationError, setServiceChargeValidationError] = useState<string | null>(null);
  const [savingSetting, setSavingSetting] = useState(false);
  const [settingSavedMsg, setSettingSavedMsg] = useState<string | null>(null);

  // Items #6 & #14: Export Report configuration modal (Specific Date vs Date Range, PDF vs Excel .xlsx)
  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [exportDateMode, setExportDateMode] = useState<'SPECIFIC_DATE' | 'DATE_RANGE'>('SPECIFIC_DATE');
  const [exportSpecificDate, setExportSpecificDate] = useState<string>(() => getTodayWibIso());
  const [exportDateFrom, setExportDateFrom] = useState<string>(() => getTodayWibIso());
  const [exportDateTo, setExportDateTo] = useState<string>(() => getTodayWibIso());
  const [exportFormat, setExportFormat] = useState<SalesExportFormat>('PDF');
  const [exportModalError, setExportModalError] = useState<string | null>(null);

  const loadSalesSummary = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ period });
      if (paymentMethod !== 'ALL') params.set('payment_method', paymentMethod);

      const [salesRes, settingsRes] = await Promise.all([
        apiFetch<SalesSummaryResponse>(`/api/v1/admin/sales?${params.toString()}`),
        apiFetch<StoreSettingsDto>('/api/v1/admin/settings'),
      ]);
      setSummary(salesRes);
      setCurrentServiceChargeIdr(settingsRes.service_charge_idr);
      setServiceChargeInput(String(settingsRes.service_charge_idr));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load sales summary.');
    } finally {
      setLoading(false);
    }
  }, [period, paymentMethod]);

  const loadExportHistory = useCallback(async () => {
    if (!isDeveloper) {
      setHistoryData(null);
      return;
    }
    setHistoryLoading(true);
    try {
      const params = new URLSearchParams({
        date_mode: historyDateMode,
        page: String(historyPage),
        page_size: '10',
      });
      if (historyDateMode === 'SPECIFIC_DATE') {
        params.set('specific_date', historySpecificDate);
      } else if (historyDateMode === 'DATE_RANGE') {
        params.set('date_from', historyDateFrom);
        params.set('date_to', historyDateTo);
      }
      const res = await apiFetch<PaginatedSalesExportHistoryResponse>(
        `/api/v1/admin/sales/export-history?${params.toString()}`,
      );
      setHistoryData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load sales export history.');
    } finally {
      setHistoryLoading(false);
    }
  }, [
    isDeveloper,
    historyDateMode,
    historySpecificDate,
    historyDateFrom,
    historyDateTo,
    historyPage,
  ]);

  const handleRequestSaveServiceCharge = () => {
    setServiceChargeValidationError(null);
    const trimmed = serviceChargeInput.trim();
    if (!/^\d+$/.test(trimmed)) {
      setServiceChargeValidationError('Service charge must be a non-negative integer IDR.');
      return;
    }
    const parsed = Number.parseInt(trimmed, 10);
    if (!Number.isSafeInteger(parsed) || parsed < 0) {
      setServiceChargeValidationError('Service charge must be a non-negative integer IDR.');
      return;
    }
    setPendingServiceCharge(parsed);
  };

  const handleConfirmSaveServiceCharge = async () => {
    if (pendingServiceCharge === null) return;
    setSavingSetting(true);
    setSettingSavedMsg(null);
    setError(null);
    try {
      const updated = await apiFetch<StoreSettingsDto>('/api/v1/admin/settings', {
        method: 'PUT',
        body: JSON.stringify({ service_charge_idr: pendingServiceCharge }),
      });
      setCurrentServiceChargeIdr(updated.service_charge_idr);
      setServiceChargeInput(String(updated.service_charge_idr));
      setPendingServiceCharge(null);
      setSettingSavedMsg(`Active Service Charge updated to ${formatIdr(updated.service_charge_idr)}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update service charge.');
    } finally {
      setSavingSetting(false);
    }
  };

  useEffect(() => {
    void loadSalesSummary();
  }, [loadSalesSummary]);

  useEffect(() => {
    void loadExportHistory();
  }, [loadExportHistory]);

  const openExportModal = () => {
    const today = getTodayWibIso();
    setExportModalError(null);
    if (summary) {
      setExportSpecificDate(summary.date_to_wib || today);
      setExportDateFrom(summary.date_from_wib || today);
      setExportDateTo(summary.date_to_wib || today);
      setExportDateMode(summary.period === 'TODAY' ? 'SPECIFIC_DATE' : 'DATE_RANGE');
    }
    setExportModalOpen(true);
  };

  const handleConfirmExport = async () => {
    setExportModalError(null);
    if (exportDateMode === 'SPECIFIC_DATE') {
      if (!exportSpecificDate) {
        setExportModalError('Please choose a specific WIB date.');
        return;
      }
    } else {
      if (!exportDateFrom || !exportDateTo) {
        setExportModalError('Please select both From Date and To Date.');
        return;
      }
      if (exportDateFrom > exportDateTo) {
        setExportModalError('From Date must be on or before To Date.');
        return;
      }
    }

    setExporting(true);
    setError(null);
    try {
      const payload =
        exportDateMode === 'SPECIFIC_DATE'
          ? {
              format: exportFormat,
              date_mode: 'SPECIFIC_DATE',
              specific_date: exportSpecificDate,
              payment_method: paymentMethod,
            }
          : {
              format: exportFormat,
              date_mode: 'DATE_RANGE',
              date_from: exportDateFrom,
              date_to: exportDateTo,
              payment_method: paymentMethod,
            };

      const blob = await apiFetchBlob('/api/v1/admin/sales/export', {
        method: 'POST',
        body: JSON.stringify(payload),
      });

      const ext = exportFormat === 'XLSX' ? 'xlsx' : 'pdf';
      const rangeSlug =
        exportDateMode === 'SPECIFIC_DATE'
          ? exportSpecificDate
          : `${exportDateFrom}-to-${exportDateTo}`;
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `starsglu-sales-${rangeSlug}.${ext}`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);

      if (isDeveloper) {
        await loadExportHistory();
      }
      setExportModalOpen(false);
    } catch (err) {
      setExportModalError(err instanceof Error ? err.message : 'Failed to export sales report.');
    } finally {
      setExporting(false);
    }
  };

  return (
    <AdminShell
      pageTitle="Sales Summary & Reporting"
      staffName={user?.full_name ?? user?.username ?? 'Admin'}
      staffRole={user?.role}
      onLogout={() => void logout()}
      headerActions={
        <Button
          variant="highlight"
          size="sm"
          leftIcon={<Download className="w-4 h-4" aria-hidden="true" />}
          onClick={openExportModal}
        >
          Export Report
        </Button>
      }
    >
      <div className="space-y-5">
        {error ? <ErrorBanner message={error} onRetry={() => void loadSalesSummary()} /> : null}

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
          </div>
        </section>

        {/* Financial KPIs (5 standalone cards separating Net Shop Revenue and 11% PB1 Tax Collected) */}
        {loading || !summary ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-4">
            <Skeleton variant="kpi" count={5} />
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-4">
            <article className="min-h-[104px] rounded-md bg-gradient-brand-card text-text-inverse p-4 flex flex-col justify-between border border-storm-green">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-vivid-cyan-200">Net Product Sales</span>
                <span className="w-8 h-8 rounded-full bg-vivid-cyan text-text-on-cyan flex items-center justify-center">
                  <ReceiptText className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />
                </span>
              </div>
              <div>
                <p className="font-display text-2xl font-bold text-white tabular-nums">
                  {formatIdr(summary.net_product_sales_idr)}
                </p>
                <p className="mt-1 text-xs text-vivid-cyan-100 tabular-nums">
                  Gross {formatIdr(summary.gross_subtotal_idr)} − Disc {formatIdr(summary.total_discount_idr)}
                </p>
              </div>
            </article>

            <article className="min-h-[104px] rounded-md bg-gradient-brand-card text-text-inverse p-4 flex flex-col justify-between border border-storm-green">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-vivid-cyan-200">
                  Service Charge Revenue
                </span>
                <span className="w-8 h-8 rounded-full bg-vivid-cyan text-text-on-cyan flex items-center justify-center">
                  <Settings2 className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />
                </span>
              </div>
              <div>
                <p
                  data-testid="sales-service-charge-kpi"
                  className="font-display text-2xl font-bold text-white tabular-nums"
                >
                  {formatIdr(summary.total_service_charge_idr)}
                </p>
                <p className="mt-1 text-xs text-vivid-cyan-100 tabular-nums">
                  Across {summary.invoice_count} immutable invoice(s)
                </p>
              </div>
            </article>

            <article
              data-testid="sales-rounding-kpi"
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
                <p className="font-display text-2xl font-bold text-white tabular-nums">
                  {formatIdr(summary.total_rounding_nominal_idr)}
                </p>
                <p className="mt-1 text-xs text-vivid-cyan-100">Standalone Cash Rp 500 surplus</p>
              </div>
            </article>

            <article
              data-testid="sales-total-revenue-kpi"
              className="min-h-[104px] rounded-md bg-gradient-brand-card text-text-inverse p-4 flex flex-col justify-between border border-storm-green"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-vivid-cyan-200">Net Shop Revenue</span>
                <span className="rounded-full bg-vivid-cyan px-2 py-0.5 text-[11px] font-bold text-text-on-cyan">
                  {summary.period}
                </span>
              </div>
              <div>
                <p className="font-display text-2xl font-bold text-white tabular-nums">
                  {formatIdr(summary.net_shop_revenue_idr)}
                </p>
                <p className="mt-1 text-xs text-vivid-cyan-100 tabular-nums">
                  WIB {summary.date_from_wib} → {summary.date_to_wib} (excl. 11% PB1)
                </p>
              </div>
            </article>

            <article
              data-testid="sales-tax-payable-card"
              className="min-h-[104px] rounded-md bg-status-warning-bg border-2 border-status-warning-border p-4 flex flex-col justify-between"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-status-warning-text">
                  11% PB1 Tax Collected
                </span>
                <span className="w-8 h-8 rounded-full bg-surface text-status-warning-text border border-status-warning-border flex items-center justify-center">
                  <Landmark className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />
                </span>
              </div>
              <div>
                <p
                  data-testid="sales-tax-payable-value"
                  className="font-display text-2xl font-bold text-text-primary tabular-nums"
                >
                  {formatIdr(summary.total_tax_11_idr)}
                </p>
                <p className="mt-1 text-xs text-status-warning-text tabular-nums">
                  Government Tax Payable (11% PB1)
                </p>
              </div>
            </article>
          </div>
        )}

        {/* Drawer Gross Collected Summary + Store Service Charge Setting */}
        {!loading && summary ? (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <section className="lg:col-span-6 rounded-lg bg-surface border border-border-subtle p-4 flex flex-wrap items-center justify-between gap-4">
              <div>
                <h2 className="text-xs font-semibold uppercase tracking-wide text-text-secondary">
                  Drawer Cash &amp; QRIS Reconciliation
                </h2>
                <p className="text-xs text-text-muted">
                  Net Shop Revenue ({formatIdr(summary.net_shop_revenue_idr)}) + 11% PB1 Tax ({formatIdr(summary.total_tax_11_idr)})
                </p>
              </div>
              <div className="text-right tabular-nums">
                <p className="text-[11px] font-medium text-text-muted">Gross Collected (Drawer)</p>
                <p
                  data-testid="sales-gross-collected-value"
                  className="font-display text-xl font-bold text-text-primary"
                >
                  {formatIdr(summary.gross_collected_idr)}
                </p>
              </div>
            </section>

            <section
              data-testid="sales-service-charge-setting"
              className="lg:col-span-6 rounded-lg bg-surface border border-border-subtle p-4 flex flex-wrap items-center justify-between gap-3"
            >
              <div>
                <label
                  htmlFor="sales-service-charge-input"
                  className="block text-xs font-semibold text-text-primary"
                >
                  Store Service Charge (IDR)
                </label>
                <p className="text-[11px] text-text-muted">
                  Exact integer IDR applied to new orders · Current: {formatIdr(currentServiceChargeIdr)}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <input
                  id="sales-service-charge-input"
                  type="number"
                  min={0}
                  step={1}
                  value={serviceChargeInput}
                  onChange={(e) => {
                    setServiceChargeInput(e.target.value);
                    setSettingSavedMsg(null);
                    setServiceChargeValidationError(null);
                  }}
                  className="h-9 w-28 px-2.5 rounded-sm border border-border-strong bg-surface font-mono text-xs font-semibold text-text-primary tabular-nums"
                />
                <Button
                  variant="primary"
                  size="sm"
                  loading={savingSetting}
                  onClick={handleRequestSaveServiceCharge}
                >
                  Save
                </Button>
              </div>
              {serviceChargeValidationError ? (
                <p role="alert" className="w-full text-xs font-semibold text-status-danger-text">
                  {serviceChargeValidationError}
                </p>
              ) : null}
              {settingSavedMsg ? (
                <p
                  data-testid="sales-service-charge-feedback"
                  className="w-full text-xs font-semibold text-status-success-text tabular-nums"
                >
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

        {/* Developer-Only Report Export Audit History */}
        {isDeveloper ? (
          <section
            data-testid="pdf-export-history-table"
            className="rounded-lg bg-surface border border-border-subtle overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-border-subtle flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-base font-semibold text-text-primary">
                  Sales History Audit
                </h2>
                <p className="text-xs text-text-secondary">
                  Developer-only immutable audit ledger tracking every PDF and Excel (.xlsx) sales export
                </p>
              </div>
              <FileText className="w-4 h-4 text-text-muted" aria-hidden="true" />
            </div>

            <div className="px-5 py-3 border-b border-border-subtle bg-surface-subtle/50 flex flex-wrap items-end gap-3">
              <div className="inline-flex rounded-sm border border-border-strong bg-surface p-0.5">
                {(['ALL', 'SPECIFIC_DATE', 'DATE_RANGE'] as const).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    data-testid={`sales-audit-mode-${mode}`}
                    onClick={() => {
                      setHistoryDateMode(mode);
                      setHistoryPage(1);
                    }}
                    className={`px-3 py-1.5 text-xs font-semibold rounded-sm transition-colors cursor-pointer ${
                      historyDateMode === mode
                        ? 'bg-storm-green text-text-inverse'
                        : 'text-text-secondary hover:bg-surface-subtle'
                    }`}
                  >
                    {mode === 'ALL'
                      ? 'All'
                      : mode === 'SPECIFIC_DATE'
                        ? 'Specific Date'
                        : 'From Date – To Date'}
                  </button>
                ))}
              </div>

              {historyDateMode === 'SPECIFIC_DATE' ? (
                <div>
                  <label htmlFor="sales-audit-specific-date" className="block text-[11px] font-semibold text-text-muted mb-1">
                    Date (WIB)
                  </label>
                  <input
                    id="sales-audit-specific-date"
                    data-testid="sales-audit-specific-date"
                    type="date"
                    value={historySpecificDate}
                    onChange={(e) => {
                      setHistorySpecificDate(e.target.value);
                      setHistoryPage(1);
                    }}
                    className="h-9 px-2.5 rounded-sm border border-border-strong bg-surface text-xs text-text-primary tabular-nums"
                  />
                </div>
              ) : null}

              {historyDateMode === 'DATE_RANGE' ? (
                <>
                  <div>
                    <label htmlFor="sales-audit-from-date" className="block text-[11px] font-semibold text-text-muted mb-1">
                      From Date (WIB)
                    </label>
                    <input
                      id="sales-audit-from-date"
                      data-testid="sales-audit-from-date"
                      type="date"
                      value={historyDateFrom}
                      onChange={(e) => {
                        setHistoryDateFrom(e.target.value);
                        setHistoryPage(1);
                      }}
                      className="h-9 px-2.5 rounded-sm border border-border-strong bg-surface text-xs text-text-primary tabular-nums"
                    />
                  </div>
                  <div>
                    <label htmlFor="sales-audit-to-date" className="block text-[11px] font-semibold text-text-muted mb-1">
                      To Date (WIB)
                    </label>
                    <input
                      id="sales-audit-to-date"
                      data-testid="sales-audit-to-date"
                      type="date"
                      value={historyDateTo}
                      onChange={(e) => {
                        setHistoryDateTo(e.target.value);
                        setHistoryPage(1);
                      }}
                      className="h-9 px-2.5 rounded-sm border border-border-strong bg-surface text-xs text-text-primary tabular-nums"
                    />
                  </div>
                </>
              ) : null}
            </div>

            {historyLoading ? (
              <div className="p-4">
                <Skeleton variant="table-row" count={3} />
              </div>
            ) : !historyData || historyData.items.length === 0 ? (
              <div className="p-6">
                <EmptyState
                  title="No matching sales export records"
                  description="Try adjusting the date filter or export a sales report above."
                  icon={<FileText className="w-5 h-5" aria-hidden="true" />}
                />
              </div>
            ) : (
              <>
                <div className="overflow-x-auto" tabIndex={0}>
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="bg-surface-subtle border-b border-border-subtle text-[12px] font-semibold uppercase tracking-wide text-text-muted">
                        <th scope="col" className="py-3 px-4">
                          Exported At (WIB)
                        </th>
                        <th scope="col" className="py-3 px-4">
                          Full Name
                        </th>
                        <th scope="col" className="py-3 px-4">
                          Actor
                        </th>
                        <th scope="col" className="py-3 px-4">
                          Format &amp; Date Scope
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
                      {historyData.items.map((log) => {
                        const snap = log.filter_snapshot_json ?? {};
                        const fmt = typeof snap.format === 'string' ? snap.format : 'PDF';
                        const fromWib = typeof snap.date_from_wib === 'string' ? snap.date_from_wib : null;
                        const toWib = typeof snap.date_to_wib === 'string' ? snap.date_to_wib : null;
                        const scopeLabel =
                          fromWib && toWib
                            ? fromWib === toWib
                              ? `${fmt} · ${fromWib}`
                              : `${fmt} · ${fromWib} → ${toWib}`
                            : `${fmt} · ${log.period}`;
                        return (
                          <tr key={log.id} className="h-[52px]">
                            <td className="py-3 px-4 text-xs text-text-secondary whitespace-nowrap">
                              {formatWibDateTime(log.exported_at)}
                            </td>
                            <td className="py-3 px-4 font-semibold text-text-primary whitespace-nowrap">
                              {log.actor_full_name || log.actor_username || '—'}
                            </td>
                            <td className="py-3 px-4 font-mono text-xs text-text-secondary whitespace-nowrap">
                              {log.actor_username ? `@${log.actor_username}` : '—'}
                            </td>
                            <td className="py-3 px-4">
                              <StatusPill status="IN_PROGRESS" label={scopeLabel} />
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
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                <div
                  data-testid="sales-audit-pagination"
                  className="px-5 py-3 border-t border-border-subtle bg-surface-subtle/40 flex flex-wrap items-center justify-between gap-2 text-xs text-text-secondary tabular-nums"
                >
                  <span>
                    Page {historyData.page} of {historyData.total_pages} ({historyData.total} total)
                  </span>
                  <div className="flex items-center gap-2">
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={historyData.page <= 1}
                      leftIcon={<ChevronLeft className="w-3.5 h-3.5" aria-hidden="true" />}
                      onClick={() => setHistoryPage((p) => Math.max(1, p - 1))}
                    >
                      Previous
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={historyData.page >= historyData.total_pages}
                      rightIcon={<ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />}
                      onClick={() => setHistoryPage((p) => Math.min(historyData.total_pages, p + 1))}
                    >
                      Next
                    </Button>
                  </div>
                </div>
              </>
            )}
          </section>
        ) : null}
      </div>

      {/* Double Confirmation Modal for Service Charge Update (Item #2) */}
      <Modal
        open={pendingServiceCharge !== null}
        onClose={() => setPendingServiceCharge(null)}
        title="Confirm Service Charge Update"
        description="Review the current vs. proposed Store Service Charge before updating."
        maxWidthClass="max-w-[440px]"
        footer={
          <>
            <Button
              variant="secondary"
              onClick={() => setPendingServiceCharge(null)}
              disabled={savingSetting}
            >
              Cancel
            </Button>
            <Button
              variant="primary"
              loading={savingSetting}
              onClick={() => void handleConfirmSaveServiceCharge()}
            >
              Confirm Update
            </Button>
          </>
        }
      >
        {pendingServiceCharge !== null ? (
          <div data-testid="confirm-service-charge-modal" className="space-y-3 text-sm">
            <div className="rounded-md bg-surface-subtle border border-border-subtle p-3.5 space-y-2 tabular-nums">
              <div className="flex items-center justify-between">
                <span className="text-text-secondary">Current Service Charge</span>
                <span className="font-mono font-semibold text-text-primary">
                  {formatIdr(currentServiceChargeIdr)}
                </span>
              </div>
              <div className="flex items-center justify-between border-t border-border-subtle pt-2">
                <span className="font-semibold text-text-primary">Proposed Service Charge</span>
                <span className="font-mono font-bold text-accent-text">
                  {formatIdr(pendingServiceCharge)}
                </span>
              </div>
            </div>
            <p className="text-xs text-text-secondary">
              This new exact IDR amount applies immediately to all future customer and walk-in orders.
              Existing paid invoices remain immutable.
            </p>
          </div>
        ) : null}
      </Modal>

      {/* Date-Filtered PDF / Excel Export Configuration Modal (Items #6, #11, #14) */}
      <Modal
        open={exportModalOpen}
        onClose={() => setExportModalOpen(false)}
        title="Export Sales Report"
        description="Choose a specific WIB date or date range and select PDF or Excel (.xlsx) format."
        maxWidthClass="max-w-[480px]"
        footer={
          <>
            <Button
              variant="secondary"
              onClick={() => setExportModalOpen(false)}
              disabled={exporting}
            >
              Cancel
            </Button>
            <Button
              variant="highlight"
              loading={exporting}
              leftIcon={<Download className="w-4 h-4" aria-hidden="true" />}
              onClick={() => void handleConfirmExport()}
            >
              Download {exportFormat === 'XLSX' ? 'Excel (.xlsx)' : 'PDF (.pdf)'}
            </Button>
          </>
        }
      >
        <div data-testid="sales-export-modal" className="space-y-4">
          {exportModalError ? <ErrorBanner message={exportModalError} /> : null}

          <div className="space-y-2">
            <p className="text-xs font-semibold text-text-primary">Date Scope (WIB UTC+7)</p>
            <div role="group" aria-label="Export date mode" className="grid grid-cols-2 gap-2">
              <button
                type="button"
                aria-pressed={exportDateMode === 'SPECIFIC_DATE'}
                onClick={() => setExportDateMode('SPECIFIC_DATE')}
                className={[
                  'min-h-[38px] rounded-sm border px-3 text-xs font-semibold cursor-pointer',
                  exportDateMode === 'SPECIFIC_DATE'
                    ? 'bg-storm-green text-text-inverse border-storm-green'
                    : 'bg-surface text-text-primary border-border-strong hover:bg-surface-subtle',
                ].join(' ')}
              >
                Specific Date
              </button>
              <button
                type="button"
                aria-pressed={exportDateMode === 'DATE_RANGE'}
                onClick={() => setExportDateMode('DATE_RANGE')}
                className={[
                  'min-h-[38px] rounded-sm border px-3 text-xs font-semibold cursor-pointer',
                  exportDateMode === 'DATE_RANGE'
                    ? 'bg-storm-green text-text-inverse border-storm-green'
                    : 'bg-surface text-text-primary border-border-strong hover:bg-surface-subtle',
                ].join(' ')}
              >
                From Date – To Date
              </button>
            </div>
          </div>

          {exportDateMode === 'SPECIFIC_DATE' ? (
            <div>
              <label
                htmlFor="export-specific-date"
                className="block text-xs font-semibold text-text-primary mb-1"
              >
                Specific Date (WIB)
              </label>
              <input
                id="export-specific-date"
                type="date"
                value={exportSpecificDate}
                onChange={(e) => setExportSpecificDate(e.target.value)}
                className="w-full h-[42px] px-3 rounded-sm border border-border-strong font-mono text-sm tabular-nums"
              />
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="export-from-date"
                  className="block text-xs font-semibold text-text-primary mb-1"
                >
                  From Date (WIB)
                </label>
                <input
                  id="export-from-date"
                  type="date"
                  value={exportDateFrom}
                  onChange={(e) => setExportDateFrom(e.target.value)}
                  className="w-full h-[42px] px-3 rounded-sm border border-border-strong font-mono text-sm tabular-nums"
                />
              </div>
              <div>
                <label
                  htmlFor="export-to-date"
                  className="block text-xs font-semibold text-text-primary mb-1"
                >
                  To Date (WIB)
                </label>
                <input
                  id="export-to-date"
                  type="date"
                  value={exportDateTo}
                  onChange={(e) => setExportDateTo(e.target.value)}
                  className="w-full h-[42px] px-3 rounded-sm border border-border-strong font-mono text-sm tabular-nums"
                />
              </div>
            </div>
          )}

          <div className="space-y-2">
            <p className="text-xs font-semibold text-text-primary">Output Format</p>
            <div role="group" aria-label="Export output format" className="grid grid-cols-2 gap-2">
              <button
                type="button"
                aria-pressed={exportFormat === 'PDF'}
                onClick={() => setExportFormat('PDF')}
                className={[
                  'min-h-[44px] rounded-sm border px-3 text-xs font-semibold inline-flex items-center justify-center gap-2 cursor-pointer',
                  exportFormat === 'PDF'
                    ? 'bg-storm-green text-text-inverse border-storm-green'
                    : 'bg-surface text-text-primary border-border-strong hover:bg-surface-subtle',
                ].join(' ')}
              >
                <FileText className="w-4 h-4" aria-hidden="true" />
                <span>PDF (.pdf)</span>
              </button>
              <button
                type="button"
                aria-pressed={exportFormat === 'XLSX'}
                onClick={() => setExportFormat('XLSX')}
                className={[
                  'min-h-[44px] rounded-sm border px-3 text-xs font-semibold inline-flex items-center justify-center gap-2 cursor-pointer',
                  exportFormat === 'XLSX'
                    ? 'bg-storm-green text-text-inverse border-storm-green'
                    : 'bg-surface text-text-primary border-border-strong hover:bg-surface-subtle',
                ].join(' ')}
              >
                <FileSpreadsheet className="w-4 h-4" aria-hidden="true" />
                <span>Excel (.xlsx)</span>
              </button>
            </div>
            <p className="text-[11px] text-text-muted">
              Active payment filter:{' '}
              <strong className="text-text-primary">
                {paymentMethod === 'ALL' ? 'All Payment Methods' : paymentMethod}
              </strong>
              . Every export is logged to the immutable audit trail.
            </p>
          </div>
        </div>
      </Modal>
    </AdminShell>
  );
}
