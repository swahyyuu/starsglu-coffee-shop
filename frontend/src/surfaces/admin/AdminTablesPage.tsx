import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  MoreVertical,
  Pencil,
  Plus,
  Power,
  Printer,
  QrCode,
  RotateCcw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import {
  buildPerTableQrUrl,
  TABLE_CODE_REGEX,
  validateAndNormalizeQrTargetUrl,
  type AdminTablesResponse,
  type DeleteTableResponse,
  type TableDto,
} from '@starsglu/contracts';
import { apiFetch } from '../../shared/apiClient';
import {
  Button,
  DisabledReasonTooltip,
  EmptyState,
  ErrorBanner,
  Modal,
  Skeleton,
  StatusPill,
} from '../../shared/components';
import { resolvePublicAppOrigin } from '../../shared/publicUrl';
import { AdminShell } from '../../shared/shells';
import { useAuth } from '../auth/useAuth';

const SYSTEM_TABLES = new Set(['COUNTER', 'TAKE_AWAY']);
const TABLES_PAGE_SIZE = 8;

interface TableActionMenuState {
  table: TableDto;
  top: number;
  right: number;
}

function downloadSvgElement(container: HTMLDivElement | null, filename: string): void {
  const svg = container?.querySelector('svg');
  if (!svg) return;
  const serialized = new XMLSerializer().serializeToString(svg);
  const blob = new Blob([serialized], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function AdminTablesPage() {
  const { user, logout } = useAuth();
  const [tables, setTables] = useState<TableDto[]>([]);
  const configuredPublicOrigin = (import.meta.env.VITE_PUBLIC_APP_URL ?? '')
    .trim()
    .replace(/\/+$/, '');
  const defaultOriginMenuUrl = configuredPublicOrigin
    ? `${configuredPublicOrigin}/menu`
    : `${resolvePublicAppOrigin()}/menu`;

  const [universalQrTarget, setUniversalQrTarget] = useState<string>(defaultOriginMenuUrl);
  const [qrBaseUrlSaved, setQrBaseUrlSaved] = useState<string | null>(null);
  const [qrUrlInput, setQrUrlInput] = useState<string>(defaultOriginMenuUrl);
  const [savingQrUrl, setSavingQrUrl] = useState(false);
  const [qrUrlError, setQrUrlError] = useState<string | null>(null);
  const [qrUrlFeedback, setQrUrlFeedback] = useState<string | null>(null);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Item #8: Search + Pagination state
  const [tableSearch, setTableSearch] = useState('');
  const [currentPage, setCurrentPage] = useState(1);

  // Item #13: Consolidated More Action portal menu state
  const [actionMenu, setActionMenu] = useState<TableActionMenuState | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const menuOpenedAtRef = useRef<number>(0);

  // Add / Edit Table modal state (Item #13: code + label)
  const [modalOpen, setModalOpen] = useState(false);
  const [editingTable, setEditingTable] = useState<TableDto | null>(null);
  const [tableCodeInput, setTableCodeInput] = useState('');
  const [tableLabelInput, setTableLabelInput] = useState('');
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [qrPreviewTable, setQrPreviewTable] = useState<TableDto | null>(null);
  const [qrPreviewIsNew, setQrPreviewIsNew] = useState(false);

  // Mandatory confirmation modals for Deactivate & Delete (Item #13)
  const [deactivateTarget, setDeactivateTarget] = useState<TableDto | null>(null);
  const [togglingStatus, setTogglingStatus] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<TableDto | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const universalSvgWrapperRef = useRef<HTMLDivElement | null>(null);
  const tableQrWrapperRef = useRef<HTMLDivElement | null>(null);

  const visibleTables = useMemo(
    () =>
      tables
        .filter((t) => !SYSTEM_TABLES.has(t.table_code))
        .sort((a, b) => a.table_code.localeCompare(b.table_code)),
    [tables],
  );

  const filteredTables = useMemo(() => {
    const q = tableSearch.trim().toLowerCase();
    if (!q) return visibleTables;
    return visibleTables.filter((table) => {
      const codeMatch = table.table_code.toLowerCase().includes(q);
      const labelMatch = (table.label ?? '').toLowerCase().includes(q);
      const statusText = table.is_active ? 'active' : 'inactive';
      const statusMatch = statusText.includes(q);
      return codeMatch || labelMatch || statusMatch;
    });
  }, [visibleTables, tableSearch]);

  const totalPages = Math.max(1, Math.ceil(filteredTables.length / TABLES_PAGE_SIZE));
  const safePage = Math.min(currentPage, totalPages);
  const startIndex = (safePage - 1) * TABLES_PAGE_SIZE;
  const paginatedTables = filteredTables.slice(startIndex, startIndex + TABLES_PAGE_SIZE);
  const rangeStart = filteredTables.length === 0 ? 0 : startIndex + 1;
  const rangeEnd = Math.min(startIndex + TABLES_PAGE_SIZE, filteredTables.length);

  const getTableQrUrl = useCallback(
    (table: TableDto): string => buildPerTableQrUrl(universalQrTarget, table.table_code),
    [universalQrTarget],
  );

  const applyTablesPayload = useCallback(
    (res: AdminTablesResponse) => {
      setTables(res.tables.filter((t) => !SYSTEM_TABLES.has(t.table_code)));
      const savedBase = res.qr_base_url ?? null;
      setQrBaseUrlSaved(savedBase);
      const nextTarget =
        savedBase ??
        (configuredPublicOrigin
          ? `${configuredPublicOrigin}/menu`
          : res.universal_qr_target || defaultOriginMenuUrl);
      setUniversalQrTarget(nextTarget);
      setQrUrlInput(nextTarget);
    },
    [configuredPublicOrigin, defaultOriginMenuUrl],
  );

  const loadTables = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<AdminTablesResponse>('/api/v1/admin/tables');
      applyTablesPayload(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load table registry.');
    } finally {
      setLoading(false);
    }
  }, [applyTablesPayload]);

  useEffect(() => {
    void loadTables();
  }, [loadTables]);

  // Close row actions portal menu on outside click, Escape, scroll, or resize
  useEffect(() => {
    if (!actionMenu) return;

    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest('[data-table-menu-trigger="true"]')) return;
      if (menuRef.current && target && menuRef.current.contains(target)) return;
      setActionMenu(null);
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setActionMenu(null);
      }
    };

    const handleScroll = () => {
      if (performance.now() - menuOpenedAtRef.current < 250) return;
      setActionMenu(null);
    };

    const handleResize = () => {
      setActionMenu(null);
    };

    window.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('scroll', handleScroll, true);
    window.addEventListener('resize', handleResize);

    const focusTimer = window.setTimeout(() => {
      const firstEnabled = menuRef.current?.querySelector<HTMLButtonElement>(
        'button[role="menuitem"]:not([disabled])',
      );
      firstEnabled?.focus({ preventScroll: true });
    }, 0);

    return () => {
      window.clearTimeout(focusTimer);
      window.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('scroll', handleScroll, true);
      window.removeEventListener('resize', handleResize);
    };
  }, [actionMenu]);

  const openActionMenu = (table: TableDto, buttonEl: HTMLButtonElement) => {
    if (actionMenu?.table.id === table.id) {
      setActionMenu(null);
      return;
    }
    menuOpenedAtRef.current = performance.now();
    const rect = buttonEl.getBoundingClientRect();
    const estimatedHeight = 190;
    const top =
      rect.bottom + estimatedHeight > window.innerHeight
        ? Math.max(12, rect.top - estimatedHeight - 4)
        : rect.bottom + 4;
    const right = Math.max(12, window.innerWidth - rect.right);
    setActionMenu({ table, top, right });
  };

  const handleSaveUniversalQrUrl = async (event: FormEvent) => {
    event.preventDefault();
    setQrUrlError(null);
    setQrUrlFeedback(null);

    const checked = validateAndNormalizeQrTargetUrl(qrUrlInput);
    if (!checked.ok) {
      setQrUrlError(checked.message);
      return;
    }

    setSavingQrUrl(true);
    try {
      const updated = await apiFetch<AdminTablesResponse>('/api/v1/admin/tables/universal-qr', {
        method: 'PUT',
        body: JSON.stringify({ qr_base_url: checked.url }),
      });
      applyTablesPayload(updated);
      setQrUrlFeedback(`Universal QR target saved as ${checked.url}`);
    } catch (err) {
      setQrUrlError(err instanceof Error ? err.message : 'Failed to save Universal QR target URL.');
    } finally {
      setSavingQrUrl(false);
    }
  };

  const handleResetUniversalQrUrl = async () => {
    setQrUrlError(null);
    setQrUrlFeedback(null);
    setSavingQrUrl(true);
    try {
      const updated = await apiFetch<AdminTablesResponse>('/api/v1/admin/tables/universal-qr', {
        method: 'PUT',
        body: JSON.stringify({ qr_base_url: null }),
      });
      applyTablesPayload(updated);
      setQrUrlFeedback('Reset Universal QR target to default deployment origin.');
    } catch (err) {
      setQrUrlError(
        err instanceof Error ? err.message : 'Failed to reset Universal QR target URL.',
      );
    } finally {
      setSavingQrUrl(false);
    }
  };

  const handleUpdateTableStatus = async (table: TableDto, nextActive: boolean) => {
    setTogglingStatus(true);
    setError(null);
    try {
      const updated = await apiFetch<TableDto>(`/api/v1/admin/tables/${table.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ is_active: nextActive }),
      });
      setTables((prev) => prev.map((t) => (t.id === updated.id ? { ...t, ...updated } : t)));
      setDeactivateTarget(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update table status.');
    } finally {
      setTogglingStatus(false);
    }
  };

  const handleSaveTable = async (event: FormEvent) => {
    event.preventDefault();
    setFormError(null);
    const normalized = tableCodeInput.trim().toUpperCase();
    if (!TABLE_CODE_REGEX.test(normalized)) {
      setFormError('Table code must be 2–10 uppercase characters (e.g. T21 or PATIO-1).');
      return;
    }
    const cleanLabel = tableLabelInput.trim().slice(0, 60);

    setSaving(true);
    try {
      if (editingTable) {
        await apiFetch<TableDto>(`/api/v1/admin/tables/${editingTable.id}`, {
          method: 'PUT',
          body: JSON.stringify({
            table_code: normalized,
            label: cleanLabel || null,
            is_active: editingTable.is_active,
          }),
        });
        await loadTables();
        setModalOpen(false);
        setEditingTable(null);
      } else {
        const created = await apiFetch<TableDto>('/api/v1/admin/tables', {
          method: 'POST',
          body: JSON.stringify({
            table_code: normalized,
            label: cleanLabel || null,
            is_active: true,
          }),
        });
        const res = await apiFetch<AdminTablesResponse>('/api/v1/admin/tables');
        applyTablesPayload(res);
        setTableSearch('');
        const sortedTables = res.tables
          .filter((t) => !SYSTEM_TABLES.has(t.table_code))
          .sort((a, b) => a.table_code.localeCompare(b.table_code));
        const createdIdx = sortedTables.findIndex((t) => t.id === created.id);
        if (createdIdx >= 0) {
          setCurrentPage(Math.floor(createdIdx / TABLES_PAGE_SIZE) + 1);
        }
        setModalOpen(false);
        setEditingTable(null);
        setQrPreviewTable(created);
        setQrPreviewIsNew(true);
      }
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to save table.');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDeleteTable = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      await apiFetch<DeleteTableResponse>(`/api/v1/admin/tables/${deleteTarget.id}`, {
        method: 'DELETE',
      });
      setTables((prev) => prev.filter((t) => t.id !== deleteTarget.id));
      setDeleteTarget(null);
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : 'Unable to delete table.');
    } finally {
      setDeleting(false);
    }
  };

  const handleCloseTableFormModal = useCallback(() => {
    setModalOpen(false);
    setEditingTable(null);
  }, []);

  const handleCloseQrPreviewModal = useCallback(() => {
    setQrPreviewTable(null);
    setQrPreviewIsNew(false);
  }, []);

  const handleCloseDeactivateModal = useCallback(() => {
    setDeactivateTarget(null);
  }, []);

  const handleCloseDeleteModal = useCallback(() => {
    setDeleteTarget(null);
    setDeleteError(null);
  }, []);

  const menuTable = actionMenu?.table ?? null;

  return (
    <AdminShell
      pageTitle="Tables & Universal QR"
      staffName={user?.full_name ?? user?.username ?? 'Admin'}
      staffRole={user?.role}
      onLogout={() => void logout()}
      headerActions={
        <Button
          variant="primary"
          size="sm"
          leftIcon={<Plus className="w-4 h-4" aria-hidden="true" />}
          onClick={() => {
            setEditingTable(null);
            setTableCodeInput('');
            setTableLabelInput('');
            setFormError(null);
            setModalOpen(true);
          }}
        >
          Add Table
        </Button>
      }
    >
      <div className="space-y-6">
        {error ? <ErrorBanner message={error} onRetry={() => void loadTables()} /> : null}

        {/* Universal Cafe QR Card (Item #12: Editable target driving all per-table QRs) */}
        <section
          data-testid="universal-qr-card"
          className="rounded-lg bg-surface border border-border-subtle p-5 sm:p-6 flex flex-col md:flex-row items-center gap-6"
        >
          <div
            ref={universalSvgWrapperRef}
            className="p-4 rounded-lg bg-white border-2 border-storm-green shrink-0"
          >
            <QRCodeSVG
              value={universalQrTarget}
              size={168}
              bgColor="#FFFFFF"
              fgColor="#0F282F"
              level="M"
              title={`Universal StarsGlu Cafe QR pointing to ${universalQrTarget}`}
            />
          </div>

          <div className="flex-1 min-w-0 space-y-3 text-center md:text-left w-full">
            <div className="inline-flex items-center gap-2 rounded-full bg-vivid-cyan-100 border border-status-info-border px-3 py-1 text-xs font-semibold text-status-info-text">
              <QrCode className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Universal In-Cafe QR Target</span>
            </div>

            <h2 className="font-display text-xl font-bold text-text-primary">
              StarsGlu Cafe Table Tent QR
            </h2>
            <p className="text-sm text-text-secondary max-w-xl">
              One universal QR code routes all seated guests directly to the account-free order menu,
              and all per-table QR codes below derive automatically from this saved target URL.
            </p>

            <form
              onSubmit={(e) => void handleSaveUniversalQrUrl(e)}
              className="space-y-2 text-left"
              noValidate
            >
              <label
                htmlFor="universal-qr-target-input"
                className="block text-xs font-semibold text-text-primary"
              >
                Universal In-Café QR Target URL
              </label>
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                <input
                  id="universal-qr-target-input"
                  data-testid="universal-qr-target-input"
                  type="url"
                  value={qrUrlInput}
                  onChange={(e) => {
                    setQrUrlInput(e.target.value);
                    setQrUrlError(null);
                    setQrUrlFeedback(null);
                  }}
                  placeholder={defaultOriginMenuUrl}
                  className="flex-1 min-w-0 h-[40px] px-3 rounded-sm bg-surface-subtle border border-border-strong font-mono text-xs font-semibold text-text-primary focus:bg-surface focus:border-storm-green"
                />
                <div className="flex items-center gap-2 shrink-0">
                  <Button
                    type="submit"
                    variant="primary"
                    size="sm"
                    data-testid="save-universal-qr-btn"
                    loading={savingQrUrl}
                  >
                    Save URL
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    data-testid="reset-universal-qr-btn"
                    disabled={savingQrUrl || qrBaseUrlSaved === null}
                    leftIcon={<RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />}
                    onClick={() => void handleResetUniversalQrUrl()}
                  >
                    Reset to Default Origin
                  </Button>
                </div>
              </div>

              <p className="text-xs text-text-muted">
                Active target:{' '}
                <span
                  data-testid="universal-qr-target-display"
                  className="font-mono font-semibold text-text-primary break-all"
                >
                  {universalQrTarget}
                </span>
              </p>

              {qrUrlError ? (
                <p
                  role="alert"
                  data-testid="universal-qr-url-error"
                  className="text-xs font-semibold text-status-danger-text"
                >
                  {qrUrlError}
                </p>
              ) : null}

              {qrUrlFeedback ? (
                <p
                  role="status"
                  data-testid="universal-qr-url-feedback"
                  className="text-xs font-semibold text-status-success-text"
                >
                  {qrUrlFeedback}
                </p>
              ) : null}
            </form>

            <div className="flex flex-wrap items-center justify-center md:justify-start gap-2.5 pt-1">
              <Button
                variant="highlight"
                size="sm"
                leftIcon={<Printer className="w-4 h-4" aria-hidden="true" />}
                onClick={() => window.print()}
              >
                Print Table Tent QR
              </Button>
              <Button
                variant="secondary"
                size="sm"
                leftIcon={<Download className="w-4 h-4" aria-hidden="true" />}
                onClick={() =>
                  downloadSvgElement(universalSvgWrapperRef.current, 'starsglu-universal-menu-qr.svg')
                }
              >
                Download SVG
              </Button>
            </div>
          </div>
        </section>

        {/* Table Registry Grid (Items #8 & #13: Search, Pagination, Label, Consolidated More Action) */}
        <section className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-base font-semibold text-text-primary">
                Cafe Table Registry ({filteredTables.length}
                {filteredTables.length !== visibleTables.length ? ` of ${visibleTables.length}` : ''})
              </h2>
              <p className="text-xs text-text-muted tabular-nums">
                {visibleTables.filter((t) => t.is_active).length} active physical tables
              </p>
            </div>

            <div className="relative w-full sm:w-72">
              <Search
                className="w-4 h-4 text-text-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="search"
                data-testid="tables-search-input"
                aria-label="Search tables"
                value={tableSearch}
                onChange={(e) => {
                  setTableSearch(e.target.value);
                  setCurrentPage(1);
                }}
                placeholder="Search table code, label, or status..."
                className="w-full h-[40px] pl-9 pr-8 rounded-sm bg-surface border border-border-strong text-xs sm:text-sm text-text-primary placeholder:text-text-muted focus:border-storm-green"
              />
              {tableSearch ? (
                <button
                  type="button"
                  aria-label="Clear table search"
                  onClick={() => {
                    setTableSearch('');
                    setCurrentPage(1);
                  }}
                  className="absolute right-2 top-1/2 -translate-y-1/2 w-6 h-6 rounded-full inline-flex items-center justify-center text-text-muted hover:bg-surface-subtle hover:text-text-primary cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              ) : null}
            </div>
          </div>

          {loading ? (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3.5">
              <Skeleton variant="kpi" count={8} />
            </div>
          ) : filteredTables.length === 0 ? (
            <EmptyState
              title="No tables match your search"
              description="Try clearing the search query or add a new cafe table."
              actionLabel={tableSearch ? 'Reset Search' : undefined}
              onAction={
                tableSearch
                  ? () => {
                      setTableSearch('');
                      setCurrentPage(1);
                    }
                  : undefined
              }
            />
          ) : (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3.5">
                {paginatedTables.map((table) => {
                  const qrUrl = getTableQrUrl(table);

                  return (
                    <article
                      key={table.id}
                      data-testid={`table-card-${table.table_code}`}
                      className="rounded-md bg-surface border border-border-subtle p-4 flex flex-col justify-between gap-3"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <span className="font-mono text-base font-bold text-text-primary block">
                            {table.table_code}
                          </span>
                          {table.label ? (
                            <span className="text-xs text-text-secondary truncate block">
                              {table.label}
                            </span>
                          ) : null}
                        </div>
                        <StatusPill
                          status={table.is_active ? 'ACTIVE' : 'DEACTIVATED'}
                          label={table.is_active ? 'Active' : 'Inactive'}
                        />
                      </div>

                      <div className="flex flex-col items-center justify-center gap-1.5 py-2.5 px-2 rounded-sm bg-surface-subtle/50 border border-border-subtle">
                        <QRCodeSVG
                          value={qrUrl}
                          size={88}
                          bgColor="#FFFFFF"
                          fgColor="#0F282F"
                          level="L"
                          title={`QR card for ${table.table_code} pointing to ${qrUrl}`}
                        />
                        <span
                          title={qrUrl}
                          className="font-mono text-[10px] text-text-muted truncate max-w-full"
                        >
                          {qrUrl}
                        </span>
                      </div>

                      <div className="flex items-center justify-end pt-1">
                        <button
                          type="button"
                          data-table-menu-trigger="true"
                          data-testid={`table-more-action-${table.table_code}`}
                          aria-label={`More actions for table ${table.table_code}`}
                          aria-haspopup="menu"
                          aria-expanded={actionMenu?.table.id === table.id}
                          onClick={(e) => openActionMenu(table, e.currentTarget)}
                          className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-sm border border-border-strong bg-surface text-xs font-semibold text-text-primary hover:bg-surface-subtle transition-colors cursor-pointer"
                        >
                          <MoreVertical className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>More Action</span>
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>

              {/* Item #8: Pagination Bar */}
              <div
                data-testid="tables-pagination"
                className="pt-2 border-t border-border-subtle flex flex-wrap items-center justify-between gap-2 text-xs text-text-secondary tabular-nums"
              >
                <span>
                  Showing {rangeStart}–{rangeEnd} of {filteredTables.length} tables · Page{' '}
                  {safePage} of {totalPages}
                </span>

                {totalPages > 1 ? (
                  <div className="inline-flex items-center gap-1.5">
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={safePage <= 1}
                      leftIcon={<ChevronLeft className="w-3.5 h-3.5" aria-hidden="true" />}
                      onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                    >
                      Previous
                    </Button>

                    <div className="inline-flex items-center gap-1">
                      {Array.from({ length: totalPages }, (_, idx) => idx + 1).map((pageNum) => (
                        <button
                          key={pageNum}
                          type="button"
                          aria-label={`Tables page ${pageNum}`}
                          aria-current={pageNum === safePage ? 'page' : undefined}
                          onClick={() => setCurrentPage(pageNum)}
                          className={`min-w-[32px] h-8 px-2 rounded-sm text-xs font-semibold border transition-colors cursor-pointer ${
                            pageNum === safePage
                              ? 'bg-storm-green text-text-inverse border-storm-green'
                              : 'bg-surface text-text-secondary border-border-strong hover:bg-surface-subtle'
                          }`}
                        >
                          {pageNum}
                        </button>
                      ))}
                    </div>

                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={safePage >= totalPages}
                      rightIcon={<ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />}
                      onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                    >
                      Next
                    </Button>
                  </div>
                ) : null}
              </div>
            </>
          )}
        </section>
      </div>

      {/* Portal "More Action" Dropdown Menu (Item #13) */}
      {actionMenu && menuTable
        ? createPortal(
            <div
              ref={menuRef}
              role="menu"
              aria-label={`Actions for table ${menuTable.table_code}`}
              data-testid={`table-actions-dropdown-${menuTable.table_code}`}
              style={{
                position: 'fixed',
                top: `${actionMenu.top}px`,
                right: `${actionMenu.right}px`,
              }}
              onKeyDown={(e) => {
                if (!menuRef.current) return;
                const items = Array.from(
                  menuRef.current.querySelectorAll<HTMLButtonElement>(
                    'button[role="menuitem"]:not([disabled])',
                  ),
                );
                if (items.length === 0) return;
                const currentIdx = items.indexOf(document.activeElement as HTMLButtonElement);
                if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  items[(currentIdx + 1) % items.length]?.focus();
                } else if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  items[(currentIdx - 1 + items.length) % items.length]?.focus();
                } else if (e.key === 'Home') {
                  e.preventDefault();
                  items[0]?.focus();
                } else if (e.key === 'End') {
                  e.preventDefault();
                  items[items.length - 1]?.focus();
                }
              }}
              className="z-[70] w-48 rounded-md bg-elevated border border-border-subtle shadow-[var(--shadow-modal)] py-1.5 text-xs"
            >
              <button
                type="button"
                role="menuitem"
                data-testid={`table-menu-qr-${menuTable.table_code}`}
                onClick={() => {
                  setActionMenu(null);
                  setQrPreviewTable(menuTable);
                  setQrPreviewIsNew(false);
                }}
                className="w-full px-3.5 py-2 text-left flex items-center gap-2 font-medium text-accent-text hover:bg-surface-subtle cursor-pointer"
              >
                <QrCode className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>QR</span>
              </button>

              <button
                type="button"
                role="menuitem"
                data-testid={`table-menu-edit-${menuTable.table_code}`}
                onClick={() => {
                  setActionMenu(null);
                  setEditingTable(menuTable);
                  setTableCodeInput(menuTable.table_code);
                  setTableLabelInput(menuTable.label ?? '');
                  setFormError(null);
                  setModalOpen(true);
                }}
                className="w-full px-3.5 py-2 text-left flex items-center gap-2 font-medium text-text-primary hover:bg-surface-subtle cursor-pointer"
              >
                <Pencil className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>Edit</span>
              </button>

              <button
                type="button"
                role="menuitem"
                data-testid={`table-menu-toggle-${menuTable.table_code}`}
                onClick={() => {
                  const target = menuTable;
                  setActionMenu(null);
                  if (target.is_active) {
                    setDeactivateTarget(target);
                  } else {
                    void handleUpdateTableStatus(target, true);
                  }
                }}
                className="w-full px-3.5 py-2 text-left flex items-center gap-2 font-medium text-text-primary hover:bg-surface-subtle cursor-pointer"
              >
                <Power className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>{menuTable.is_active ? 'Deactivate' : 'Activate'}</span>
              </button>

              <div className="my-1 border-t border-border-subtle" role="separator" />

              <button
                type="button"
                role="menuitem"
                data-testid={`table-menu-delete-${menuTable.table_code}`}
                onClick={() => {
                  const target = menuTable;
                  setActionMenu(null);
                  setDeleteTarget(target);
                  setDeleteError(null);
                }}
                className="w-full px-3.5 py-2 text-left flex items-center gap-2 font-semibold text-status-danger-text hover:bg-status-danger-bg cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>Delete</span>
              </button>
            </div>,
            document.body,
          )
        : null}

      {/* Add / Edit Table Modal (Code + Label/Display Name) */}
      <Modal
        open={modalOpen}
        onClose={handleCloseTableFormModal}
        title={editingTable ? `Edit Table — ${editingTable.table_code}` : 'Add New Table'}
        description="Table codes are validated uppercase identifiers; optional labels help guests and staff identify seating zones."
        footer={
          <>
            <Button variant="secondary" onClick={handleCloseTableFormModal} disabled={saving}>
              Cancel
            </Button>
            <DisabledReasonTooltip
              disabled={!TABLE_CODE_REGEX.test(tableCodeInput.trim().toUpperCase())}
              reasons={[
                ...(tableCodeInput.trim().length === 0
                  ? ['Table code is required']
                  : !TABLE_CODE_REGEX.test(tableCodeInput.trim().toUpperCase())
                    ? ['Table code must be 2–10 uppercase letters, numbers, or hyphens (e.g. T21)']
                    : []),
              ]}
              testId="table-save-disabled-tooltip"
            >
              <Button
                type="submit"
                form="admin-table-form"
                variant="primary"
                disabled={!TABLE_CODE_REGEX.test(tableCodeInput.trim().toUpperCase())}
                loading={saving}
              >
                Save Table
              </Button>
            </DisabledReasonTooltip>
          </>
        }
      >
        <form id="admin-table-form" onSubmit={(e) => void handleSaveTable(e)} className="space-y-4">
          {formError ? <ErrorBanner message={formError} /> : null}
          <div>
            <label htmlFor="table-code-input" className="block text-xs font-semibold text-text-primary mb-1.5">
              Table Code
            </label>
            <input
              id="table-code-input"
              type="text"
              value={tableCodeInput}
              onChange={(e) => setTableCodeInput(e.target.value.toUpperCase())}
              placeholder="e.g. T21"
              maxLength={10}
              className="w-full h-[44px] px-3 rounded-sm border border-border-strong font-mono text-sm uppercase"
            />
            {tableCodeInput.length > 0 && !TABLE_CODE_REGEX.test(tableCodeInput.trim().toUpperCase()) ? (
              <p className="mt-1 text-[11px] font-medium text-status-danger-text">
                Use 2–10 uppercase letters, digits, or hyphens (e.g. T21).
              </p>
            ) : null}
          </div>

          <div>
            <label htmlFor="table-label-input" className="block text-xs font-semibold text-text-primary mb-1.5">
              Table Label / Display Name (Optional)
            </label>
            <input
              id="table-label-input"
              type="text"
              value={tableLabelInput}
              onChange={(e) => setTableLabelInput(e.target.value.slice(0, 60))}
              placeholder="e.g. Window Booth, Garden Patio"
              maxLength={60}
              className="w-full h-[44px] px-3 rounded-sm border border-border-strong text-sm text-text-primary"
            />
          </div>
        </form>
      </Modal>

      {/* Auto-Generated Per-Table QR Modal */}
      <Modal
        open={Boolean(qrPreviewTable)}
        onClose={handleCloseQrPreviewModal}
        title={
          qrPreviewTable
            ? qrPreviewIsNew
              ? `Table ${qrPreviewTable.table_code} Created — QR Ready`
              : `Table ${qrPreviewTable.table_code} QR Code`
            : 'Table QR Code'
        }
        description="Guests scanning this QR land on the Universal QR target with their table pre-selected for checkout."
        footer={
          qrPreviewTable ? (
            <>
              <Button variant="secondary" onClick={handleCloseQrPreviewModal}>
                Done
              </Button>
              <Button
                variant="secondary"
                leftIcon={<Printer className="w-4 h-4" aria-hidden="true" />}
                onClick={() => window.print()}
              >
                Print QR
              </Button>
              <Button
                variant="highlight"
                leftIcon={<Download className="w-4 h-4" aria-hidden="true" />}
                onClick={() =>
                  downloadSvgElement(
                    tableQrWrapperRef.current,
                    `starsglu-table-${qrPreviewTable.table_code.toLowerCase()}-qr.svg`,
                  )
                }
              >
                Download QR SVG
              </Button>
            </>
          ) : undefined
        }
      >
        {qrPreviewTable ? (
          <div data-testid="table-qr-modal" className="flex flex-col items-center gap-4 text-center">
            <div
              ref={tableQrWrapperRef}
              className="p-4 rounded-lg bg-white border-2 border-storm-green"
            >
              <QRCodeSVG
                value={getTableQrUrl(qrPreviewTable)}
                size={184}
                bgColor="#FFFFFF"
                fgColor="#0F282F"
                level="M"
                title={`Per-table QR for ${qrPreviewTable.table_code} pointing to ${getTableQrUrl(qrPreviewTable)}`}
              />
            </div>

            <div className="w-full rounded-sm bg-surface-subtle border border-border-subtle px-3 py-2 font-mono text-xs font-semibold text-text-primary break-all">
              {getTableQrUrl(qrPreviewTable)}
            </div>
          </div>
        ) : null}
      </Modal>

      {/* Deactivate Table Confirmation Modal (Item #13) */}
      <Modal
        open={Boolean(deactivateTarget)}
        onClose={handleCloseDeactivateModal}
        title={
          deactivateTarget
            ? `Deactivate Table — ${deactivateTarget.table_code}?`
            : 'Deactivate Table'
        }
        description="Deactivated tables remain in your registry and keep historical receipts intact, but guests cannot select them at checkout."
        footer={
          deactivateTarget ? (
            <>
              <Button
                variant="secondary"
                onClick={handleCloseDeactivateModal}
                disabled={togglingStatus}
              >
                Cancel
              </Button>
              <Button
                variant="destructive"
                loading={togglingStatus}
                onClick={() => void handleUpdateTableStatus(deactivateTarget, false)}
              >
                Confirm Deactivate
              </Button>
            </>
          ) : undefined
        }
      >
        <div data-testid="deactivate-table-modal" className="space-y-3 text-sm text-text-secondary">
          {deactivateTarget ? (
            <p>
              Are you sure you want to deactivate table{' '}
              <span className="font-mono font-bold text-text-primary">
                {deactivateTarget.table_code}
              </span>
              {deactivateTarget.label ? ` (${deactivateTarget.label})` : ''}? You can re-activate it
              anytime from the More Action menu.
            </p>
          ) : null}
        </div>
      </Modal>

      {/* Delete Table Confirmation Modal */}
      <Modal
        open={Boolean(deleteTarget)}
        onClose={handleCloseDeleteModal}
        title={deleteTarget ? `Delete Table — ${deleteTarget.table_code}?` : 'Delete Table'}
        description="Deleting removes this table/QR code from active selection while preserving all historical orders, receipts, and audit logs."
        footer={
          deleteTarget ? (
            <>
              <Button variant="secondary" onClick={handleCloseDeleteModal} disabled={deleting}>
                Cancel
              </Button>
              <Button
                variant="destructive"
                loading={deleting}
                onClick={() => void handleConfirmDeleteTable()}
              >
                Confirm Delete
              </Button>
            </>
          ) : undefined
        }
      >
        <div data-testid="delete-table-modal" className="space-y-3 text-sm text-text-secondary">
          {deleteError ? <ErrorBanner message={deleteError} /> : null}
          {deleteTarget ? (
            <p>
              Are you sure you want to delete table{' '}
              <span className="font-mono font-bold text-text-primary">
                {deleteTarget.table_code}
              </span>
              ? Historical orders, invoices, and audit logs keep their table snapshot intact, and
              you can re-create this table code anytime to generate a fresh QR.
            </p>
          ) : null}
        </div>
      </Modal>
    </AdminShell>
  );
}
