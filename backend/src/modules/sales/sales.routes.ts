import type { FastifyInstance } from 'fastify';
import { requireStaffRole } from '../auth/auth.guard.js';
import {
  exportSalesPdfReport,
  getDashboardSummary,
  getSalesSummary,
  listSalesExportHistory,
} from './sales.service.js';

export async function salesRoutes(app: FastifyInstance): Promise<void> {
  const adminOnly = requireStaffRole(['ADMIN', 'DEVELOPER']);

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

  app.post('/api/v1/admin/sales/export-pdf', { preHandler: adminOnly }, async (request, reply) => {
    const { pool } = app.starsgluInfra;
    const { buffer, filename, exportLog } = await exportSalesPdfReport(
      pool,
      request.staffUser!,
      request.body,
    );

    return reply
      .code(200)
      .header('Content-Type', 'application/pdf')
      .header('Content-Disposition', `attachment; filename="${filename}"`)
      .header('X-Export-Log-Id', exportLog.id)
      .send(buffer);
  });

  app.get(
    '/api/v1/admin/sales/export-history',
    { preHandler: adminOnly },
    async (_request, reply) => {
      const { pool } = app.starsgluInfra;
      const history = await listSalesExportHistory(pool);
      return reply.code(200).send(history);
    },
  );
}
