import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import pg from 'pg';

const url = process.env.DATABASE_MIGRATION_URL;
if (!url || process.env.DATABASE_MIGRATION_CONFIRM !== 'development') {
  throw new Error('Set DATABASE_MIGRATION_URL to your development database and DATABASE_MIGRATION_CONFIRM=development');
}
const client = new pg.Client({ connectionString: url, ssl: process.env.DATABASE_SSL === 'false' ? false : { rejectUnauthorized: true } });
await client.connect();
try {
  await client.query('SELECT pg_advisory_lock(719243810)');
  await client.query('CREATE SCHEMA IF NOT EXISTS agentdo');
  await client.query(`CREATE TABLE IF NOT EXISTS agentdo.schema_migrations (
    filename text PRIMARY KEY, sha256 text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())`);
  const directory = resolve('db/migrations');
  for (const filename of (await readdir(directory)).filter(name => /^\d+_.+\.sql$/.test(name)).sort()) {
    const sql = await readFile(resolve(directory, filename), 'utf8');
    const hash = createHash('sha256').update(sql).digest('hex');
    const existing = await client.query('SELECT sha256 FROM agentdo.schema_migrations WHERE filename=$1', [filename]);
    if (existing.rowCount) {
      if (existing.rows[0].sha256 !== hash) throw new Error(`Applied migration changed: ${filename}`);
      continue;
    }
    await client.query('BEGIN');
    try {
      await client.query(sql);
      await client.query('INSERT INTO agentdo.schema_migrations (filename, sha256) VALUES ($1,$2)', [filename, hash]);
      await client.query('COMMIT');
      console.log(`Applied ${filename}`);
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    }
  }
} finally {
  await client.end();
}
