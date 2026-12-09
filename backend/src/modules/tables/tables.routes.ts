import type { FastifyInstance, FastifyRequest } from 'fastify';
import { requireStaffRole } from '../auth/auth.guard.js';
import {
  createAdminTable,
  deleteAdminTable,
  listAdminTables,
  updateAdminTable,
} from './tables.service.js';

function resolveUniversalMenuQrUrl(request: FastifyRequest): string {
  const configuredBase = (
    process.env.PUBLIC_APP_URL ??
    process.env.APP_PUBLIC_BASE_URL ??
    process.env.PUBLIC_BASE_URL ??
    ''
  ).trim();

  if (configuredBase) {
    return `${configuredBase.replace(/\/+$/, '')}/menu`;
  }

  const forwardedHost = request.headers['x-forwarded-host'];
  const rawHost =
    (Array.isArray(forwardedHost) ? forwardedHost[0] : forwardedHost) ?? request.headers.host;
  const host = rawHost ? rawHost.split(',')[0]!.trim() : '';

  const forwardedProto = request.headers['x-forwarded-proto'];
  const rawProto =
    (Array.isArray(forwardedProto) ? forwardedProto[0] : forwardedProto) ??
    request.protocol ??
    'http';
  const proto = rawProto.split(',')[0]!.trim();

  return host ? `${proto}://${host}/menu` : '/menu';
}

export async function tablesRoutes(app: FastifyInstance): Promise<void> {
  const adminOnly = requireStaffRole(['ADMIN', 'DEVELOPER']);

  app.get('/api/v1/admin/tables', { preHandler: adminOnly }, async (request, reply) => {
    const { pool } = app.starsgluInfra;
    const result = await listAdminTables(pool, resolveUniversalMenuQrUrl(request));
    return reply.code(200).send(result);
  });

  app.post('/api/v1/admin/tables', { preHandler: adminOnly }, async (request, reply) => {
    const { pool } = app.starsgluInfra;
    const created = await createAdminTable(
      pool,
      request.body,
      resolveUniversalMenuQrUrl(request),
    );
    return reply.code(201).send(created);
  });

  app.put<{ Params: { id: string } }>(
    '/api/v1/admin/tables/:id',
    { preHandler: adminOnly },
    async (request, reply) => {
      const { pool } = app.starsgluInfra;
      const updated = await updateAdminTable(pool, request.params.id, request.body);
      return reply.code(200).send(updated);
    },
  );

  app.patch<{ Params: { id: string } }>(
    '/api/v1/admin/tables/:id',
    { preHandler: adminOnly },
    async (request, reply) => {
      const { pool } = app.starsgluInfra;
      const updated = await updateAdminTable(pool, request.params.id, request.body);
      return reply.code(200).send(updated);
    },
  );

  app.delete<{ Params: { id: string } }>(
    '/api/v1/admin/tables/:id',
    { preHandler: adminOnly },
    async (request, reply) => {
      const { pool } = app.starsgluInfra;
      const deleted = await deleteAdminTable(pool, request.params.id);
      return reply.code(200).send(deleted);
    },
  );
}
