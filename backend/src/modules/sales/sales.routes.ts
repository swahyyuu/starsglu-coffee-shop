import type { FastifyInstance } from 'fastify';
import { requireStaffRole } from '../auth/auth.guard.js';
import {
  exportSalesReport,
  getDashboardSummary,
  getSalesSummary,
  listSalesExportHistory,
} from './sales.service.js';

export async function salesRoutes(app: FastifyInstance): Promise<void> {
  const adminOnly = requireStaffRole(['ADMIN', 'DEVELOPER']);
  const developerOnly = requireStaffRole(['DEVELOPER']);

  app.get('/api/v1/admin/dashboard', { preHandler: adminOnly }, async (request, reply) => {
    const { pool } = app.starsgluInfra;
    const summary = await getDashboardSummary(pool, request.query);
    return reply.code(200).send(summary);
  });

  app.get('/api/v1/admin/sales', { preHandler: adminOnly }, async (request, reply) => {
    const { pool } = app.starsgluInfra;
    const summary = await getSalesSummary(pool, request.query);
    return reply.code(200).send(summary);
  });

  app.post('/api/v1/admin/sales/export', { preHandler: adminOnly }, async (request, reply) => {
    const { pool } = app.starsgluInfra;
    const { buffer, filename, contentType, exportLog } = await exportSalesReport(
      pool,
      request.staffUser!,
      request.body,
    );

    return reply
      .code(200)
      .header('Content-Type', contentType)
      .header('Content-Disposition', `attachment; filename="${filename}"`)
      .header('X-Export-Log-Id', exportLog.id)
      .send(buffer);
  });

  app.post('/api/v1/admin/sales/export-pdf', { preHandler: adminOnly }, async (request, reply) => {
    const { pool } = app.starsgluInfra;
    const rawBody =
      request.body && typeof request.body === 'object'
        ? { ...(request.body as Record<string, unknown>), format: 'PDF' }
        : { format: 'PDF' };
    const { buffer, filename, contentType, exportLog } = await exportSalesReport(
      pool,
      request.staffUser!,
      rawBody,
    );

    return reply
      .code(200)
      .header('Content-Type', contentType)
      .header('Content-Disposition', `attachment; filename="${filename}"`)
      .header('X-Export-Log-Id', exportLog.id)
      .send(buffer);
  });

  app.get(
    '/api/v1/admin/sales/export-history',
    { preHandler: developerOnly },
    async (request, reply) => {
      const { pool } = app.starsgluInfra;
      const history = await listSalesExportHistory(pool, request.query);
      return reply.code(200).send(history);
    },
  );
}
