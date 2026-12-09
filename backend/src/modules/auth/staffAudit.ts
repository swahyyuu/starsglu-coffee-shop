import type { Pool, PoolClient } from 'pg';
import type { StaffRole } from '@starsglu/contracts';

export interface StaffAuditActor {
  id: string | null;
  username: string;
  role: StaffRole | string;
}

export async function recordStaffAuditLog(
  db: Pick<Pool | PoolClient, 'query'>,
  params: {
    staffId: string | null;
    targetUsername: string;
    actor: StaffAuditActor;
    action: string;
    summary: string;
  },
): Promise<void> {
  await db.query(
    `INSERT INTO staff_audit_logs (
       staff_id, target_username, actor_user_id, actor_username, actor_role, action, summary
     ) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [
      params.staffId,
      params.targetUsername,
      params.actor.id,
      params.actor.username,
      params.actor.role,
      params.action,
      params.summary,
    ],
  );
}
