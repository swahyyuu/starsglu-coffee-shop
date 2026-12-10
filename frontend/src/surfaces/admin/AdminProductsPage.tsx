import { useCallback, useEffect, useMemo, useState } from 'react';
import { Archive, FolderPlus, History, Pencil, Plus, Power, Search } from 'lucide-react';
import {
  formatIdr,
  formatProductAuditHuman,
  type CategoryDto,
  type ProductAuditLogDto,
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
import { AuditDrawer, type AuditTimelineEntry } from './AuditDrawer';
import { ProductFormModal, type ProductFormSubmitPayload } from './ProductFormModal';

const PRODUCTS_PER_PAGE = 8;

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
  const [page, setPage] = useState(1);

  const [formOpen, setFormOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<ProductDto | null>(null);
  const [savingProduct, setSavingProduct] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [auditProduct, setAuditProduct] = useState<ProductDto | null>(null);
  const [auditEntries, setAuditEntries] = useState<AuditTimelineEntry[]>([]);
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditError, setAuditError] = useState<string | null>(null);

  // Item #23: Mandatory archive product confirmation modal
  const [archiveTarget, setArchiveTarget] = useState<ProductDto | null>(null);
  const [archiving, setArchiving] = useState(false);

  // Item #24: Add New Category modal
  const [categoryModalOpen, setCategoryModalOpen] = useState(false);
  const [newCategoryName, setNewCategoryName] = useState('');
  const [savingCategory, setSavingCategory] = useState(false);
  const [categoryError, setCategoryError] = useState<string | null>(null);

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
  const pagedProducts = paginate(filteredProducts, page, PRODUCTS_PER_PAGE);

  const handleToggleStock = async (product: ProductDto) => {
    try {
      const updated = await apiFetch<ProductDto>(`/api/v1/admin/products/${product.id}`, {
        method: 'PUT',
        body: JSON.stringify({ is_available: !product.is_available }),
      });
      setProducts((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to toggle stock status.');
    }
  };

  const handleConfirmArchiveProduct = async () => {
    if (!archiveTarget) return;
    setArchiving(true);
    setError(null);
    try {
      await apiFetch(`/api/v1/admin/products/${archiveTarget.id}`, { method: 'DELETE' });
      setProducts((prev) => prev.filter((p) => p.id !== archiveTarget.id));
      setArchiveTarget(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to archive product.');
    } finally {
      setArchiving(false);
    }
  };

  const handleCreateCategory = async (name: string): Promise<CategoryDto> => {
    const created = await apiFetch<CategoryDto>('/api/v1/admin/categories', {
      method: 'POST',
      body: JSON.stringify({ name }),
    });
    setCategories((prev) => [...prev, created]);
    return created;
  };

  const handleSubmitCategoryModal = async (event: React.FormEvent) => {
    event.preventDefault();
    const trimmed = newCategoryName.trim();
    if (!trimmed) {
      setCategoryError('Category name is required.');
      return;
    }
    setSavingCategory(true);
    setCategoryError(null);
    try {
      await handleCreateCategory(trimmed);
      setNewCategoryName('');
      setCategoryModalOpen(false);
    } catch (err) {
      setCategoryError(err instanceof Error ? err.message : 'Unable to create category.');
    } finally {
      setSavingCategory(false);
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
        logs.map((l) => {
          const human = formatProductAuditHuman(l);
          return {
            id: l.id,
            action: human.actionLabel,
            actorLabel: l.actor_username ?? 'Staff',
            actorFullName: l.actor_full_name || l.actor_username || 'Staff',
            actorRole: l.actor_role,
            createdAt: l.created_at,
            summary: human.summary,
            details: human.details,
          };
        }),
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
      staffRole={user?.role}
      onLogout={() => void logout()}
      headerActions={
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            leftIcon={<FolderPlus className="w-4 h-4" aria-hidden="true" />}
            onClick={() => {
              setNewCategoryName('');
              setCategoryError(null);
              setCategoryModalOpen(true);
            }}
          >
            Add New Category
          </Button>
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
        </div>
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
            <p className="text-xs font-semibold text-text-secondary">Out of Stock</p>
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
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
                placeholder="Search products..."
                className="w-full h-[40px] pl-9 pr-3 rounded-sm bg-surface-subtle border border-border-subtle text-sm text-text-primary"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Filter by category"
                value={categoryFilter}
                onChange={(e) => {
                  setCategoryFilter(e.target.value);
                  setPage(1);
                }}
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
                onChange={(e) => {
                  setStockFilter(e.target.value as 'ALL' | 'IN_STOCK' | 'SOLD_OUT');
                  setPage(1);
                }}
                className="h-[40px] px-3 rounded-sm bg-surface border border-border-strong text-xs font-semibold text-text-primary"
              >
                <option value="ALL">All Stock States</option>
                <option value="IN_STOCK">In Stock</option>
                <option value="SOLD_OUT">Out of Stock</option>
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
                  setPage(1);
                }}
              />
            </div>
          ) : (
            <>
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
                  {pagedProducts.items.map((product) => (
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
                        <StatusPill status={product.is_available ? 'In Stock' : 'Out of Stock'} />
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <RowActionMenu
                          ariaLabel={`Actions for ${product.name}`}
                          triggerTestId={`product-actions-${product.id}`}
                          items={[
                            {
                              id: 'edit',
                              label: 'Edit',
                              icon: <Pencil className="w-3.5 h-3.5" aria-hidden="true" />,
                              testId: `product-menu-edit-${product.id}`,
                              onClick: () => {
                                setEditingProduct(product);
                                setFormError(null);
                                setFormOpen(true);
                              },
                            },
                            {
                              id: 'toggle-stock',
                              label: product.is_available ? 'Mark Out of Stock' : 'Mark Available',
                              icon: <Power className="w-3.5 h-3.5" aria-hidden="true" />,
                              testId: `product-menu-toggle-${product.id}`,
                              onClick: () => void handleToggleStock(product),
                            },
                            {
                              id: 'audit',
                              label: 'Audit History',
                              icon: <History className="w-3.5 h-3.5" aria-hidden="true" />,
                              testId: `product-menu-audit-${product.id}`,
                              onClick: () => void loadProductAudit(product),
                            },
                            {
                              id: 'archive',
                              label: 'Archive / Delete',
                              icon: <Archive className="w-3.5 h-3.5" aria-hidden="true" />,
                              danger: true,
                              dividerBefore: true,
                              testId: `product-menu-archive-${product.id}`,
                              onClick: () => setArchiveTarget(product),
                            },
                          ]}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination
              name="products"
              page={pagedProducts.page}
              totalPages={pagedProducts.totalPages}
              total={pagedProducts.total}
              from={pagedProducts.from}
              to={pagedProducts.to}
              onPageChange={setPage}
            />
            </>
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
        onCreateCategory={handleCreateCategory}
        onSubmit={handleSaveProduct}
      />

      <AuditDrawer
        open={Boolean(auditProduct)}
        onClose={() => setAuditProduct(null)}
        title={auditProduct ? `Product Audit — ${auditProduct.name}` : 'Product Audit'}
        subtitle="Immutable product audit trail — readable change history"
        loading={auditLoading}
        error={auditError}
        onRetry={auditProduct ? () => void loadProductAudit(auditProduct) : undefined}
        entries={auditEntries}
      />

      {/* Item #24: Add New Category Modal */}
      <Modal
        open={categoryModalOpen}
        onClose={() => setCategoryModalOpen(false)}
        title="Add New Category"
        description="Categories organize products across /menu, Cashier POS, and Admin reporting."
        maxWidthClass="max-w-[420px]"
        footer={
          <>
            <Button
              variant="secondary"
              onClick={() => setCategoryModalOpen(false)}
              disabled={savingCategory}
            >
              Cancel
            </Button>
            <DisabledReasonTooltip
              disabled={newCategoryName.trim().length < 2}
              reasons={
                newCategoryName.trim().length < 2
                  ? ['Category name must be at least 2 characters']
                  : []
              }
              testId="category-create-disabled-tooltip"
            >
              <Button
                type="submit"
                form="admin-category-form"
                variant="primary"
                disabled={newCategoryName.trim().length < 2}
                loading={savingCategory}
              >
                Create Category
              </Button>
            </DisabledReasonTooltip>
          </>
        }
      >
        <form
          id="admin-category-form"
          onSubmit={(e) => void handleSubmitCategoryModal(e)}
          className="space-y-3"
        >
          {categoryError ? <ErrorBanner message={categoryError} /> : null}
          <div>
            <label
              htmlFor="new-category-name"
              className="block text-xs font-semibold text-text-primary mb-1.5"
            >
              Category Name
            </label>
            <input
              id="new-category-name"
              type="text"
              maxLength={80}
              value={newCategoryName}
              onChange={(e) => setNewCategoryName(e.target.value)}
              placeholder="e.g. Tea & Matcha, Cold Brew"
              className="w-full h-[44px] px-3 rounded-sm border border-border-strong bg-surface text-sm text-text-primary"
            />
          </div>
        </form>
      </Modal>

      {/* Item #23: Mandatory Archive Product Confirmation Modal */}
      <Modal
        open={Boolean(archiveTarget)}
        onClose={() => setArchiveTarget(null)}
        title={archiveTarget ? `Archive Product — ${archiveTarget.name}?` : 'Archive Product'}
        description="Archived products are hidden from /menu and Cashier POS while preserving historical order items and audit trails."
        maxWidthClass="max-w-[420px]"
        footer={
          archiveTarget ? (
            <>
              <Button
                variant="secondary"
                onClick={() => setArchiveTarget(null)}
                disabled={archiving}
              >
                Cancel
              </Button>
              <Button
                variant="destructive"
                loading={archiving}
                onClick={() => void handleConfirmArchiveProduct()}
              >
                Confirm Archive
              </Button>
            </>
          ) : undefined
        }
      >
        {archiveTarget ? (
          <div data-testid="archive-product-modal" className="text-sm text-text-secondary">
            Are you sure you want to archive{' '}
            <strong className="text-text-primary">{archiveTarget.name}</strong>? You can still
            inspect its immutable audit history anytime.
          </div>
        ) : null}
      </Modal>
    </AdminShell>
  );
}
