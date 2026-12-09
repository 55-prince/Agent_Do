import type { Database, Queryable } from '../db/database.js';
import type { Config, Mode } from '../config.js';
import { HttpError } from '../errors.js';

export type Charge = { subject: string; metric: string; count: number; limit: number; minute?: boolean };

function windowFor(minute: boolean | undefined, now: number) {
  const duration = minute ? 60000 : 86400000;
  const start = Math.floor(now / duration) * duration;
  return { start: new Date(start).toISOString(), end: start + duration };
}

export async function reserve(client: Queryable, key: string, charges: Charge[], now = Date.now()) {
  const entries = charges.map(charge => ({ ...charge, ...windowFor(charge.minute, now) }))
    .sort((a, b) => `${a.subject}:${a.metric}`.localeCompare(`${b.subject}:${b.metric}`));
  const inserted = await client.query(`INSERT INTO usage_reservations(operation_key,entries) VALUES($1,$2)
    ON CONFLICT DO NOTHING RETURNING operation_key`, [key, JSON.stringify(entries)]);
  if (!inserted.rowCount) return false;
  for (const entry of entries) {
    const accepted = entry.count <= entry.limit && await client.query(`INSERT INTO usage_buckets(subject,metric,window_start,consumed)
      VALUES($1,$2,$3,$4) ON CONFLICT(subject,metric,window_start) DO UPDATE SET consumed=usage_buckets.consumed+EXCLUDED.consumed
      WHERE usage_buckets.consumed+EXCLUDED.consumed <= $5 RETURNING consumed`, [entry.subject, entry.metric, entry.start, entry.count, entry.limit]);
    if (!accepted || !accepted.rowCount) {
      const reset = new Date(entry.end).toISOString();
      throw new HttpError(429, `Limit reached for ${entry.metric.replaceAll('_', ' ')}. Resets ${reset}.`, 'usage_limit', Math.max(1, Math.ceil((entry.end - now) / 1000)));
    }
  }
  return true;
}

export async function settleTokens(db: Database, key: string, actual: number) {
  await db.transaction(async client => {
    const result = await client.query<{ entries: Array<Charge & { start: string }> }>(`UPDATE usage_reservations SET settled_at=now()
      WHERE operation_key=$1 AND settled_at IS NULL RETURNING entries`, [key]);
    const entry = result.rows[0]?.entries.find(item => item.metric === 'ai_tokens');
    if (entry && actual >= 0 && Number.isSafeInteger(actual)) {
      await client.query(`UPDATE usage_buckets SET consumed=consumed+$4
        WHERE subject=$1 AND metric=$2 AND window_start=$3`, [entry.subject, entry.metric, entry.start, actual - entry.count]);
    }
  });
}

export async function allowances(db: Queryable, config: Config, workspaceId: string, mode: Mode) {
  const window = windowFor(false, Date.now());
  const { rows } = await db.query<{ metric: string; consumed: string }>('SELECT metric,consumed FROM usage_buckets WHERE subject=$1 AND window_start=$2', [workspaceId, window.start]);
  const usage = Object.fromEntries(rows.map(row => [row.metric, Number(row.consumed)]));
  const limits = config.limits[mode];
  return { resetAt: new Date(window.end).toISOString(), chat: { used: usage.chat ?? 0, limit: limits.chat }, pdfPages: { used: usage.pdf_pages ?? 0, limit: limits.pages } };
}
