import { createHash } from 'node:crypto';
import { OAuth2Client } from 'google-auth-library';
import type { Request, Response } from 'express';
import type { Config } from '../config.js';
import type { Database, Queryable } from '../db/database.js';
import { HttpError } from '../errors.js';
import { cookie, randomToken, seal, setCookie, sha256, unseal } from './security.js';
import { newSession, sendSession, sessionFromRequest } from './sessions.js';
import type { Session } from './sessions.js';

export type GoogleService = 'gmail' | 'calendar';
type Flow = GoogleService | 'login';
const prefix = 'https://www.googleapis.com/auth/';
export const scopes = {
  gmailRead: `${prefix}gmail.readonly`, gmailSend: `${prefix}gmail.send`,
  calendarRead: `${prefix}calendar.events.readonly`, calendarBusy: `${prefix}calendar.events.freebusy`, calendarCreate: `${prefix}calendar.events.owned`,
};
const flowScopes = { login: ['openid','email','profile'], gmail: ['openid','email',scopes.gmailRead,scopes.gmailSend],
  calendar: ['openid','email',scopes.calendarRead,scopes.calendarBusy,scopes.calendarCreate] };

type Connection = { service: GoogleService; scopes: string[]; sealed_refresh_token: string | null; sealed_access_token: string | null;
  expires_at: Date | null; status: string; grant_version: number; google_sub: string };

export async function connection(db: Queryable, workspaceId: string, service: GoogleService) {
  return (await db.query<Connection>('SELECT * FROM google_connections WHERE workspace_id=$1 AND service=$2', [workspaceId, service])).rows[0];
}

export async function invalidateConnection(client: Queryable, workspaceId: string, service: GoogleService, status: 'disconnected' | 'reconnect') {
  const changed = await client.query(`UPDATE google_connections SET status=$3,scopes='{}',sealed_refresh_token=NULL,
    sealed_access_token=NULL,expires_at=NULL,grant_version=grant_version+1 WHERE workspace_id=$1 AND service=$2 AND status='connected'
    RETURNING service`, [workspaceId, service, status]);
  if (!changed.rowCount) return;
  await client.query('UPDATE workspaces SET policy_version=policy_version+1 WHERE id=$1', [workspaceId]);
  const source = JSON.stringify([{ kind: 'google', service }]);
  await client.query(`UPDATE messages SET content='Google content removed after disconnection.',citations='[]',purged_at=now()
    WHERE workspace_id=$1 AND sources @> $2::jsonb AND purged_at IS NULL`, [workspaceId, source]);
  await client.query(`UPDATE tool_invocations SET arguments='{}',result=NULL WHERE workspace_id=$1 AND sources @> $2::jsonb`, [workspaceId, source]);
  await client.query(`DELETE FROM chat_summaries WHERE workspace_id=$1 AND sources @> $2::jsonb`, [workspaceId, source]);
  await client.query(`UPDATE actions SET payload='{}',follow_up=NULL,result=NULL,provider_id=NULL,lookup_id=NULL,
    status=CASE WHEN status='pending' OR (status='executing' AND dispatch_at IS NULL) THEN 'failed'
      WHEN status='executing' THEN 'unconfirmed' ELSE status END,
    outcome='Google connection was removed.',updated_at=now()
    WHERE workspace_id=$1 AND (type LIKE $3 OR sources @> $2::jsonb)`, [workspaceId, source, `${service}.%`]);
}

