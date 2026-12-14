import type { FastifyBaseLogger } from 'fastify';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import {
  type CategoryDto,
  type MenuResponse,
  type OptionDto,
  type OptionGroupDto,
  type ProductAuditLogDto,
  type ProductDto,
  type StaffUserDto,
  type TableDto,
} from '@starsglu/contracts';
import { withTransaction } from '../../infra/db.js';
import { AppError } from '../../infra/errors.js';
import { validateImageMagicBytes, type ObjectStorage } from '../../infra/minio.js';
import { getServiceChargeIdr } from '../settings/settings.service.js';

const MAX_IMAGE_BYTES = 2 * 1024 * 1024;

export function validateProductImageUrl(
  rawUrl: string | null | undefined,
): string | null | undefined {
  if (rawUrl === undefined) return undefined;
  if (rawUrl === null) return null;
  const trimmed = rawUrl.trim();
  if (trimmed === '') return null;
  if (/[\r\n\0]/.test(trimmed)) {
    throw new AppError(400, 'VALIDATION_ERROR', 'image_url contains invalid control characters.');
  }
  if (trimmed.startsWith('/images/') && trimmed.length > '/images/'.length) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return trimmed;
    }
  } catch {
    // Fall through to uniform 400 VALIDATION_ERROR below
  }
  throw new AppError(
    400,
    'VALIDATION_ERROR',
    'image_url must be a relative /images/ path or an http(s) URL.',
  );
}

interface CategoryRow {
  id: string;
  name: string;
  slug: string;
  display_order: number;
  is_active: boolean;
}

interface ProductRow {
  id: string;
  category_id: string;
  category_name: string;
  name: string;
  description: string;
  price_idr: number;
  image_key: string | null;
  image_url: string | null;
  is_available: boolean;
  archived_at: Date | string | null;
}

interface OptionGroupRow {
  id: string;
  product_id: string;
  name: string;
  selection_type: 'SINGLE' | 'MULTIPLE';
  is_required: boolean;
  display_order: number;
}

interface OptionRow {
  id: string;
  group_id: string;
  name: string;
  price_delta_idr: number;
  is_available: boolean;
  display_order: number;
}

interface ProductAuditRow {
  id: string;
  product_id: string;
  actor_user_id: string | null;
  actor_username: string | null;
  actor_full_name: string;
  actor_role: string;
  action: string;
  before_snapshot_json: Record<string, unknown> | null;
  after_snapshot_json: Record<string, unknown> | null;
  created_at: Date | string;
}

const createCategorySchema = z.object({
  name: z.string().trim().min(1, 'Category name is required.').max(80),
  display_order: z.number().int().min(0).optional(),
  is_active: z.boolean().optional(),
});

const updateCategorySchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  display_order: z.number().int().min(0).optional(),
  is_active: z.boolean().optional(),
});

const uuidField = z.string().uuid();

const optionInputSchema = z.object({
  id: uuidField.optional(),
  name: z.string().trim().min(1).max(80),
  price_delta_idr: z.number().int().min(0).default(0),
  is_available: z.boolean().default(true),
  display_order: z.number().int().min(0).optional(),
});

const optionGroupInputSchema = z.object({
  id: uuidField.optional(),
  name: z.string().trim().min(1).max(80),
  selection_type: z.enum(['SINGLE', 'MULTIPLE']),
  is_required: z.boolean().default(false),
  display_order: z.number().int().min(0).optional(),
  options: z
    .array(optionInputSchema)
    .min(1, 'Each option group must include at least one choice.'),
});

const createProductSchema = z.object({
  category_id: uuidField,
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(500).default(''),
  price_idr: z.number().int().min(1000, 'Base price must be at least Rp 1.000.'),
  is_available: z.boolean().default(true),
  image_key: z.string().trim().max(255).nullable().optional(),
  image_url: z.string().trim().max(500).nullable().optional(),
  option_groups: z.array(optionGroupInputSchema).default([]),
});

