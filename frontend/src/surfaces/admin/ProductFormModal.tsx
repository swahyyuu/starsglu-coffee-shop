import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import { ImagePlus, Plus, Trash2 } from 'lucide-react';
import type {
  CategoryDto,
  OptionSelectionType,
  ProductDto,
} from '@starsglu/contracts';
import { Button, DisabledReasonTooltip, ErrorBanner, Modal } from '../../shared/components';

const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
const ALLOWED_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

const PRESET_PRODUCT_IMAGES = [
  { label: 'Cappuccino Latte', url: '/images/cappuccino-latte.svg' },
  { label: 'Signature Latte', url: '/images/signature-latte.svg' },
  { label: 'Americano', url: '/images/americano.svg' },
  { label: 'Matcha Latte', url: '/images/matcha-latte.svg' },
  { label: 'Butter Croissant', url: '/images/butter-croissant.svg' },
] as const;

export interface EditableOptionDraft {
  id: string;
  name: string;
  price_delta_idr: string;
  is_available: boolean;
}

export interface EditableOptionGroupDraft {
  id: string;
  name: string;
  selection_type: OptionSelectionType;
  is_required: boolean;
  options: EditableOptionDraft[];
}

export interface ProductFormSubmitPayload {
  category_id: string;
  name: string;
  description: string;
  price_idr: number;
  is_available: boolean;
  image_url: string | null;
  imageFile: File | null;
  option_groups: ProductDto['option_groups'];
}

export interface ProductFormModalProps {
  open: boolean;
  onClose: () => void;
  categories: CategoryDto[];
  editingProduct: ProductDto | null;
  saving: boolean;
  serverError: string | null;
  onCreateCategory?: (name: string) => Promise<CategoryDto>;
  onSubmit: (payload: ProductFormSubmitPayload) => Promise<void>;
}

function createInitialGroups(product: ProductDto | null): EditableOptionGroupDraft[] {
  if (!product) return [];
  return product.option_groups.map((g) => ({
    id: g.id,
    name: g.name,
    selection_type: g.selection_type,
    is_required: g.is_required,
    options: g.options.map((o) => ({
      id: o.id,
      name: o.name,
      price_delta_idr: String(o.price_delta_idr),
      is_available: o.is_available,
    })),
  }));
}

