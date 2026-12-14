import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { uuidSchema } from '@starsglu/contracts';
import { AppError } from '../../infra/errors.js';
import { requireStaffRole } from '../auth/auth.guard.js';
import { publishOrderEvent } from '../orders/orderEvents.js';
import {
  archiveProduct,
  createCategory,
  createProduct,
  getAdminCatalog,
  getProductAuditLogs,
  getPublicMenu,
  listCategories,
  toggleProductAvailability,
  updateCategory,
  updateProduct,
  uploadProductImage,
  type MenuQueryFilters,
} from './catalog.service.js';

const GUEST_SESSION_COOKIE = 'guest_session_id';
const GUEST_SESSION_TTL_SECONDS = 7_200; // 2-hour sliding TTL

export async function catalogRoutes(app: FastifyInstance): Promise<void> {
  const adminOnly = requireStaffRole(['ADMIN', 'DEVELOPER']);
  const cashierOnly = requireStaffRole(['CASHIER', 'DEVELOPER']);

  // === Public Customer Menu ===
  app.get<{ Querystring: MenuQueryFilters }>(
    '/api/v1/menu',
    { config: { rateLimit: { max: 300, timeWindow: '1 minute' } } },
    async (request, reply) => {
    const { pool, redis } = app.starsgluInfra;

    const existingSid = request.cookies?.[GUEST_SESSION_COOKIE];
    const parsedSid = uuidSchema.safeParse(existingSid);
    const guestSessionId = parsedSid.success ? parsedSid.data : crypto.randomUUID();

    await redis.set(
      `guest:session:${guestSessionId}`,
      JSON.stringify({ updated_at: new Date().toISOString() }),
      'EX',
      GUEST_SESSION_TTL_SECONDS,
    );

    reply.setCookie(GUEST_SESSION_COOKIE, guestSessionId, {
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      secure: process.env.NODE_ENV === 'production',
      maxAge: GUEST_SESSION_TTL_SECONDS,
    });

    const menu = await getPublicMenu(pool, request.query ?? {});
    return reply.code(200).send(menu);
  });

  // === Cashier & Developer Availability Toggle ===
  app.patch<{ Params: { productId: string } }>(
    '/api/v1/cashier/products/:productId/availability',
    { preHandler: cashierOnly },
    async (request, reply) => {
      const { pool, redis } = app.starsgluInfra;
      const updated = await toggleProductAvailability(
        pool,
        request.staffUser!,
        request.params.productId,
        request.body,
      );
      await publishOrderEvent(redis, {
        type: 'PRODUCT_AVAILABILITY_CHANGED',
        product_id: updated.id,
        timestamp: new Date().toISOString(),
      });
      return reply.code(200).send(updated);
    },
  );

  // === Admin Catalog & Category CRUD ===
  app.get('/api/v1/admin/categories', { preHandler: adminOnly }, async (_request, reply) => {
    const { pool } = app.starsgluInfra;
    const categories = await listCategories(pool);
    return reply.code(200).send(categories);
  });

  app.post('/api/v1/admin/categories', { preHandler: adminOnly }, async (request, reply) => {
    const { pool } = app.starsgluInfra;
    const created = await createCategory(pool, request.body);
    return reply.code(201).send(created);
  });

  app.put<{ Params: { id: string } }>(
    '/api/v1/admin/categories/:id',
    { preHandler: adminOnly },
    async (request, reply) => {
      const { pool } = app.starsgluInfra;
      const updated = await updateCategory(pool, request.params.id, request.body);
      return reply.code(200).send(updated);
    },
  );

  app.patch<{ Params: { id: string } }>(
    '/api/v1/admin/categories/:id',
    { preHandler: adminOnly },
    async (request, reply) => {
      const { pool } = app.starsgluInfra;
      const updated = await updateCategory(pool, request.params.id, request.body);
      return reply.code(200).send(updated);
    },
  );

  app.get('/api/v1/admin/products', { preHandler: adminOnly }, async (_request, reply) => {
    const { pool } = app.starsgluInfra;
    const catalog = await getAdminCatalog(pool);
    return reply.code(200).send(catalog);
  });

  app.post('/api/v1/admin/products', { preHandler: adminOnly }, async (request, reply) => {
    const { pool } = app.starsgluInfra;
    const created = await createProduct(pool, request.staffUser!, request.body);
    return reply.code(201).send(created);
  });

  app.put<{ Params: { id: string } }>(
    '/api/v1/admin/products/:id',
    { preHandler: adminOnly },
    async (request, reply) => {
      const { pool } = app.starsgluInfra;
      const updated = await updateProduct(pool, request.staffUser!, request.params.id, request.body);
      return reply.code(200).send(updated);
    },
  );

  app.delete<{ Params: { id: string } }>(
    '/api/v1/admin/products/:id',
    { preHandler: adminOnly },
    async (request, reply) => {
      const { pool } = app.starsgluInfra;
      const result = await archiveProduct(pool, request.staffUser!, request.params.id);
      return reply.code(200).send(result);
    },
  );

  app.post<{ Params: { id: string } }>(
    '/api/v1/admin/products/:id/image',
    { preHandler: adminOnly },
    async (request, reply) => {
      if (!request.isMultipart()) {
        throw new AppError(400, 'INVALID_IMAGE_FILE', 'Multipart image upload is required.');
      }

      const file = await request.file();
      if (!file) {
        throw new AppError(400, 'INVALID_IMAGE_FILE', 'Image file is required.');
      }

      const buffer = await file.toBuffer();
      const { pool, storage } = app.starsgluInfra;
      const uploaded = await uploadProductImage(
        pool,
        storage,
        request.staffUser!,
        request.params.id,
        buffer,
        file.file.truncated,
        request.log,
      );
      return reply.code(200).send(uploaded);
    },
  );

  app.get<{ Params: { id: string } }>(
    '/api/v1/admin/products/:id/audit',
    { preHandler: adminOnly },
    async (request, reply) => {
      const { pool } = app.starsgluInfra;
      const logs = await getProductAuditLogs(pool, request.params.id);
      return reply.code(200).send(logs);
    },
  );
}