const updateProductSchema = z.object({
  category_id: uuidField.optional(),
  name: z.string().trim().min(1).max(120).optional(),
  description: z.string().trim().max(500).optional(),
  price_idr: z.number().int().min(1000, 'Base price must be at least Rp 1.000.').optional(),
  is_available: z.boolean().optional(),
  image_key: z.string().trim().max(255).nullable().optional(),
  image_url: z.string().trim().max(500).nullable().optional(),
  option_groups: z.array(optionGroupInputSchema).optional(),
});

const availabilitySchema = z.object({
  is_available: z.boolean(),
});

type OptionGroupInput = z.infer<typeof optionGroupInputSchema>;

function assertValidUuid(id: string, label: string): string {
  const parsed = uuidField.safeParse(id);
  if (!parsed.success) {
    throw new AppError(400, 'VALIDATION_ERROR', `Invalid ${label}.`);
  }
  return parsed.data;
}

function slugifyCategory(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');
}

function mapCategoryRow(row: CategoryRow): CategoryDto {
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    display_order: row.display_order,
    is_active: row.is_active,
  };
}

function buildProductSnapshot(product: ProductDto): Record<string, unknown> {
  return {
    id: product.id,
    category_id: product.category_id,
    category_name: product.category_name,
    name: product.name,
    description: product.description,
    price_idr: product.price_idr,
    image_key: product.image_key,
    image_url: product.image_url,
    is_available: product.is_available,
    option_groups: product.option_groups,
  };
}

async function writeProductAuditLog(
  client: PoolClient,
  params: {
    productId: string;
    actor: StaffUserDto;
    action: string;
    beforeSnapshot: Record<string, unknown> | null;
    afterSnapshot: Record<string, unknown> | null;
  },
): Promise<void> {
  await client.query(
    `INSERT INTO product_audit_logs (
       product_id, actor_user_id, actor_role, action, before_snapshot_json, after_snapshot_json
     ) VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb)`,
    [
      params.productId,
      params.actor.id,
      params.actor.role,
      params.action,
      params.beforeSnapshot ? JSON.stringify(params.beforeSnapshot) : null,
      params.afterSnapshot ? JSON.stringify(params.afterSnapshot) : null,
    ],
  );
}

async function insertOptionGroups(
  client: PoolClient,
  productId: string,
  groups: OptionGroupInput[],
): Promise<void> {
  for (let gIdx = 0; gIdx < groups.length; gIdx += 1) {
    const group = groups[gIdx]!;
    const groupRes = await client.query<{ id: string }>(
      `INSERT INTO product_option_groups (
         product_id, name, selection_type, is_required, display_order
       ) VALUES ($1, $2, $3, $4, $5)
       RETURNING id`,
      [
        productId,
        group.name,
        group.selection_type,
        group.is_required,
        group.display_order ?? gIdx + 1,
      ],
    );
    const groupId = groupRes.rows[0]!.id;

    for (let oIdx = 0; oIdx < group.options.length; oIdx += 1) {
      const opt = group.options[oIdx]!;
      await client.query(
        `INSERT INTO product_options (
           group_id, name, price_delta_idr, is_available, display_order
         ) VALUES ($1, $2, $3, $4, $5)`,
        [
          groupId,
          opt.name,
          opt.price_delta_idr,
          opt.is_available,
          opt.display_order ?? oIdx + 1,
        ],
      );
    }
  }
}

