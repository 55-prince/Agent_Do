import { createHash, randomBytes } from 'node:crypto';
import {
  createSession,
  findActiveSessionByTokenHash,
  revokeSession,
} from '../repositories/sessionsRepository.js';

const tokenPattern = /^[A-Za-z0-9_-]{43}$/;
const defaultLifetimeSeconds = 604800;
const maximumLifetimeSeconds = 30 * 24 * 60 * 60;

function hashToken(token) {
  return createHash('sha256').update(token).digest('hex');
}

export async function issueSession(
  db,
  workspaceId,
  lifetime = process.env.SESSION_TTL_SECONDS ?? defaultLifetimeSeconds,
) {
  const ttlSeconds = Number(lifetime);
  if (!Number.isInteger(ttlSeconds) || ttlSeconds < 60 || ttlSeconds > maximumLifetimeSeconds) {
    throw new Error('SESSION_TTL_SECONDS must be between 60 seconds and 30 days.');
  }

  const token = randomBytes(32).toString('base64url');
  const csrfToken = randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + ttlSeconds * 1000);

  const session = await createSession(db, {
    workspaceId,
    tokenHash: hashToken(token),
    csrfToken,
    expiresAt,
  });

  return {
    sessionId: session.id,
    token,
    csrfToken,
    expiresAt: session.expires_at,
  };
}

export async function resolveSession(db, token) {
  if (typeof token !== 'string' || !tokenPattern.test(token)) {
    return null;
  }

  return findActiveSessionByTokenHash(db, hashToken(token));
}

export async function revokeVerifiedSession(db, session) {
  return revokeSession(db, session.workspace_id, session.id);
}
