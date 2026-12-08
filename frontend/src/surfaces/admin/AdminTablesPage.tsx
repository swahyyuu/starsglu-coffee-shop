import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Download, Pencil, Plus, Printer, QrCode } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { TABLE_CODE_REGEX, type TableDto } from '@starsglu/contracts';
import { apiFetch } from '../../shared/apiClient';
import { Button, ErrorBanner, Modal, Skeleton, StatusPill } from '../../shared/components';
import { AdminShell } from '../../shared/shells';
import { useAuth } from '../auth/authContext';

interface AdminTablesResponse {
  tables: TableDto[];
  universal_qr_target: string;
}

export function AdminTablesPage() {
  const { user, logout } = useAuth();
  const [tables, setTables] = useState<TableDto[]>([]);
  const [universalQrTarget, setUniversalQrTarget] = useState<string>(
    `${window.location.origin}/menu`,
  );
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [editingTable, setEditingTable] = useState<TableDto | null>(null);
  const [tableCodeInput, setTableCodeInput] = useState('');
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const universalSvgWrapperRef = useRef<HTMLDivElement | null>(null);

  const loadTables = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<AdminTablesResponse>('/api/v1/admin/tables');
      setTables(res.tables);
      setUniversalQrTarget(res.universal_qr_target || `${window.location.origin}/menu`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load table registry.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadTables();
  }, [loadTables]);

  const handleToggleTable = async (table: TableDto) => {
    try {
      const updated = await apiFetch<TableDto>(`/api/v1/admin/tables/${table.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ is_active: !table.is_active }),
      });
      setTables((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update table status.');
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

    setSaving(true);
    try {
      if (editingTable) {
        await apiFetch<TableDto>(`/api/v1/admin/tables/${editingTable.id}`, {
          method: 'PUT',
          body: JSON.stringify({ table_code: normalized, is_active: editingTable.is_active }),
        });
      } else {
        await apiFetch<TableDto>('/api/v1/admin/tables', {
          method: 'POST',
          body: JSON.stringify({ table_code: normalized, is_active: true }),
        });
      }
      await loadTables();
      setModalOpen(false);
      setEditingTable(null);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to save table.');
    } finally {
      setSaving(false);
    }
  };

  const handleDownloadUniversalSvg = () => {
    const svg = universalSvgWrapperRef.current?.querySelector('svg');
    if (!svg) return;
    const serialized = new XMLSerializer().serializeToString(svg);
    const blob = new Blob([serialized], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'starsglu-universal-menu-qr.svg';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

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

        {/* Universal Cafe QR Card (Strictly encodes <origin>/menu with zero ?table= param per AGENTS.md & PRD FR-01) */}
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

          <div className="flex-1 min-w-0 space-y-3 text-center md:text-left">
            <div className="inline-flex items-center gap-2 rounded-full bg-vivid-cyan-100 border border-status-info-border px-3 py-1 text-xs font-semibold text-status-info-text">
              <QrCode className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Universal In-Cafe QR Target</span>
            </div>

            <h2 className="font-display text-xl font-bold text-text-primary">
              StarsGlu Cafe Table Tent QR
            </h2>
            <p className="text-sm text-text-secondary max-w-xl">
              One universal QR code routes all seated guests directly to the account-free order menu.
              Guests select their table code manually during checkout.
            </p>

            <div className="rounded-sm bg-surface-subtle border border-border-subtle px-3 py-2 font-mono text-xs font-semibold text-text-primary break-all">
              {universalQrTarget}
            </div>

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
                onClick={handleDownloadUniversalSvg}
              >
                Download SVG
              </Button>
            </div>
          </div>
        </section>

        {/* Table Registry Grid (T01-T20 + COUNTER) */}
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-base font-semibold text-text-primary">
              Cafe Table Registry ({tables.length})
            </h2>
            <span className="text-xs text-text-muted tabular-nums">
              {tables.filter((t) => t.is_active).length} active
            </span>
          </div>

          {loading ? (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
              <Skeleton variant="kpi" count={5} />
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3.5">
              {tables.map((table) => (
                <article
                  key={table.id}
                  data-testid={`table-card-${table.table_code}`}
                  className="rounded-md bg-surface border border-border-subtle p-4 flex flex-col justify-between gap-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-base font-bold text-text-primary">
                      {table.table_code}
                    </span>
                    <StatusPill
                      status={table.is_active ? 'ACTIVE' : 'DEACTIVATED'}
                      label={table.is_active ? 'Active' : 'Inactive'}
                    />
                  </div>

                  <div className="flex justify-center py-2 rounded-sm bg-surface-subtle/50 border border-border-subtle">
                    <QRCodeSVG
                      value={universalQrTarget}
                      size={84}
                      bgColor="#FFFFFF"
                      fgColor="#0F282F"
                      level="L"
                      title={`QR card for ${table.table_code}`}
                    />
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => void handleToggleTable(table)}
                      className="text-xs font-semibold text-accent-text hover:underline cursor-pointer"
                    >
                      {table.is_active ? 'Deactivate' : 'Activate'}
                    </button>

                    {table.table_code !== 'COUNTER' ? (
                      <button
                        type="button"
                        aria-label={`Edit table ${table.table_code}`}
                        onClick={() => {
                          setEditingTable(table);
                          setTableCodeInput(table.table_code);
                          setFormError(null);
                          setModalOpen(true);
                        }}
                        className="inline-flex items-center gap-1 text-xs font-medium text-text-secondary hover:text-text-primary cursor-pointer"
                      >
                        <Pencil className="w-3 h-3" aria-hidden="true" />
                        <span>Edit</span>
                      </button>
                    ) : (
                      <span className="text-[11px] text-text-muted">Walk-In</span>
                    )}
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>
      </div>

      <Modal
        open={modalOpen}
        onClose={() => {
          setModalOpen(false);
          setEditingTable(null);
        }}
        title={editingTable ? `Edit Table — ${editingTable.table_code}` : 'Add New Table'}
        description="Table codes are validated uppercase identifiers shown on customer checkout and kitchen slips."
        footer={
          <>
            <Button variant="secondary" onClick={() => setModalOpen(false)} disabled={saving}>
              Cancel
            </Button>
            <Button type="submit" form="admin-table-form" variant="primary" loading={saving}>
              Save Table
            </Button>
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
          </div>
        </form>
      </Modal>
    </AdminShell>
  );
}