async function loadProductsWithOptions(
  db: Pool | PoolClient,
  opts: {
    onlyActiveCategories?: boolean;
    productId?: string;
    orderBy?: 'recommended' | 'admin';
  } = {},
): Promise<ProductDto[]> {
  const conditions: string[] = ['p.archived_at IS NULL'];
  const params: unknown[] = [];

  if (opts.onlyActiveCategories) {
    conditions.push('c.is_active = TRUE');
  }
  if (opts.productId) {
    params.push(opts.productId);
    conditions.push(`p.id = $${params.length}`);
  }

  const orderClause =
    opts.orderBy === 'admin'
      ? 'p.created_at DESC, p.name ASC'
      : 'c.display_order ASC, p.created_at ASC, p.name ASC';

  const productRes = await db.query<ProductRow>(
    `SELECT p.id, p.category_id, c.name AS category_name, p.name, p.description,
            p.price_idr, p.image_key, p.image_url, p.is_available, p.archived_at
     FROM products p
     JOIN categories c ON c.id = p.category_id
     WHERE ${conditions.join(' AND ')}
     ORDER BY ${orderClause}`,
    params,
  );

  if (productRes.rows.length === 0) {
    return [];
  }

  const productIds = productRes.rows.map((r) => r.id);
  const groupRes = await db.query<OptionGroupRow>(
    `SELECT id, product_id, name, selection_type, is_required, display_order
     FROM product_option_groups
     WHERE product_id = ANY($1::uuid[])
     ORDER BY display_order ASC, name ASC`,
    [productIds],
  );

  const groupIds = groupRes.rows.map((g) => g.id);
  const optionRows: OptionRow[] =
    groupIds.length > 0
      ? (
          await db.query<OptionRow>(
            `SELECT id, group_id, name, price_delta_idr, is_available, display_order
             FROM product_options
             WHERE group_id = ANY($1::uuid[])
             ORDER BY display_order ASC, name ASC`,
            [groupIds],
          )
        ).rows
      : [];

  const optionsByGroup = new Map<string, OptionDto[]>();
  for (const row of optionRows) {
    const list = optionsByGroup.get(row.group_id) ?? [];
    list.push({
      id: row.id,
      group_id: row.group_id,
      name: row.name,
      price_delta_idr: row.price_delta_idr,
      is_available: row.is_available,
      display_order: row.display_order,
    });
    optionsByGroup.set(row.group_id, list);
  }

  const groupsByProduct = new Map<string, OptionGroupDto[]>();
  for (const row of groupRes.rows) {
    const list = groupsByProduct.get(row.product_id) ?? [];
    list.push({
      id: row.id,
      product_id: row.product_id,
      name: row.name,
      selection_type: row.selection_type,
      is_required: row.is_required,
      display_order: row.display_order,
      options: optionsByGroup.get(row.id) ?? [],
    });
    groupsByProduct.set(row.product_id, list);
  }

  return productRes.rows.map((row) => ({
    id: row.id,
    category_id: row.category_id,
    category_name: row.category_name,
    name: row.name,
    description: row.description,
    price_idr: row.price_idr,
    image_key: row.image_key,
    image_url: row.image_url,
    is_available: row.is_available,
    archived_at:
      row.archived_at === null
        ? null
        : row.archived_at instanceof Date
          ? row.archived_at.toISOString()
          : row.archived_at,
    option_groups: groupsByProduct.get(row.id) ?? [],
  }));
}

export interface MenuQueryFilters {
  q?: string;
  category?: string;
  inStock?: string;
  tag?: string;
  sort?: string;
}

export async function getPublicMenu(pool: Pool, filters: MenuQueryFilters): Promise<MenuResponse> {
  const [categoriesRes, allProducts, tablesRes, serviceChargeIdr] = await Promise.all([
    pool.query<CategoryRow>(
      `SELECT id, name, slug, display_order, is_active
       FROM categories
       WHERE is_active = TRUE
       ORDER BY display_order ASC, name ASC`,
    ),
    loadProductsWithOptions(pool, { onlyActiveCategories: true, orderBy: 'recommended' }),
    pool.query<TableDto>(
      `SELECT id, table_code, label, is_active
       FROM cafe_tables
       WHERE is_active = TRUE AND table_code NOT IN ('COUNTER', 'TAKE_AWAY')
       ORDER BY table_code ASC`,
    ),
    getServiceChargeIdr(pool),
  ]);

  const categories = categoriesRes.rows.map(mapCategoryRow);
  const q = (filters.q ?? '').trim().slice(0, 64).toLowerCase();
  const categoryFilter = (filters.category ?? '').trim();
  const inStock = filters.inStock === 'true';
  const tag = (filters.tag ?? '').trim().toLowerCase();
  const sort = filters.sort ?? 'recommended';

  let products = allProducts;

  if (q) {
    products = products.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.description.toLowerCase().includes(q) ||
        (p.category_name ?? '').toLowerCase().includes(q),
    );
  }

  if (categoryFilter && categoryFilter.toLowerCase() !== 'all') {
    const lowerCat = categoryFilter.toLowerCase();
    const matchedCat = categories.find(
      (c) =>
        c.id === categoryFilter ||
        c.name.toLowerCase() === lowerCat ||
        c.slug.toLowerCase() === lowerCat,
    );
    products = matchedCat
      ? products.filter((p) => p.category_id === matchedCat.id)
      : [];
  }

  if (inStock) {
    products = products.filter((p) => p.is_available);
  }

  if (tag) {
    products = products.filter((p) =>
      p.option_groups.some((g) => g.options.some((o) => o.name.toLowerCase() === tag)),
    );
  }

  if (sort === 'price_asc') {
    products = [...products].sort((a, b) => a.price_idr - b.price_idr);
  } else if (sort === 'price_desc') {
    products = [...products].sort((a, b) => b.price_idr - a.price_idr);
  }

  return {
    categories,
    products,
    tables: tablesRes.rows,
    service_charge_idr: serviceChargeIdr,
  };
}