export function googleIdentity(db: Database, config: Config) {
  const oauth = (service: Flow) => {
    const { id, secret } = config.google[service];
    if (!id || !secret) throw new HttpError(503, 'This Google connection is awaiting configuration.', 'google_config');
    return new OAuth2Client(id, secret, `${config.origin}/auth/google/${service}/callback`);
  };
  async function begin(service: Flow, request: Request, response: Response, session?: Session) {
    if (service !== 'login' && session?.mode !== 'live') throw new HttpError(403, 'Google tools are available in Live Mode.');
    const client = oauth(service);
    const state = randomToken();
    const nonce = randomToken();
    const verifier = randomToken();
    const browser = cookie(request, config, 'oauth') || randomToken();
    setCookie(response, config, 'oauth', browser, 600);
    await db.query(`INSERT INTO oauth_attempts(state_hash,service,session_id,browser_hash,sealed_verifier,nonce,expires_at)
      VALUES($1,$2,$3,$4,$5,$6,now()+interval '10 minutes')`, [sha256(state), service, session?.id ?? null, sha256(browser), seal(config.secrets.oauth, verifier, state), nonce]);
    const url = new URL(client.generateAuthUrl({ state, scope: flowScopes[service], access_type: service === 'login' ? 'online' : 'offline',
      prompt: service === 'login' ? 'select_account' : 'consent', code_challenge_method: 'S256' as never,
      code_challenge: createHash('sha256').update(verifier).digest('base64url') }));
    url.searchParams.set('nonce', nonce);
    if (session?.email) url.searchParams.set('login_hint', session.email);
    return url.toString();
  }

  async function complete(service: Flow, request: Request, response: Response) {
    const { code, state } = request.query;
    if (typeof state !== 'string' || !/^[\w-]{43}$/.test(state)) throw new HttpError(400, 'Invalid Google authorization state.');
    const existing = await sessionFromRequest(db, config, request);
    const lookup = await db.query<{ nonce: string; sealed_verifier: string }>(`DELETE FROM oauth_attempts
      WHERE state_hash=$1 AND service=$2 AND browser_hash=$3 AND expires_at > now()
      AND session_id IS NOT DISTINCT FROM $4::uuid RETURNING nonce,sealed_verifier`,
    [sha256(state), service, sha256(cookie(request, config, 'oauth')), service === 'login' ? null : existing?.id ?? null]);
    const attempt = lookup.rows[0];
    if (!attempt || typeof code !== 'string') throw new HttpError(400, 'Google permission was denied or the connection expired.');
    const client = oauth(service);
    const { tokens } = await client.getToken({ code, codeVerifier: unseal(config.secrets.oauth, attempt.sealed_verifier, state) });
    if (!tokens.id_token) throw new HttpError(403, 'Google did not return the signed account identity.');
    const ticket = await client.verifyIdToken({ idToken: tokens.id_token, audience: config.google[service].id });
    const identity = ticket.getPayload();
    if (!identity || identity.nonce !== attempt.nonce || !identity.email_verified || !identity.email) throw new HttpError(403, 'The Google account could not be verified.');
    if (service === 'login') {
      if (!config.google.allow.has(identity.email.toLowerCase())) throw new HttpError(403, 'This Google account is not on the Live testing list.');
      const token = await db.transaction(async tx => {
        const user = await tx.query<{ id: string }>(`INSERT INTO users(google_sub,email,name) VALUES($1,$2,$3)
          ON CONFLICT(google_sub) DO UPDATE SET email=EXCLUDED.email,name=EXCLUDED.name RETURNING id`, [identity.sub, identity.email, identity.name || identity.email]);
        const workspace = await tx.query<{ id: string }>(`INSERT INTO workspaces(mode,user_id) VALUES('live',$1)
          ON CONFLICT(user_id) DO UPDATE SET user_id=EXCLUDED.user_id RETURNING id`, [user.rows[0].id]);
        if (existing && existing.mode === 'live') await tx.query('UPDATE sessions SET revoked_at=now() WHERE id=$1', [existing.id]);
        return newSession(tx, workspace.rows[0].id, config.sessionTtl);
      });
      sendSession(response, config, token, 'live');
    } else {
      if (existing?.mode !== 'live' || identity.sub !== existing.googleSub) throw new HttpError(403, 'Connect the same Google account you used to sign in.');
      const granted = (tokens.scope ?? '').split(/\s+/).filter(Boolean);
      if (!granted.some(scope => flowScopes[service].slice(2).includes(scope))) throw new HttpError(403, 'No requested tool permissions were granted.');
      const workspaceId = existing.workspaceId;
      const context = `${workspaceId}:${service}`;
      await db.transaction(async tx => {
        const old = await connection(tx, workspaceId, service);
        const refresh = tokens.refresh_token ? seal(config.secrets.token, tokens.refresh_token, context) : old?.sealed_refresh_token;
        if (!refresh || !tokens.access_token) throw new HttpError(403, 'Google did not grant offline access. Reconnect the tool.');
        await invalidateConnection(tx, workspaceId, service, 'reconnect');
        await tx.query(`INSERT INTO google_connections(workspace_id,service,google_sub,scopes,sealed_refresh_token,sealed_access_token,expires_at,status)
          VALUES($1,$2,$3,$4,$5,$6,$7,'connected') ON CONFLICT(workspace_id,service) DO UPDATE SET google_sub=EXCLUDED.google_sub,
          scopes=EXCLUDED.scopes,sealed_refresh_token=EXCLUDED.sealed_refresh_token,sealed_access_token=EXCLUDED.sealed_access_token,
          expires_at=EXCLUDED.expires_at,status='connected',grant_version=google_connections.grant_version+1`,
        [workspaceId, service, identity.sub, granted, refresh, seal(config.secrets.token, tokens.access_token, context), new Date(tokens.expiry_date ?? Date.now())]);
        await tx.query('UPDATE workspaces SET policy_version=policy_version+1 WHERE id=$1', [workspaceId]);
      });
    }
    response.redirect('/?connection=connected');
  }

  const refreshes = new Map<string, Promise<string>>();
  async function access(session: Pick<Session, 'mode' | 'workspaceId' | 'googleSub'>, service: GoogleService, required: string[], options: { verify?: boolean; expectedGrant?: number } = {}) {
    if (session.mode !== 'live') throw new HttpError(403, 'Live Google access is unavailable to a demo session.');
    const { workspaceId } = session;
    const connected = await connection(db, workspaceId, service);
    if (!connected || connected.status !== 'connected' || connected.google_sub !== session.googleSub
      || required.some(scope => !connected.scopes.includes(scope)) ||
      (options.expectedGrant != null && connected.grant_version !== options.expectedGrant)) {
      throw new HttpError(403, `Connect ${service === 'gmail' ? 'Gmail' : 'Calendar'} with the required permissions.`, 'google_scope');
    }
    const context = `${workspaceId}:${service}`;
    if (!options.verify && connected.sealed_access_token && new Date(connected.expires_at ?? 0).getTime() > Date.now() + 60000) {
      return { token: unseal(config.secrets.token, connected.sealed_access_token, context), grantVersion: connected.grant_version };
    }
    const refreshKey = `${context}:${connected.grant_version}`;
    let refreshing = refreshes.get(refreshKey);
    if (!refreshing) {
      refreshing = (async () => {
        if (!connected.sealed_refresh_token) throw new HttpError(403, 'Reconnect the Google tool.', 'google_scope');
        const { id, secret } = config.google[service];
        const response = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', signal: AbortSignal.timeout(config.google.timeout),
          body: new URLSearchParams({ client_id:id, client_secret:secret, grant_type:'refresh_token',
            refresh_token:unseal(config.secrets.token, connected.sealed_refresh_token, context) }) });
        const result = await response.json() as { access_token?: string; expires_in?: number; error?: string };
        if (!response.ok || !result.access_token) {
          if (result.error === 'invalid_grant') await db.transaction(async tx => {
            const current = await tx.query('SELECT 1 FROM google_connections WHERE workspace_id=$1 AND service=$2 AND grant_version=$3 FOR UPDATE', [workspaceId, service, connected.grant_version]);
            if (current.rowCount) await invalidateConnection(tx, workspaceId, service, 'reconnect');
          });
          throw new HttpError(result.error === 'invalid_grant' ? 403 : 502, 'Google authorization could not be verified.', 'google_refresh');
        }
        const updated = await db.query(`UPDATE google_connections SET sealed_access_token=$3,expires_at=$4
          WHERE workspace_id=$1 AND service=$2 AND grant_version=$5 AND status='connected' RETURNING service`,
        [workspaceId, service, seal(config.secrets.token, result.access_token, context), new Date(Date.now() + 1000 * (result.expires_in || 3600)), connected.grant_version]);
        if (!updated.rowCount) throw new HttpError(403, 'The Google connection changed.', 'google_scope');
        return result.access_token;
      })().finally(() => refreshes.delete(refreshKey));
      refreshes.set(refreshKey, refreshing);
    }
    return { token: await refreshing, grantVersion: connected.grant_version };
  }

  async function disconnect(session: Session, service: GoogleService) {
    if (session.mode !== 'live') throw new HttpError(403, 'This session has no Google connections.');
    const saved = await db.transaction(async tx => {
      await tx.query('SELECT 1 FROM google_connections WHERE workspace_id=$1 AND service=$2 FOR UPDATE', [session.workspaceId, service]);
      const row = await connection(tx, session.workspaceId, service);
      await invalidateConnection(tx, session.workspaceId, service, 'disconnected');
      return row?.sealed_refresh_token;
    });
    if (!saved) return { revoked: true };
    try {
      const response = await fetch('https://oauth2.googleapis.com/revoke', { method: 'POST', signal: AbortSignal.timeout(config.google.timeout),
        body: new URLSearchParams({ token: unseal(config.secrets.token, saved, `${session.workspaceId}:${service}`) }) });
      return { revoked: response.ok };
    } catch { return { revoked: false }; }
  }
  return { begin, complete, access, disconnect };
}

export type GoogleIdentity = ReturnType<typeof googleIdentity>;
