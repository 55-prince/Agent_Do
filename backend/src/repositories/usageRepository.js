// Read today's reserved usage for the verified session without exposing other workspaces.
export async function getDailyUsage(db, auth) {
  const day = new Date();
  day.setUTCHours(0, 0, 0, 0);
  const subject = auth.mode === 'demo'
    ? `demo:${auth.sessionId}` : `live:${auth.workspaceId}`;
  const result = await db.query(
    `SELECT metric, consumed FROM agentdo.usage_buckets
     WHERE subject = $1 AND window_start = $2
       AND metric IN ('chat_daily', 'pdf_pages')`,
    [subject, day],
  );
  return Object.fromEntries(result.rows.map((row) =>
    [row.metric, Number(row.consumed)]));
}

// Atomically reserve one browser or session OAuth start for this UTC day.
export async function reserveOAuthStart(db, subject, limit) {
  const day = new Date();
  day.setUTCHours(0, 0, 0, 0);
  const result = await db.query(
    `INSERT INTO agentdo.usage_buckets (subject, metric, window_start, consumed)
     VALUES ($1, 'oauth_start', $2, 1)
     ON CONFLICT (subject, metric, window_start)
     DO UPDATE SET consumed = agentdo.usage_buckets.consumed + 1
     WHERE agentdo.usage_buckets.consumed < $3 RETURNING consumed`,
    [subject, day, limit],
  );
  return result.rowCount === 1;
}
