import type { FastifyInstance, FastifyRequest } from 'fastify';
import {
  updateUniversalQrTargetRequestSchema,
  validateAndNormalizeQrTargetUrl,
} from '@starsglu/contracts';
import { getAllowedPublicHosts } from '../../infra/config.js';
import { AppError } from '../../infra/errors.js';
import { requireStaffRole } from '../auth/auth.guard.js';
import { getQrBaseUrl, updateStoreSettings } from '../settings/settings.service.js';
import {
  createAdminTable,
  deleteAdminTable,
  listAdminTables,
  updateAdminTable,
} from './tables.service.js';

function parseValidatedPublicMenuUrl(
  proto: string,
  candidateHost: string | undefined,
  allowedHosts: string[] | null,
): string | null {
  const trimmedHost = candidateHost?.trim() ?? '';
  if (!trimmedHost || /[\s/@?#\\]/.test(trimmedHost)) {
    return null;
  }

  let parsed: URL;
  try {
    parsed = new URL(`${proto}://${trimmedHost}`);
  } catch {
    return null;
  }

  if (
    parsed.username ||
    parsed.password ||
    parsed.pathname !== '/' ||
    parsed.search ||
    parsed.hash ||
    parsed.host.toLowerCase() !== trimmedHost.toLowerCase()
  ) {
    return null;
  }

  if (
    allowedHosts !== null &&
    !allowedHosts.includes(parsed.host.toLowerCase()) &&
    !allowedHosts.includes(parsed.hostname.toLowerCase())
  ) {
    return null;
  }

  return `${parsed.origin}/menu`;
}

export function resolveDefaultUniversalMenuQrUrl(request: FastifyRequest): string {
  const configuredBase = (
    process.env.PUBLIC_APP_URL ??
    process.env.APP_PUBLIC_BASE_URL ??
    process.env.PUBLIC_BASE_URL ??
    ''
  ).trim();

  if (configuredBase) {
    const normalized = validateAndNormalizeQrTargetUrl(`${configuredBase.replace(/\/+$/, '')}/menu`);
    if (normalized.ok) return normalized.url;
  }

  const forwardedProto = request.headers['x-forwarded-proto'];
  const rawProto =
    (Array.isArray(forwardedProto) ? forwardedProto[0] : forwardedProto) ??
    request.protocol ??
    'http';
  const candidateProto = rawProto.split(',')[0]!.trim().toLowerCase();
  const proto =
    candidateProto === 'https' || candidateProto === 'http'
      ? candidateProto
      : request.protocol === 'https'
        ? 'https'
        : 'http';

  const allowedHosts = getAllowedPublicHosts();
  const forwardedHost = request.headers['x-forwarded-host'];
  const rawForwardedHost = Array.isArray(forwardedHost) ? forwardedHost[0] : forwardedHost;
  const forwardedHostCandidate = rawForwardedHost ? rawForwardedHost.split(',')[0] : undefined;

  return (
    parseValidatedPublicMenuUrl(proto, forwardedHostCandidate, allowedHosts) ??
    parseValidatedPublicMenuUrl(proto, request.headers.host, allowedHosts) ??
    '/menu'
  );
}

export async function tablesRoutes(app: FastifyInstance): Promise<void> {
  const adminOnly = requireStaffRole(['ADMIN', 'DEVELOPER']);

  app.get('/api/v1/admin/tables', { preHandler: adminOnly }, async (request, reply) => {
    const { pool } = app.starsgluInfra;
    const savedBase = await getQrBaseUrl(pool);
    const effectiveTarget = savedBase ?? resolveDefaultUniversalMenuQrUrl(request);
    const result = await listAdminTables(pool, effectiveTarget, savedBase);
    return reply.code(200).send(result);
  });

  app.put('/api/v1/admin/tables/universal-qr', { preHandler: adminOnly }, async (request, reply) => {
    const { pool } = app.starsgluInfra;
    const parsed = updateUniversalQrTargetRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError(
        400,
        'INVALID_QR_TARGET_URL',
        parsed.error.issues[0]?.message ?? 'Invalid Universal QR target URL.',
      );
    }

    const updatedSettings = await updateStoreSettings(pool, request.staffUser!, {
      qr_base_url: parsed.data.qr_base_url,
    });
    const effectiveTarget =
      updatedSettings.qr_base_url ?? resolveDefaultUniversalMenuQrUrl(request);
    const result = await listAdminTables(pool, effectiveTarget, updatedSettings.qr_base_url);
    return reply.code(200).send(result);
  });

  app.post('/api/v1/admin/tables', { preHandler: adminOnly }, async (request, reply) => {
    const { pool } = app.starsgluInfra;
    const savedBase = await getQrBaseUrl(pool);
    const effectiveTarget = savedBase ?? resolveDefaultUniversalMenuQrUrl(request);
    const created = await createAdminTable(pool, request.body, effectiveTarget);
    return reply.code(201).send(created);
  });

  app.put<{ Params: { id: string } }>(
    '/api/v1/admin/tables/:id',
    { preHandler: adminOnly },
    async (request, reply) => {
      const { pool } = app.starsgluInfra;
      const savedBase = await getQrBaseUrl(pool);
      const effectiveTarget = savedBase ?? resolveDefaultUniversalMenuQrUrl(request);
      const updated = await updateAdminTable(pool, request.params.id, request.body, effectiveTarget);
      return reply.code(200).send(updated);
    },
  );

  app.patch<{ Params: { id: string } }>(
    '/api/v1/admin/tables/:id',
    { preHandler: adminOnly },
    async (request, reply) => {
      const { pool } = app.starsgluInfra;
      const savedBase = await getQrBaseUrl(pool);
      const effectiveTarget = savedBase ?? resolveDefaultUniversalMenuQrUrl(request);
      const updated = await updateAdminTable(pool, request.params.id, request.body, effectiveTarget);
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