export async function getAdminCatalog(pool: Pool): Promise<{
  categories: CategoryDto[];
  products: ProductDto[];
}> {
  const [categoriesRes, products] = await Promise.all([
    pool.query<CategoryRow>(
      `SELECT id, name, slug, display_order, is_active
       FROM categories
       ORDER BY display_order ASC, name ASC`,
    ),
    loadProductsWithOptions(pool, { onlyActiveCategories: false, orderBy: 'admin' }),
  ]);

  return {
    categories: categoriesRes.rows.map(mapCategoryRow),
    products,
  };
}

export async function listCategories(pool: Pool): Promise<CategoryDto[]> {
  const res = await pool.query<CategoryRow>(
    `SELECT id, name, slug, display_order, is_active
     FROM categories
     ORDER BY display_order ASC, name ASC`,
  );
  return res.rows.map(mapCategoryRow);
}

export async function createCategory(pool: Pool, rawBody: unknown): Promise<CategoryDto> {
  const parsed = createCategorySchema.safeParse(rawBody);
  if (!parsed.success) {
    throw new AppError(
      400,
      'INVALID_CATEGORY',
      parsed.error.issues[0]?.message ?? 'Category name is required.',
    );
  }

  const slug = slugifyCategory(parsed.data.name);
  if (!slug) {
    throw new AppError(400, 'INVALID_CATEGORY', 'Category name must contain alphanumeric characters.');
  }

  try {
    const res = await pool.query<CategoryRow>(
      `INSERT INTO categories (name, slug, display_order, is_active)
       VALUES (
         $1,
         $2,
         COALESCE($3, (SELECT COALESCE(MAX(display_order), 0) + 1 FROM categories)),
         COALESCE($4, TRUE)
       )
       RETURNING id, name, slug, display_order, is_active`,
      [parsed.data.name, slug, parsed.data.display_order ?? null, parsed.data.is_active ?? null],
    );
    return mapCategoryRow(res.rows[0]!);
  } catch (err) {
    const pgErr = err as { code?: string };
    if (pgErr.code === '23505') {
      throw new AppError(409, 'CATEGORY_EXISTS', 'Category already exists.');
    }
    throw err;
  }
}

export async function updateCategory(
  pool: Pool,
  categoryIdRaw: string,
  rawBody: unknown,
): Promise<CategoryDto> {
  const categoryId = assertValidUuid(categoryIdRaw, 'category ID');
  const parsed = updateCategorySchema.safeParse(rawBody);
  if (!parsed.success) {
    throw new AppError(
      400,
      'INVALID_CATEGORY',
      parsed.error.issues[0]?.message ?? 'Invalid category payload.',
    );
  }

  const existing = await pool.query<CategoryRow>(
    `SELECT id, name, slug, display_order, is_active FROM categories WHERE id = $1`,
    [categoryId],
  );
  const current = existing.rows[0];
  if (!current) {
    throw new AppError(404, 'CATEGORY_NOT_FOUND', 'Category not found.');
  }

  const nextName = parsed.data.name ?? current.name;
  const nextSlug = slugifyCategory(nextName);
  if (!nextSlug) {
    throw new AppError(400, 'INVALID_CATEGORY', 'Category name must contain alphanumeric characters.');
  }

  try {
    const updated = await pool.query<CategoryRow>(
      `UPDATE categories
       SET name = $2,
           slug = $3,
           display_order = COALESCE($4, display_order),
           is_active = COALESCE($5, is_active)
       WHERE id = $1
       RETURNING id, name, slug, display_order, is_active`,
      [
        categoryId,
        nextName,
        nextSlug,
        parsed.data.display_order ?? null,
        parsed.data.is_active ?? null,
      ],
    );
    return mapCategoryRow(updated.rows[0]!);
  } catch (err) {
    const pgErr = err as { code?: string };
    if (pgErr.code === '23505') {
      throw new AppError(409, 'CATEGORY_EXISTS', 'Category already exists.');
    }
    throw err;
  }
}

