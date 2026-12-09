import { X509Certificate } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import pg from 'pg';

const defaultCa = new URL(
  '../../certs/prod-ca-2021.crt',
  import.meta.url,
);

export function resolveDatabaseSsl(sslEnabled = true, env = process.env) {
  if (!sslEnabled) {
    return false;
  }

  let ca = env.DATABASE_SSL_CA?.replaceAll('\\n', '\n');
  if (!ca) {
    const caPath = env.DATABASE_SSL_CA_PATH || defaultCa;
    if (!env.DATABASE_SSL_CA_PATH && !existsSync(caPath)) {
      return { rejectUnauthorized: true };
    }

    ca = readFileSync(caPath, 'utf8');
  }

  if (!new X509Certificate(ca).ca) {
    throw new Error('The PostgreSQL certificate must be a CA certificate.');
  }

  return { rejectUnauthorized: true, ca };
}

export function createDatabasePool(env = process.env) {
  const url = URL.parse(env.DATABASE_URL ?? '');
  if (!url?.hostname || !['postgres:', 'postgresql:'].includes(url.protocol)) {
    throw new Error('DATABASE_URL must be a valid PostgreSQL URL.');
  }

  const sslEnabled = env.DATABASE_SSL !== 'false';
  const localHosts = ['localhost', '127.0.0.1', '[::1]'];
  if (!sslEnabled && !localHosts.includes(url.hostname)) {
    throw new Error('PostgreSQL TLS can only be disabled for a loopback host.');
  }

  for (const key of ['ssl', 'sslmode', 'sslcert', 'sslkey', 'sslrootcert']) {
    url.searchParams.delete(key);
  }

  const pool = new pg.Pool({
    connectionString: url.toString(),
    ssl: resolveDatabaseSsl(sslEnabled, env),
    max: 8,
    connectionTimeoutMillis: 7000,
  });

  pool.on('error', () => console.error('PostgreSQL idle connection error.'));
  return pool;
}
