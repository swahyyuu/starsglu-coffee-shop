import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Download, Pencil, Plus, Printer, QrCode, Trash2 } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import {
  TABLE_CODE_REGEX,
  type AdminTablesResponse,
  type DeleteTableResponse,
  type TableDto,
} from '@starsglu/contracts';
import { ApiClientError, apiFetch } from '../../shared/apiClient';
import { Button, ErrorBanner, Modal, Skeleton, StatusPill } from '../../shared/components';
import { AdminShell } from '../../shared/shells';
import { useAuth } from '../auth/useAuth';

const SYSTEM_TABLES = new Set(['COUNTER', 'TAKE_AWAY']);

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

  const [qrPreviewTable, setQrPreviewTable] = useState<TableDto | null>(null);
  const [qrPreviewIsNew, setQrPreviewIsNew] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<TableDto | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const universalSvgWrapperRef = useRef<HTMLDivElement | null>(null);
  const tableQrWrapperRef = useRef<HTMLDivElement | null>(null);

  const getTableQrUrl = useCallback(
    (table: TableDto): string => {
      if (SYSTEM_TABLES.has(table.table_code)) {
        return universalQrTarget;
      }
      return table.qr_target ?? `${universalQrTarget}?table=${encodeURIComponent(table.table_code)}`;
    },
    [universalQrTarget],
  );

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
      setTables((prev) => prev.map((t) => (t.id === updated.id ? { ...t, ...updated } : t)));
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
        await loadTables();
        setModalOpen(false);
        setEditingTable(null);
      } else {
        const created = await apiFetch<TableDto>('/api/v1/admin/tables', {
          method: 'POST',
          body: JSON.stringify({ table_code: normalized, is_active: true }),
        });
        await loadTables();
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
      if (err instanceof ApiClientError && err.code === 'TABLE_HAS_ORDERS') {
        setDeleteError(
          `Table ${deleteTarget.table_code} has historical orders and cannot be deleted. Please Deactivate it instead to preserve order integrity.`,
        );
      } else {
        setDeleteError(err instanceof Error ? err.message : 'Unable to delete table.');
      }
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

  const handleCloseDeleteModal = useCallback(() => {
    setDeleteTarget(null);
    setDeleteError(null);
  }, []);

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

        {/* Universal Cafe QR Card (Strictly encodes <origin>/menu per AGENTS.md & PRD FR-01) */}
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
              One universal QR code routes all seated guests directly to the account-free order menu,
              or download per-table QR codes below to pre-select a specific table.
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
                onClick={() =>
                  downloadSvgElement(universalSvgWrapperRef.current, 'starsglu-universal-menu-qr.svg')
                }
              >
                Download SVG
              </Button>
            </div>
          </div>
        </section>

        {/* Table Registry Grid (T01-T20 + COUNTER + TAKE_AWAY) */}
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
              {tables.map((table) => {
                const isSystemTable = SYSTEM_TABLES.has(table.table_code);
                const qrUrl = getTableQrUrl(table);

                return (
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

                    <div className="flex flex-col items-center justify-center gap-1.5 py-2 px-2 rounded-sm bg-surface-subtle/50 border border-border-subtle">
                      <QRCodeSVG
                        value={qrUrl}
                        size={84}
                        bgColor="#FFFFFF"
                        fgColor="#0F282F"
                        level="L"
                        title={`QR card for ${table.table_code} pointing to ${qrUrl}`}
                      />
                      {!isSystemTable ? (
                        <span className="font-mono text-[10px] text-text-muted truncate max-w-full">
                          /menu?table={table.table_code}
                        </span>
                      ) : null}
                    </div>

                    <div className="flex items-center justify-between gap-1.5 pt-1">
                      <button
                        type="button"
                        onClick={() => void handleToggleTable(table)}
                        className="text-xs font-semibold text-accent-text hover:underline cursor-pointer"
                      >
                        {table.is_active ? 'Deactivate' : 'Activate'}
                      </button>

                      {!isSystemTable ? (
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            aria-label={`View QR for table ${table.table_code}`}
                            onClick={() => {
                              setQrPreviewTable(table);
                              setQrPreviewIsNew(false);
                            }}
                            className="inline-flex items-center gap-1 text-xs font-medium text-accent-text hover:underline cursor-pointer"
                          >
                            <QrCode className="w-3 h-3" aria-hidden="true" />
                            <span>QR</span>
                          </button>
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
                          <button
                            type="button"
                            aria-label={`Delete table ${table.table_code}`}
                            onClick={() => {
                              setDeleteTarget(table);
                              setDeleteError(null);
                            }}
                            className="inline-flex items-center gap-1 text-xs font-medium text-status-danger-text hover:underline cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" aria-hidden="true" />
                            <span>Delete</span>
                          </button>
                        </div>
                      ) : (
                        <span className="text-[11px] text-text-muted">Walk-In</span>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      </div>

      {/* Add / Edit Table Modal */}
      <Modal
        open={modalOpen}
        onClose={handleCloseTableFormModal}
        title={editingTable ? `Edit Table — ${editingTable.table_code}` : 'Add New Table'}
        description="Table codes are validated uppercase identifiers shown on customer checkout and kitchen slips."
        footer={
          <>
            <Button variant="secondary" onClick={handleCloseTableFormModal} disabled={saving}>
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

      {/* Auto-Generated Per-Table QR Modal (shown immediately on Add Table or clicking QR) */}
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
        description="Guests scanning this QR land on /menu with their table pre-selected for checkout."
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

      {/* Delete Table Confirmation Modal */}
      <Modal
        open={Boolean(deleteTarget)}
        onClose={handleCloseDeleteModal}
        title={deleteTarget ? `Delete Table — ${deleteTarget.table_code}?` : 'Delete Table'}
        description="Only unused tables with 0 historical orders can be permanently deleted."
        footer={
          deleteTarget ? (
            <>
              <Button variant="secondary" onClick={handleCloseDeleteModal} disabled={deleting}>
                Cancel
              </Button>
              {deleteError && deleteTarget.is_active ? (
                <Button
                  variant="highlight"
                  onClick={() => {
                    const target = deleteTarget;
                    setDeleteTarget(null);
                    setDeleteError(null);
                    void handleToggleTable(target);
                  }}
                >
                  Deactivate Instead
                </Button>
              ) : null}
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
              Are you sure you want to permanently remove table{' '}
              <span className="font-mono font-bold text-text-primary">
                {deleteTarget.table_code}
              </span>
              ? If this table already has historical orders, use{' '}
              <strong className="text-text-primary">Deactivate</strong> instead so past receipts and
              audits remain intact.
            </p>
          ) : null}
        </div>
      </Modal>
    </AdminShell>
  );
}
