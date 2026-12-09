import pg from 'pg';
import type { Config } from '../config.js';

export interface Queryable {
  query<T = Record<string, unknown>>(text: string, values?: unknown[]): Promise<{ rows: T[]; rowCount: number | null }>;
}

export interface Database extends Queryable {
  transaction<T>(callback: (client: Queryable) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

export function postgres(config: Pick<Config, 'databaseUrl' | 'databaseSsl'>): Database {
  const pool = new pg.Pool({ connectionString: config.databaseUrl, ssl: config.databaseSsl ? { rejectUnauthorized: true } : false,
    options: '-c search_path=agentdo,public,extensions -c statement_timeout=15000', max: 8, connectionTimeoutMillis: 7000 });
  pool.on('error', () => console.error('PostgreSQL idle connection error'));
  return {
    query: (text, values) => pool.query(text, values),
    async transaction(callback) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const result = await callback(client);
        await client.query('COMMIT');
        return result;
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      } finally {
        client.release();
      }
    },
    close: () => pool.end(),
  };
}
