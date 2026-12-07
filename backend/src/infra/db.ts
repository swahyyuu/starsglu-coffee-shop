import { Pool, type PoolClient } from 'pg';

export const DEFAULT_DATABASE_URL =
  'postgresql://starsglu:starsglu_dev_password@localhost:5432/starsglu';

export function createPgPool(connectionString?: string): Pool {
  return new Pool({
    connectionString: connectionString ?? process.env.DATABASE_URL ?? DEFAULT_DATABASE_URL,
  });
}

export async function withTransaction<T>(
  pool: Pool,
  fn: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}
