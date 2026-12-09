import { createDatabasePool } from '../backend/src/config/database.js';

let pool;

try {
  pool = createDatabasePool();

  const result = await pool.query('SELECT 1 AS ok');
  if (result.rows[0]?.ok !== 1) {
    throw new Error('Unexpected database health-check result.');
  }

  console.log('PostgreSQL connection succeeded.');
} catch (error) {
  console.error(`PostgreSQL connection failed (${error.code ?? 'unknown'}).`);
  process.exitCode = 1;
} finally {
  await pool?.end();
}