export async function createProduct(
  pool: Pool,
  actor: StaffUserDto,
  rawBody: unknown,
): Promise<ProductDto> {
  const parsed = createProductSchema.safeParse(rawBody);
  if (!parsed.success) {
    throw new AppError(
      400,
      'INVALID_PRODUCT',
      parsed.error.issues[0]?.message ?? 'Invalid product payload.',
      { issues: parsed.error.issues },
    );
  }

  const data = parsed.data;
  const validatedImageUrl = validateProductImageUrl(data.image_url);
  return withTransaction(pool, async (client) => {
    const catCheck = await client.query<{ id: string }>(
      `SELECT id FROM categories WHERE id = $1`,
      [data.category_id],
    );
    if (catCheck.rows.length === 0) {
      throw new AppError(404, 'CATEGORY_NOT_FOUND', 'Category not found.');
    }

    const insertRes = await client.query<{ id: string }>(
      `INSERT INTO products (
         category_id, name, description, price_idr, image_key, image_url, is_available
       ) VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING id`,
      [
        data.category_id,
        data.name,
        data.description,
        data.price_idr,
        data.image_key ?? null,
        validatedImageUrl ?? null,
        data.is_available,
      ],
    );
    const productId = insertRes.rows[0]!.id;

    await insertOptionGroups(client, productId, data.option_groups);

    const createdList = await loadProductsWithOptions(client, { productId });
    const created = createdList[0]!;

    await writeProductAuditLog(client, {
      productId: created.id,
      actor,
      action: 'PRODUCT_CREATED',
      beforeSnapshot: null,
      afterSnapshot: buildProductSnapshot(created),
    });

    return created;
  });
}

export async function updateProduct(
  pool: Pool,
  actor: StaffUserDto,
  productIdRaw: string,
  rawBody: unknown,
): Promise<ProductDto> {
  const productId = assertValidUuid(productIdRaw, 'product ID');
  const parsed = updateProductSchema.safeParse(rawBody);
  if (!parsed.success) {
    throw new AppError(
      400,
      'INVALID_PRODUCT',
      parsed.error.issues[0]?.message ?? 'Invalid product update payload.',
      { issues: parsed.error.issues },
    );
  }

  const data = parsed.data;
  const validatedImageUrl = validateProductImageUrl(data.image_url);
  return withTransaction(pool, async (client) => {
    const lockRes = await client.query<{ id: string }>(
      `SELECT id FROM products WHERE id = $1 AND archived_at IS NULL FOR UPDATE`,
      [productId],
    );
    if (lockRes.rows.length === 0) {
      throw new AppError(404, 'PRODUCT_NOT_FOUND', 'Product not found.');
    }

    const beforeList = await loadProductsWithOptions(client, { productId });
    const before = beforeList[0]!;

    if (data.category_id !== undefined) {
      const catCheck = await client.query<{ id: string }>(
        `SELECT id FROM categories WHERE id = $1`,
        [data.category_id],
      );
      if (catCheck.rows.length === 0) {
        throw new AppError(404, 'CATEGORY_NOT_FOUND', 'Category not found.');
      }
    }

    await client.query(
      `UPDATE products
       SET category_id = COALESCE($2, category_id),
           name = COALESCE($3, name),
           description = COALESCE($4, description),
           price_idr = COALESCE($5, price_idr),
           is_available = COALESCE($6, is_available),
           image_key = CASE WHEN $7::boolean THEN $8 ELSE image_key END,
           image_url = CASE WHEN $9::boolean THEN $10 ELSE image_url END,
           updated_at = NOW()
       WHERE id = $1`,
      [
        productId,
        data.category_id ?? null,
        data.name ?? null,
        data.description ?? null,
        data.price_idr ?? null,
        data.is_available ?? null,
        data.image_key !== undefined,
        data.image_key ?? null,
        validatedImageUrl !== undefined,
        validatedImageUrl ?? null,
      ],
    );

    if (data.option_groups !== undefined) {
      await client.query(`DELETE FROM product_option_groups WHERE product_id = $1`, [productId]);
      await insertOptionGroups(client, productId, data.option_groups);
    }

    const afterList = await loadProductsWithOptions(client, { productId });
    const after = afterList[0]!;

    await writeProductAuditLog(client, {
      productId,
      actor,
      action: 'PRODUCT_UPDATED',
      beforeSnapshot: buildProductSnapshot(before),
      afterSnapshot: buildProductSnapshot(after),
    });

    return after;
  });
}

