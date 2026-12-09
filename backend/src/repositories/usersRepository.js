export async function findUserByGoogleSub(db, googleSub) {
  const result = await db.query(
    `SELECT id, google_sub, email, name, created_at
     FROM agentdo.users
     WHERE google_sub = $1`,
    [googleSub],
  );

  return result.rows[0] ?? null;
}

export async function upsertGoogleUser(db, { googleSub, email, name }) {
  const result = await db.query(
    `INSERT INTO agentdo.users (google_sub, email, name)
     VALUES ($1, $2, $3)
     ON CONFLICT (google_sub)
     DO UPDATE SET email = EXCLUDED.email, name = EXCLUDED.name
     RETURNING id, google_sub, email, name, created_at`,
    [googleSub, email, name],
  );

  return result.rows[0];
}
