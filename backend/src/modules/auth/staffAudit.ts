import type { Pool, PoolClient } from 'pg';
import type { StaffRole } from '@starsglu/contracts';

export interface StaffAuditActor {
  id: string | null;
  username: string;
  full_name?: string;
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
  const actorFullName = params.actor.full_name?.trim() || params.actor.username;
  await db.query(
    `INSERT INTO staff_audit_logs (
       staff_id, target_username, actor_user_id, actor_username, actor_full_name, actor_role, action, summary
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [
      params.staffId,
      params.targetUsername,
      params.actor.id,
      params.actor.username,
      actorFullName,
      params.actor.role,
      params.action,
      params.summary,
    ],
  );
}
