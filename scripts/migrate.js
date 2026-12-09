import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { createDatabasePool } from '../backend/src/config/database.js';

const migrationsDirectory = new URL('../db/migrations/', import.meta.url);
const apply = process.argv.includes('--apply');

async function loadMigrations() {
  const names = (await readdir(migrationsDirectory))
    .filter((name) => /^\d+_.+\.sql$/.test(name))
    .sort();

  return Promise.all(names.map(async (name) => {
    const file = new URL(name, migrationsDirectory);
    const sql = (await readFile(file, 'utf8')).replaceAll('\r\n', '\n');
    const hash = createHash('sha256').update(sql).digest('hex');

    return { name, sql, hash };
  }));
}

const migrations = await loadMigrations();

if (!apply) {
  for (const migration of migrations) {
    console.log(`${migration.name} ${migration.hash}`);
  }

  console.log('Plan only. No database connection or migration was made.');
} else {
  const migrationUrl = process.env.DATABASE_MIGRATION_URL;
  if (!migrationUrl || process.env.DATABASE_MIGRATION_CONFIRM !== 'development') {
    throw new Error(
      'Applying migrations requires DATABASE_MIGRATION_URL and DATABASE_MIGRATION_CONFIRM=development.',
    );
  }

  const pool = createDatabasePool({
    ...process.env,
    DATABASE_URL: migrationUrl,
  });

  let client;

  try {
    client = await pool.connect();

    const lock = await client.query(
      'SELECT pg_try_advisory_lock($1::bigint) AS acquired',
      [719243810],
    );

    if (!lock.rows[0].acquired) {
      throw new Error('Another AgentDo migration process is running.');
    }

    await client.query('CREATE SCHEMA IF NOT EXISTS agentdo');
    await client.query(`
      CREATE TABLE IF NOT EXISTS agentdo.schema_migrations (
        filename text PRIMARY KEY,
        sha256 text NOT NULL,
        applied_at timestamptz NOT NULL DEFAULT now()
      )
    `);

    for (const migration of migrations) {
      const existing = await client.query(
        'SELECT sha256 FROM agentdo.schema_migrations WHERE filename = $1',
        [migration.name],
      );

      if (existing.rowCount) {
        if (existing.rows[0].sha256 !== migration.hash) {
          throw new Error(`Applied migration changed: ${migration.name}`);
        }

        console.log(`Already applied ${migration.name}`);
        continue;
      }

      await client.query('BEGIN');

      try {
        await client.query(migration.sql);
        await client.query(
          'INSERT INTO agentdo.schema_migrations (filename, sha256) VALUES ($1, $2)',
          [migration.name, migration.hash],
        );
        await client.query('COMMIT');
        console.log(`Applied ${migration.name}`);
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      }
    }
  } finally {
    client?.release(true);
    await pool.end();
  }
}