export function ProductFormModal({
  open,
  onClose,
  categories,
  editingProduct,
  saving,
  serverError,
  onCreateCategory,
  onSubmit,
}: ProductFormModalProps) {
  const [name, setName] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [inlineCategoryOpen, setInlineCategoryOpen] = useState(false);
  const [inlineCategoryName, setInlineCategoryName] = useState('');
  const [creatingCategory, setCreatingCategory] = useState(false);
  const [inlineCategoryError, setInlineCategoryError] = useState<string | null>(null);
  const [description, setDescription] = useState('');
  const [priceIdr, setPriceIdr] = useState('30000');
  const [isAvailable, setIsAvailable] = useState(true);
  const [imageUrl, setImageUrl] = useState<string>('/images/signature-latte.svg');
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [imageError, setImageError] = useState<string | null>(null);
  const [optionGroups, setOptionGroups] = useState<EditableOptionGroupDraft[]>([]);
  const [validationError, setValidationError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setName(editingProduct?.name ?? '');
    setCategoryId(editingProduct?.category_id ?? categories[0]?.id ?? '');
    setInlineCategoryOpen(false);
    setInlineCategoryName('');
    setInlineCategoryError(null);
    setDescription(editingProduct?.description ?? '');
    setPriceIdr(editingProduct ? String(editingProduct.price_idr) : '30000');
    setIsAvailable(editingProduct?.is_available ?? true);
    setImageUrl(editingProduct?.image_url ?? '/images/signature-latte.svg');
    setImageFile(null);
    setImageError(null);
    setOptionGroups(createInitialGroups(editingProduct));
    setValidationError(null);
  }, [open, editingProduct, categories]);

  const handleInlineCreateCategory = async () => {
    if (!onCreateCategory) return;
    const trimmed = inlineCategoryName.trim();
    if (!trimmed) {
      setInlineCategoryError('Category name is required.');
      return;
    }
    setCreatingCategory(true);
    setInlineCategoryError(null);
    try {
      const created = await onCreateCategory(trimmed);
      setCategoryId(created.id);
      setInlineCategoryName('');
      setInlineCategoryOpen(false);
    } catch (err) {
      setInlineCategoryError(err instanceof Error ? err.message : 'Unable to create category.');
    } finally {
      setCreatingCategory(false);
    }
  };

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0] ?? null;
    setImageError(null);
    if (!file) {
      setImageFile(null);
      return;
    }
    if (!ALLOWED_MIME_TYPES.has(file.type)) {
      setImageError('Only JPG, PNG, or WebP images are allowed (max 2MB).');
      setImageFile(null);
      return;
    }
    if (file.size > MAX_IMAGE_BYTES) {
      setImageError('Image file exceeds the 2MB maximum size limit.');
      setImageFile(null);
      return;
    }
    setImageFile(file);
  };

  const handleAddGroup = () => {
    setOptionGroups((prev) => [
      ...prev,
      {
        id: crypto.randomUUID(),
        name: '',
        selection_type: 'SINGLE',
        is_required: true,
        options: [
          { id: crypto.randomUUID(), name: '', price_delta_idr: '0', is_available: true },
        ],
      },
    ]);
  };

  const handleRemoveGroup = (groupId: string) => {
    setOptionGroups((prev) => prev.filter((g) => g.id !== groupId));
  };

  const handleAddOption = (groupId: string) => {
    setOptionGroups((prev) =>
      prev.map((g) =>
        g.id === groupId
          ? {
              ...g,
              options: [
                ...g.options,
                { id: crypto.randomUUID(), name: '', price_delta_idr: '0', is_available: true },
              ],
            }
          : g,
      ),
    );
  };

  const handleRemoveOption = (groupId: string, optionId: string) => {
    setOptionGroups((prev) =>
      prev.map((g) =>
        g.id === groupId ? { ...g, options: g.options.filter((o) => o.id !== optionId) } : g,
      ),
    );
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setValidationError(null);

    const trimmedName = name.trim();
    const parsedPrice = Number.parseInt(priceIdr, 10);

    if (!trimmedName) {
      setValidationError('Product name is required.');
      return;
    }
    if (!categoryId) {
      setValidationError('Please select a category.');
      return;
    }
    if (!Number.isSafeInteger(parsedPrice) || parsedPrice < 1000) {
      setValidationError('Base price must be an integer >= Rp 1.000.');
      return;
    }
    if (imageError) {
      setValidationError(imageError);
      return;
    }

    for (let idx = 0; idx < optionGroups.length; idx += 1) {
      const group = optionGroups[idx]!;
      const groupLabel = group.name.trim();
      if (!groupLabel) {
        setValidationError(`Option group #${idx + 1} name is required.`);
        return;
      }
      if (group.options.length === 0) {
        setValidationError(`Option group "${groupLabel}" must include at least one choice.`);
        return;
      }
      if (group.options.some((opt) => !opt.name.trim())) {
        setValidationError(`All option choice labels in "${groupLabel}" are required.`);
        return;
      }
    }

    const tempProductId = editingProduct?.id ?? crypto.randomUUID();
    const normalizedGroups: ProductDto['option_groups'] = optionGroups.map((g, gIdx) => ({
      id: g.id,
      product_id: tempProductId,
      name: g.name.trim(),
      selection_type: g.selection_type,
      is_required: g.is_required,
      display_order: gIdx + 1,
      options: g.options.map((o, oIdx) => {
        const delta = Number.parseInt(o.price_delta_idr || '0', 10);
        return {
          id: o.id,
          group_id: g.id,
          name: o.name.trim(),
          price_delta_idr: Number.isSafeInteger(delta) && delta >= 0 ? delta : 0,
          is_available: o.is_available,
          display_order: oIdx + 1,
        };
      }),
    }));

    await onSubmit({
      category_id: categoryId,
      name: trimmedName,
      description: description.trim(),
      price_idr: parsedPrice,
      is_available: isAvailable,
      image_url: imageUrl.trim() || null,
      imageFile,
      option_groups: normalizedGroups,
    });
  };

  const trimmedName = name.trim();
  const parsedPrice = Number.parseInt(priceIdr, 10);
  const priceValid = Number.isSafeInteger(parsedPrice) && parsedPrice >= 1000;

  const productDisabledReasons: string[] = [];
  if (!trimmedName) {
    productDisabledReasons.push('Product name is required');
  }
  if (!categoryId) {
    productDisabledReasons.push('Category selection is required');
  }
  if (!priceValid) {
    productDisabledReasons.push('Base price must be an integer >= Rp 1.000');
  }
  if (imageError) {
    productDisabledReasons.push(imageError);
  }
  for (let idx = 0; idx < optionGroups.length; idx += 1) {
    const group = optionGroups[idx]!;
    const groupLabel = group.name.trim();
    if (!groupLabel) {
      productDisabledReasons.push(`Option group #${idx + 1} name is required`);
    } else if (group.options.length === 0) {
      productDisabledReasons.push(`Option group "${groupLabel}" needs at least one choice`);
    } else if (group.options.some((opt) => !opt.name.trim())) {
      productDisabledReasons.push(`All option choice labels in "${groupLabel}" are required`);
    }
  }
  const canSubmitProduct = productDisabledReasons.length === 0;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={editingProduct ? `Edit Product — ${editingProduct.name}` : 'Add New Product'}
      description="Configure catalog pricing in integer IDR, MinIO media (<= 2MB), and structured modifier groups."
      maxWidthClass="max-w-[640px]"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <DisabledReasonTooltip
            disabled={!canSubmitProduct}
            reasons={productDisabledReasons}
            testId="product-save-disabled-tooltip"
          >
            <Button
              type="submit"
              form="admin-product-form"
              variant="primary"
              disabled={!canSubmitProduct}
              loading={saving}
            >
              Save Product
            </Button>
          </DisabledReasonTooltip>
        </>
      }
    >
      <form id="admin-product-form" onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
        {serverError || validationError ? (
          <ErrorBanner message={serverError ?? validationError ?? ''} />
        ) : null}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="sm:col-span-2">
            <label htmlFor="prod-name" className="block text-xs font-semibold text-text-primary mb-1.5">
              Product Name
            </label>
            <input
              id="prod-name"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={120}
              placeholder="e.g. StarsGlu Signature Latte"
              className="w-full h-[44px] px-3 rounded-sm bg-surface border border-border-strong text-sm text-text-primary"
            />
          </div>

          <div>
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <label htmlFor="prod-category" className="block text-xs font-semibold text-text-primary">
                Category
              </label>
              {onCreateCategory ? (
                <button
                  type="button"
                  onClick={() => {
                    setInlineCategoryOpen((prev) => !prev);
                    setInlineCategoryError(null);
                  }}
                  className="text-xs font-semibold text-accent-text hover:underline cursor-pointer"
                >
                  {inlineCategoryOpen ? 'Close' : '+ New Category'}
                </button>
              ) : null}
            </div>
            <select
              id="prod-category"
              value={categoryId}
              onChange={(e) => setCategoryId(e.target.value)}
              className="w-full h-[44px] px-3 rounded-sm bg-surface border border-border-strong text-sm text-text-primary"
            >
              {categories.map((cat) => (
                <option key={cat.id} value={cat.id}>
                  {cat.name}
                </option>
              ))}
            </select>
            {inlineCategoryOpen ? (
              <div className="mt-2 rounded-sm border border-border-subtle bg-surface-subtle p-2.5 space-y-2">
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    aria-label="New category name"
                    maxLength={80}
                    value={inlineCategoryName}
                    onChange={(e) => setInlineCategoryName(e.target.value)}
                    placeholder="New category name"
                    className="flex-1 h-[36px] px-2.5 rounded-sm border border-border-strong bg-surface text-xs text-text-primary"
                  />
                  <Button
                    type="button"
                    variant="primary"
                    size="sm"
                    loading={creatingCategory}
                    onClick={() => void handleInlineCreateCategory()}
                  >
                    Create
                  </Button>
                </div>
                {inlineCategoryError ? (
                  <p role="alert" className="text-[11px] font-medium text-status-danger-text">
                    {inlineCategoryError}
                  </p>
                ) : null}
              </div>
            ) : null}
          </div>

          <div>
            <label htmlFor="prod-price" className="block text-xs font-semibold text-text-primary mb-1.5">
              Base Price (IDR)
            </label>
            <input
              id="prod-price"
              type="number"
              min={1000}
              step={500}
              value={priceIdr}
              onChange={(e) => setPriceIdr(e.target.value)}
              className="w-full h-[44px] px-3 rounded-sm bg-surface border border-border-strong text-sm text-text-primary tabular-nums"
            />
          </div>

          <div className="sm:col-span-2">
            <label htmlFor="prod-desc" className="block text-xs font-semibold text-text-primary mb-1.5">
              Description
            </label>
            <textarea
              id="prod-desc"
              rows={2}
              maxLength={500}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Short tasting notes shown on /menu"
              className="w-full px-3 py-2 rounded-sm bg-surface border border-border-strong text-sm text-text-primary"
            />
          </div>
        </div>

        {/* Media Selection + MinIO Upload */}
        <div className="rounded-md bg-surface-subtle/60 border border-border-subtle p-3.5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-text-primary">
              <ImagePlus className="w-4 h-4 text-accent-text" strokeWidth={1.75} aria-hidden="true" />
              <span>Product Image (MinIO S3 · JPG/PNG/WebP &le; 2MB)</span>
            </span>

            <label className="inline-flex items-center gap-2 text-xs font-semibold text-text-primary cursor-pointer">
              <input
                type="checkbox"
                checked={isAvailable}
                onChange={(e) => setIsAvailable(e.target.checked)}
                className="w-4 h-4 accent-[var(--color-storm-green)]"
              />
              <span>Available (In Stock)</span>
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="prod-preset-img" className="block text-xs text-text-secondary mb-1">
                Catalog Thumbnail Preset
              </label>
              <select
                id="prod-preset-img"
                value={imageUrl}
                onChange={(e) => setImageUrl(e.target.value)}
                className="w-full h-[40px] px-2.5 rounded-sm bg-surface border border-border-strong text-xs text-text-primary"
              >
                {PRESET_PRODUCT_IMAGES.map((img) => (
                  <option key={img.url} value={img.url}>
                    {img.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="prod-file-upload" className="block text-xs text-text-secondary mb-1">
                Or Upload Image File
              </label>
              <input
                id="prod-file-upload"
                type="file"
                accept="image/jpeg,image/png,image/webp"
                onChange={handleFileChange}
                className="block w-full text-xs text-text-secondary file:mr-2 file:py-1.5 file:px-3 file:rounded-sm file:border file:border-border-strong file:bg-surface file:text-xs file:font-semibold file:text-text-primary"
              />
            </div>
          </div>

          {imageFile ? (
            <p className="text-xs text-status-success-text font-medium">
              Ready to upload: {imageFile.name} ({Math.round(imageFile.size / 1024)} KB)
            </p>
          ) : null}
          {imageError ? (
            <p role="alert" className="text-xs text-status-danger-text font-medium">
              {imageError}
            </p>
          ) : null}
        </div>

        {/* Structured Option Groups */}
        <div className="space-y-3 pt-1">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-text-primary">
              Modifier Option Groups ({optionGroups.length})
            </h3>
            <Button
              variant="secondary"
              size="sm"
              leftIcon={<Plus className="w-3.5 h-3.5" aria-hidden="true" />}
              onClick={handleAddGroup}
            >
              Add Option Group
            </Button>
          </div>

          <div
            data-testid="option-group-helper-notes"
            className="rounded-md bg-surface-subtle/70 border border-border-subtle px-3 py-2 text-[11px] text-text-secondary space-y-1"
          >
            <p>
              <strong className="text-text-primary">Single vs. Multi-Select:</strong>{' '}
              <code>SINGLE</code> allows 1 choice (e.g. Hot/Iced); <code>MULTIPLE</code> allows any
              number of add-ons.
            </p>
            <p>
              <strong className="text-text-primary">Extra Price (IDR) &amp; Checkout Display:</strong>{' '}
              Set surcharge per choice (<code>0</code> for free). Selected labels and price deltas
              appear on <code>/menu</code>, cart, and order receipts.
            </p>
          </div>

          {optionGroups.length === 0 ? (
            <p className="text-xs text-text-muted">
              No modifier groups configured. Add Temperature, Cup Size, or paid Add-Ons if needed.
            </p>
          ) : (
            <div className="space-y-3">
              {optionGroups.map((group) => (
                <div
                  key={group.id}
                  className="rounded-md border border-border-subtle bg-surface p-3 space-y-2.5"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="text"
                      aria-label="Option group name"
                      value={group.name}
                      onChange={(e) =>
                        setOptionGroups((prev) =>
                          prev.map((g) => (g.id === group.id ? { ...g, name: e.target.value } : g)),
                        )
                      }
                      placeholder="e.g., Temperature, Sweetness, Size"
                      className="flex-1 min-w-[140px] h-[36px] px-2.5 rounded-sm border border-border-strong text-xs placeholder:text-text-muted"
                    />
                    <select
                      aria-label="Selection type"
                      value={group.selection_type}
                      onChange={(e) =>
                        setOptionGroups((prev) =>
                          prev.map((g) =>
                            g.id === group.id
                              ? { ...g, selection_type: e.target.value as OptionSelectionType }
                              : g,
                          ),
                        )
                      }
                      className="h-[36px] px-2 rounded-sm border border-border-strong text-xs bg-surface"
                    >
                      <option value="SINGLE">SINGLE</option>
                      <option value="MULTIPLE">MULTIPLE</option>
                    </select>
                    <label className="inline-flex items-center gap-1.5 text-xs text-text-secondary">
                      <input
                        type="checkbox"
                        checked={group.is_required}
                        onChange={(e) =>
                          setOptionGroups((prev) =>
                            prev.map((g) =>
                              g.id === group.id ? { ...g, is_required: e.target.checked } : g,
                            ),
                          )
                        }
                      />
                      <span>Required</span>
                    </label>
                    <button
                      type="button"
                      aria-label={`Remove option group ${group.name.trim() || 'item'}`}
                      onClick={() => handleRemoveGroup(group.id)}
                      className="inline-flex items-center justify-center w-8 h-8 rounded-sm text-status-danger-text hover:bg-status-danger-bg cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  </div>

                  <p className="text-[11px] text-text-muted">
                    {group.selection_type === 'SINGLE'
                      ? `Single-select (${group.is_required ? 'required before adding to cart' : 'optional'})`
                      : `Multi-select add-ons (${group.is_required ? 'at least 1 required' : 'optional'})`}
                    {' · Enter extra IDR price delta per choice (0 = included).'}
                  </p>

                  <div className="space-y-1.5 pl-2 border-l-2 border-border-subtle">
                    {group.options.map((opt) => (
                      <div key={opt.id} className="flex items-center gap-2">
                        <input
                          type="text"
                          aria-label="Option choice name"
                          value={opt.name}
                          onChange={(e) =>
                            setOptionGroups((prev) =>
                              prev.map((g) =>
                                g.id === group.id
                                  ? {
                                      ...g,
                                      options: g.options.map((o) =>
                                        o.id === opt.id ? { ...o, name: e.target.value } : o,
                                      ),
                                    }
                                  : g,
                              ),
                            )
                          }
                          placeholder="e.g., Hot, Iced, Less Sugar"
                          className="flex-1 h-[34px] px-2.5 rounded-sm border border-border-strong text-xs placeholder:text-text-muted"
                        />
                        <input
                          type="number"
                          min={0}
                          step={500}
                          aria-label="Option price delta IDR"
                          value={opt.price_delta_idr}
                          onChange={(e) =>
                            setOptionGroups((prev) =>
                              prev.map((g) =>
                                g.id === group.id
                                  ? {
                                      ...g,
                                      options: g.options.map((o) =>
                                        o.id === opt.id
                                          ? { ...o, price_delta_idr: e.target.value }
                                          : o,
                                      ),
                                    }
                                  : g,
                              ),
                            )
                          }
                          placeholder="+Rp 0"
                          className="w-24 h-[34px] px-2 rounded-sm border border-border-strong text-xs tabular-nums"
                        />
                        <button
                          type="button"
                          aria-label={`Remove option ${opt.name || 'item'}`}
                          onClick={() => handleRemoveOption(group.id, opt.id)}
                          className="inline-flex items-center justify-center w-7 h-7 rounded-sm text-text-muted hover:text-status-danger-text cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    ))}
                    <button
                      type="button"
                      onClick={() => handleAddOption(group.id)}
                      className="text-xs font-semibold text-accent-text hover:underline cursor-pointer pt-0.5"
                    >
                      + Add option choice
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </form>
    </Modal>
  );
}