export async function archiveProduct(
  pool: Pool,
  actor: StaffUserDto,
  productIdRaw: string,
): Promise<{ archived: true }> {
  const productId = assertValidUuid(productIdRaw, 'product ID');

  return withTransaction(pool, async (client) => {
    const existingRes = await client.query<{
      id: string;
      name: string;
      is_available: boolean;
    }>(
      `SELECT id, name, is_available
       FROM products
       WHERE id = $1 AND archived_at IS NULL
       FOR UPDATE`,
      [productId],
    );
    const existing = existingRes.rows[0];
    if (!existing) {
      throw new AppError(404, 'PRODUCT_NOT_FOUND', 'Product not found.');
    }

    const updatedRes = await client.query<{ archived_at: Date }>(
      `UPDATE products
       SET archived_at = NOW(), is_available = FALSE, updated_at = NOW()
       WHERE id = $1
       RETURNING archived_at`,
      [productId],
    );

    await writeProductAuditLog(client, {
      productId,
      actor,
      action: 'PRODUCT_ARCHIVED',
      beforeSnapshot: {
        name: existing.name,
        is_available: existing.is_available,
        archived_at: null,
      },
      afterSnapshot: {
        name: existing.name,
        is_available: false,
        archived_at: updatedRes.rows[0]!.archived_at.toISOString(),
      },
    });

    return { archived: true };
  });
}

export async function uploadProductImage(
  pool: Pool,
  storage: ObjectStorage,
  actor: StaffUserDto,
  productIdRaw: string,
  buffer: Buffer,
  truncated: boolean,
  logger?: Pick<FastifyBaseLogger, 'warn'>,
): Promise<{ image_key: string; image_url: string }> {
  const productId = assertValidUuid(productIdRaw, 'product ID');

  if (truncated || buffer.length === 0 || buffer.length > MAX_IMAGE_BYTES) {
    throw new AppError(
      400,
      'INVALID_IMAGE_FILE',
      'Image file must be non-empty and at most 2MB.',
    );
  }

  const magic = validateImageMagicBytes(buffer);
  if (!magic) {
    throw new AppError(
      400,
      'INVALID_IMAGE_FILE',
      'Only valid JPG, PNG, or WebP images (<= 2MB) are allowed.',
    );
  }

  // Verify product exists before uploading to MinIO to avoid orphaned objects
  const existsRes = await pool.query<{ id: string }>(
    `SELECT id FROM products WHERE id = $1 AND archived_at IS NULL`,
    [productId],
  );
  if (existsRes.rows.length === 0) {
    throw new AppError(404, 'PRODUCT_NOT_FOUND', 'Product not found.');
  }

  const uploaded = await storage.uploadProductImage(buffer, magic.mime, magic.ext);

  const { result, previousImageKey } = await withTransaction(pool, async (client) => {
    const lockRes = await client.query<{
      id: string;
      image_key: string | null;
      image_url: string | null;
    }>(
      `SELECT id, image_key, image_url
       FROM products
       WHERE id = $1 AND archived_at IS NULL
       FOR UPDATE`,
      [productId],
    );
    const existing = lockRes.rows[0];
    if (!existing) {
      throw new AppError(404, 'PRODUCT_NOT_FOUND', 'Product not found.');
    }

    await client.query(
      `UPDATE products
       SET image_key = $2, image_url = $3, updated_at = NOW()
       WHERE id = $1`,
      [productId, uploaded.key, uploaded.url],
    );

    await writeProductAuditLog(client, {
      productId,
      actor,
      action: 'PRODUCT_IMAGE_UPDATED',
      beforeSnapshot: {
        image_key: existing.image_key,
        image_url: existing.image_url,
      },
      afterSnapshot: {
        image_key: uploaded.key,
        image_url: uploaded.url,
      },
    });

    return {
      result: { image_key: uploaded.key, image_url: uploaded.url },
      previousImageKey: existing.image_key,
    };
  });

  if (
    previousImageKey &&
    previousImageKey.startsWith('products/') &&
    previousImageKey !== uploaded.key
  ) {
    try {
      await storage.deleteProductImage(previousImageKey);
    } catch (err) {
      logger?.warn(
        { err, productId, replacedKey: previousImageKey },
        'Failed to delete superseded MinIO product image.',
      );
    }
  }

  return result;
}

