import { useCallback, useEffect, useMemo, useState } from 'react';
import { Archive, History, Pencil, Plus, Search } from 'lucide-react';
import {
  formatIdr,
  type CategoryDto,
  type ProductAuditLogDto,
  type ProductDto,
} from '@starsglu/contracts';
import { apiFetch } from '../../shared/apiClient';
import { Button, EmptyState, ErrorBanner, Skeleton, StatusPill } from '../../shared/components';
import { AdminShell } from '../../shared/shells';
import { useAuth } from '../auth/authContext';
import { AuditDrawer, type AuditTimelineEntry } from './AuditDrawer';
import { ProductFormModal, type ProductFormSubmitPayload } from './ProductFormModal';

interface AdminProductsResponse {
  categories: CategoryDto[];
  products: ProductDto[];
}

export function AdminProductsPage() {
  const { user, logout } = useAuth();
  const [categories, setCategories] = useState<CategoryDto[]>([]);
  const [products, setProducts] = useState<ProductDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('ALL');
  const [stockFilter, setStockFilter] = useState<'ALL' | 'IN_STOCK' | 'SOLD_OUT'>('ALL');

  const [formOpen, setFormOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<ProductDto | null>(null);
  const [savingProduct, setSavingProduct] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [auditProduct, setAuditProduct] = useState<ProductDto | null>(null);
  const [auditEntries, setAuditEntries] = useState<AuditTimelineEntry[]>([]);
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditError, setAuditError] = useState<string | null>(null);

  const loadCatalog = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<AdminProductsResponse>('/api/v1/admin/products');
      setCategories(res.categories);
      setProducts(res.products);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load product catalog.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadCatalog();
  }, [loadCatalog]);

  const filteredProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products.filter((p) => {
      if (categoryFilter !== 'ALL' && p.category_id !== categoryFilter) return false;
      if (stockFilter === 'IN_STOCK' && !p.is_available) return false;
      if (stockFilter === 'SOLD_OUT' && p.is_available) return false;
      if (q) {
        const hay = `${p.name} ${p.description} ${p.category_name ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [products, search, categoryFilter, stockFilter]);

  const handleToggleStock = async (product: ProductDto) => {
    try {
      const updated = await apiFetch<ProductDto>(
        `/api/v1/cashier/products/${product.id}/availability`,
        {
          method: 'PATCH',
          body: JSON.stringify({ is_available: !product.is_available }),
        },
      );
      setProducts((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to toggle stock status.');
    }
  };

  const handleArchiveProduct = async (product: ProductDto) => {
    try {
      await apiFetch(`/api/v1/admin/products/${product.id}`, { method: 'DELETE' });
      setProducts((prev) => prev.filter((p) => p.id !== product.id));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to archive product.');
    }
  };

  const handleSaveProduct = async (payload: ProductFormSubmitPayload) => {
    setSavingProduct(true);
    setFormError(null);
    try {
      let saved: ProductDto;
      if (editingProduct) {
        saved = await apiFetch<ProductDto>(`/api/v1/admin/products/${editingProduct.id}`, {
          method: 'PUT',
          body: JSON.stringify({
            category_id: payload.category_id,
            name: payload.name,
            description: payload.description,
            price_idr: payload.price_idr,
            is_available: payload.is_available,
            image_url: payload.image_url,
            option_groups: payload.option_groups,
          }),
        });
      } else {
        saved = await apiFetch<ProductDto>('/api/v1/admin/products', {
          method: 'POST',
          body: JSON.stringify({
            category_id: payload.category_id,
            name: payload.name,
            description: payload.description,
            price_idr: payload.price_idr,
            is_available: payload.is_available,
            image_url: payload.image_url,
            option_groups: payload.option_groups,
          }),
        });
      }

      if (payload.imageFile) {
        const fd = new FormData();
        fd.append('file', payload.imageFile);
        const uploaded = await apiFetch<{ image_key: string; image_url: string | null }>(
          `/api/v1/admin/products/${saved.id}/image`,
          { method: 'POST', body: fd },
        );
        saved = { ...saved, image_key: uploaded.image_key, image_url: uploaded.image_url };
      }

      await loadCatalog();
      setFormOpen(false);
      setEditingProduct(null);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to save product.');
    } finally {
      setSavingProduct(false);
    }
  };

  const loadProductAudit = useCallback(async (product: ProductDto) => {
    setAuditProduct(product);
    setAuditLoading(true);
    setAuditError(null);
    try {
      const logs = await apiFetch<ProductAuditLogDto[]>(
        `/api/v1/admin/products/${product.id}/audit`,
      );
      setAuditEntries(
        logs.map((l) => ({
          id: l.id,
          action: l.action,
          actorLabel: l.actor_username ?? 'Staff',
          actorRole: l.actor_role,
          createdAt: l.created_at,
          beforeSnapshot: l.before_snapshot_json,
          afterSnapshot: l.after_snapshot_json,
        })),
      );
    } catch (err) {
      setAuditError(err instanceof Error ? err.message : 'Unable to load product audit history.');
    } finally {
      setAuditLoading(false);
    }
  }, []);

  const inStockCount = products.filter((p) => p.is_available).length;
  const soldOutCount = products.length - inStockCount;

  return (
    <AdminShell
      pageTitle="Products & Catalog"
      staffName={user?.full_name ?? user?.username ?? 'Admin'}
      onLogout={() => void logout()}
      headerActions={
        <Button
          variant="primary"
          size="sm"
          leftIcon={<Plus className="w-4 h-4" aria-hidden="true" />}
          onClick={() => {
            setEditingProduct(null);
            setFormError(null);
            setFormOpen(true);
          }}
        >
          Add Product
        </Button>
      }
    >
      <div className="space-y-5">
        {error ? <ErrorBanner message={error} onRetry={() => void loadCatalog()} /> : null}

        {/* Summary Metrics Row (Document.jpg style) */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="rounded-md bg-surface border border-border-subtle p-4">
            <p className="text-xs font-semibold text-text-secondary">Active Products</p>
            <p className="mt-1 font-display text-2xl font-bold text-text-primary tabular-nums">
              {products.length}
            </p>
          </div>
          <div className="rounded-md bg-surface border border-border-subtle p-4">
            <p className="text-xs font-semibold text-text-secondary">In Stock</p>
            <p className="mt-1 font-display text-2xl font-bold text-status-success-text tabular-nums">
              {inStockCount}
            </p>
          </div>
          <div className="rounded-md bg-surface border border-border-subtle p-4">
            <p className="text-xs font-semibold text-text-secondary">Sold Out</p>
            <p className="mt-1 font-display text-2xl font-bold text-status-danger-text tabular-nums">
              {soldOutCount}
            </p>
          </div>
        </div>

        {/* Main White Data Card (Document.jpg rhythm) */}
        <section className="rounded-lg bg-surface border border-border-subtle overflow-hidden">
          <div className="p-4 border-b border-border-subtle flex flex-wrap items-center justify-between gap-3">
            <div className="relative flex-1 min-w-[220px] max-w-sm">
              <Search
                className="w-4 h-4 text-text-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="search"
                aria-label="Search products"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search products..."
                className="w-full h-[40px] pl-9 pr-3 rounded-sm bg-surface-subtle border border-border-subtle text-sm text-text-primary"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Filter by category"
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                className="h-[40px] px-3 rounded-sm bg-surface border border-border-strong text-xs font-semibold text-text-primary"
              >
                <option value="ALL">All Categories</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>

              <select
                aria-label="Filter by stock status"
                value={stockFilter}
                onChange={(e) =>
                  setStockFilter(e.target.value as 'ALL' | 'IN_STOCK' | 'SOLD_OUT')
                }
                className="h-[40px] px-3 rounded-sm bg-surface border border-border-strong text-xs font-semibold text-text-primary"
              >
                <option value="ALL">All Stock States</option>
                <option value="IN_STOCK">In Stock</option>
                <option value="SOLD_OUT">Sold Out</option>
              </select>
            </div>
          </div>

          {loading ? (
            <Skeleton variant="table-row" count={6} />
          ) : filteredProducts.length === 0 ? (
            <div className="p-6">
              <EmptyState
                title="No products match your filters"
                description="Try clearing the search query or add a new menu item."
                actionLabel="Reset Filters"
                onAction={() => {
                  setSearch('');
                  setCategoryFilter('ALL');
                  setStockFilter('ALL');
                }}
              />
            </div>
          ) : (
            <div className="overflow-x-auto" tabIndex={0}>
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-surface-subtle border-b border-border-subtle text-[12px] font-semibold uppercase tracking-wide text-text-muted">
                    <th scope="col" className="py-3 px-4">
                      Product
                    </th>
                    <th scope="col" className="py-3 px-4">
                      Category
                    </th>
                    <th scope="col" className="py-3 px-4 text-right">
                      Price (IDR)
                    </th>
                    <th scope="col" className="py-3 px-4">
                      Modifiers
                    </th>
                    <th scope="col" className="py-3 px-4">
                      Availability
                    </th>
                    <th scope="col" className="py-3 px-4 text-right">
                      Actions
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border-subtle text-sm">
                  {filteredProducts.map((product) => (
                    <tr
                      key={product.id}
                      data-testid={`product-row-${product.name}`}
                      className="min-h-[60px] hover:bg-surface-subtle/35 transition-colors duration-150"
                    >
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-3">
                          <div className="w-10 h-10 aspect-square rounded-sm bg-surface-subtle border border-border-subtle overflow-hidden shrink-0">
                            {product.image_url ? (
                              <img
                                src={product.image_url}
                                alt={product.name}
                                className="w-full h-full object-cover"
                              />
                            ) : null}
                          </div>
                          <div className="min-w-0">
                            <p className="font-semibold text-text-primary truncate max-w-[220px]">
                              {product.name}
                            </p>
                            <p className="text-xs text-text-muted truncate max-w-[240px]">
                              {product.description || 'No description'}
                            </p>
                          </div>
                        </div>
                      </td>
                      <td className="py-3 px-4 text-text-secondary whitespace-nowrap">
                        {product.category_name ?? 'Menu'}
                      </td>
                      <td className="py-3 px-4 text-right font-semibold text-text-primary tabular-nums whitespace-nowrap">
                        {formatIdr(product.price_idr)}
                      </td>
                      <td className="py-3 px-4 text-xs text-text-secondary tabular-nums whitespace-nowrap">
                        {product.option_groups.length} groups
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <div className="flex items-center gap-2">
                          <StatusPill status={product.is_available ? 'In Stock' : 'Sold Out'} />
                          <button
                            type="button"
                            aria-label={`Toggle stock for ${product.name}`}
                            onClick={() => void handleToggleStock(product)}
                            className="text-xs font-semibold text-accent-text hover:underline cursor-pointer"
                          >
                            Switch
                          </button>
                        </div>
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <Button
                            variant="ghost"
                            size="sm"
                            leftIcon={<Pencil className="w-3.5 h-3.5" aria-hidden="true" />}
                            onClick={() => {
                              setEditingProduct(product);
                              setFormError(null);
                              setFormOpen(true);
                            }}
                          >
                            Edit
                          </Button>
                          <Button
                            variant="secondary"
                            size="sm"
                            leftIcon={<History className="w-3.5 h-3.5" aria-hidden="true" />}
                            onClick={() => void loadProductAudit(product)}
                          >
                            Audit
                          </Button>
                          <Button
                            variant="destructive"
                            size="sm"
                            aria-label={`Archive ${product.name}`}
                            onClick={() => void handleArchiveProduct(product)}
                          >
                            <Archive className="w-3.5 h-3.5" aria-hidden="true" />
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>

      <ProductFormModal
        open={formOpen}
        onClose={() => {
          setFormOpen(false);
          setEditingProduct(null);
        }}
        categories={categories}
        editingProduct={editingProduct}
        saving={savingProduct}
        serverError={formError}
        onSubmit={handleSaveProduct}
      />

      <AuditDrawer
        open={Boolean(auditProduct)}
        onClose={() => setAuditProduct(null)}
        title={auditProduct ? `Product Audit — ${auditProduct.name}` : 'Product Audit'}
        subtitle="Immutable product_audit_logs trail"
        loading={auditLoading}
        error={auditError}
        onRetry={auditProduct ? () => void loadProductAudit(auditProduct) : undefined}
        entries={auditEntries}
      />
    </AdminShell>
  );
}
