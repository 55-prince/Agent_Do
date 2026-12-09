import type { Request, Response } from 'express';
import type { Config, Mode } from '../config.js';
import type { Queryable } from '../db/database.js';
import { HttpError } from '../errors.js';
import { cookie, equals, guardOrigin, randomToken, setCookie, sha256 } from './security.js';

export interface Session {
  id: string;
  workspaceId: string;
  mode: Mode;
  csrf: string;
  timeZone: string;
  policyVersion: string;
  googleSub: string | null;
  email: string | null;
  name: string | null;
}

const sessionProjection = `SELECT s.id,s.workspace_id AS "workspaceId",w.mode,s.csrf_token AS csrf,
    w.time_zone AS "timeZone",w.policy_version::text AS "policyVersion",u.google_sub AS "googleSub",u.email,u.name
    FROM sessions s JOIN workspaces w ON w.id=s.workspace_id LEFT JOIN users u ON u.id=w.user_id`;

export async function sessionFromRequest(db: Queryable, config: Config, request: Request) {
  const token = cookie(request, config, 'session');
  if (!/^[\w-]{43}$/.test(token)) return undefined;
  const result = await db.query<Session>(`${sessionProjection} WHERE s.token_hash=$1
    AND s.revoked_at IS NULL AND s.expires_at > now() AND w.retired_at IS NULL`, [sha256(token)]);
  return result.rows[0];
}

export async function sessionById(db: Queryable, workspaceId: string, sessionId: string) {
  const result = await db.query<Session>(`${sessionProjection} WHERE s.workspace_id=$1 AND s.id=$2
    AND s.revoked_at IS NULL AND s.expires_at > now() AND w.retired_at IS NULL`, [workspaceId, sessionId]);
  return result.rows[0];
}

export async function requireSession(db: Queryable, config: Config, request: Request, mutation = false) {
  const session = await sessionFromRequest(db, config, request);
  if (!session) throw new HttpError(401, 'Open a Live or Demo session first.', 'session_required');
  if (mutation) {
    guardOrigin(request, config);
    if (!equals(request.get('x-agentdo-csrf') ?? '', session.csrf)) throw new HttpError(403, 'Refresh the page before making changes.', 'csrf');
  }
  return session;
}

export async function newSession(db: Queryable, workspaceId: string, ttl: number) {
  const token = randomToken();
  await db.query(`INSERT INTO sessions(workspace_id,token_hash,csrf_token,expires_at)
    VALUES($1,$2,$3,now()+$4*interval '1 second')`, [workspaceId, sha256(token), randomToken(), ttl]);
  return token;
}

export function sendSession(response: Response, config: Config, token: string, mode: Mode) {
  setCookie(response, config, 'session', token, mode === 'demo' ? config.demoTtl : config.sessionTtl);
}
