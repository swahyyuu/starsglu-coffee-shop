import type { FastifyInstance } from 'fastify';
import { requireStaffRole } from '../auth/auth.guard.js';
import {
  getServiceChargeIdr,
  getStoreSettings,
  updateStoreSettings,
} from './settings.service.js';

export async function settingsRoutes(app: FastifyInstance): Promise<void> {
  const adminOnly = requireStaffRole(['ADMIN', 'DEVELOPER']);

  app.get('/api/v1/settings/public', async (_request, reply) => {
    const { pool } = app.starsgluInfra;
    const serviceChargeIdr = await getServiceChargeIdr(pool);
    return reply.code(200).send({ service_charge_idr: serviceChargeIdr });
  });

  app.get('/api/v1/admin/settings', { preHandler: adminOnly }, async (_request, reply) => {
    const { pool } = app.starsgluInfra;
    const settings = await getStoreSettings(pool);
    return reply.code(200).send(settings);
  });

  app.put('/api/v1/admin/settings', { preHandler: adminOnly }, async (request, reply) => {
    const { pool } = app.starsgluInfra;
    const updated = await updateStoreSettings(pool, request.staffUser!, request.body);
    return reply.code(200).send(updated);
  });
}