export async function toggleProductAvailability(
  pool: Pool,
  actor: StaffUserDto,
  productIdRaw: string,
  rawBody: unknown,
): Promise<ProductDto> {
  const productId = assertValidUuid(productIdRaw, 'product ID');
  const parsed = availabilitySchema.safeParse(rawBody);
  if (!parsed.success) {
    throw new AppError(400, 'VALIDATION_ERROR', 'is_available boolean is required.');
  }

  return withTransaction(pool, async (client) => {
    const lockRes = await client.query<{
      id: string;
      name: string;
      is_available: boolean;
    }>(
      `SELECT id, name, is_available
       FROM products
       WHERE id = $1 AND archived_at IS NULL
       FOR UPDATE`,
      [productId],
    );
    const existing = lockRes.rows[0];
    if (!existing) {
      throw new AppError(404, 'PRODUCT_NOT_FOUND', 'Product not found.');
    }

    await client.query(
      `UPDATE products
       SET is_available = $2, updated_at = NOW()
       WHERE id = $1`,
      [productId, parsed.data.is_available],
    );

    await writeProductAuditLog(client, {
      productId,
      actor,
      action: 'PRODUCT_AVAILABILITY_TOGGLED',
      beforeSnapshot: { name: existing.name, is_available: existing.is_available },
      afterSnapshot: { name: existing.name, is_available: parsed.data.is_available },
    });

    const updated = await loadProductsWithOptions(client, { productId });
    return updated[0]!;
  });
}

export async function getProductAuditLogs(
  pool: Pool,
  productIdRaw: string,
): Promise<ProductAuditLogDto[]> {
  const productId = assertValidUuid(productIdRaw, 'product ID');

  const productCheck = await pool.query<{ id: string }>(
    `SELECT id FROM products WHERE id = $1`,
    [productId],
  );
  if (productCheck.rows.length === 0) {
    throw new AppError(404, 'PRODUCT_NOT_FOUND', 'Product not found.');
  }

  const res = await pool.query<ProductAuditRow>(
    `SELECT l.id, l.product_id, l.actor_user_id,
            COALESCE(l.actor_username_snapshot, u.username) AS actor_username,
            COALESCE(NULLIF(BTRIM(u.full_name), ''), l.actor_username_snapshot, u.username, '') AS actor_full_name,
            l.actor_role, l.action, l.before_snapshot_json, l.after_snapshot_json, l.created_at
     FROM product_audit_logs l
     LEFT JOIN staff_users u ON u.id = l.actor_user_id
     WHERE l.product_id = $1
     ORDER BY l.created_at DESC`,
    [productId],
  );

  return res.rows.map((row) => ({
    id: row.id,
    product_id: row.product_id,
    actor_user_id: row.actor_user_id,
    actor_username: row.actor_username,
    actor_full_name: row.actor_full_name,
    actor_role: row.actor_role,
    action: row.action,
    before_snapshot_json: row.before_snapshot_json,
    after_snapshot_json: row.after_snapshot_json,
    created_at:
      row.created_at instanceof Date ? row.created_at.toISOString() : row.created_at,
  }));
}
