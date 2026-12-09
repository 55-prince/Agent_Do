import type { Request, Response } from 'express';
import { randomUUID } from 'node:crypto';
import { fiction, sampleDocuments, sampleEvents } from '../../../fixtures/demo/scenarios.js';
import type { Database, Queryable } from '../db/database.js';
import type { Config } from '../config.js';
import { cookie, hmac, randomToken, setCookie } from '../auth/security.js';
import { newSession, sendSession } from '../auth/sessions.js';
import type { Session } from '../auth/sessions.js';
import { reserve } from '../usage/usage.js';
import { HttpError } from '../errors.js';

async function seed(client: Queryable, workspace: string, timeZone: string) {
  const agent = (await client.query<{ id: string }>(`INSERT INTO agents(workspace_id,name,instructions,gmail_read,gmail_send,calendar_read,calendar_create,document_search)
    VALUES($1,'Work Assistant','Help with project references, inbox and scheduling. Cite sources and present external actions for approval.',true,true,true,true,true) RETURNING id`, [workspace])).rows[0];
  for (const thread of fiction) {
    for (const [index, text] of thread.notes.entries()) {
      await client.query(`INSERT INTO demo_emails(workspace_id,fixture_id,thread_id,sender,recipients,subject,body,sent_at,labels)
        VALUES($1,$2,$3,$4,$5,$6,$7,now()-$8*interval '1 hour',$9)`, [workspace, `${thread.key}-${index}`, thread.key,
        thread.address, ['reviewer@agentdo.example'], thread.subject, `${text}\n\n${thread.person}\n${thread.name}`, 5 + (3-index)*25, index === 3 ? ['INBOX','UNREAD'] : ['INBOX']]);
    }
  }
  for (const [index, [title, offset, hour, length]] of sampleEvents.entries()) {
    await client.query(`WITH event_start AS (SELECT ((date_trunc('day',now() AT TIME ZONE $6)+$3*interval '1 day'+$4*interval '1 hour') AT TIME ZONE $6) at)
      INSERT INTO demo_events(workspace_id,fixture_id,title,starts_at,ends_at,time_zone) SELECT $1,$2,$7,at,at+$5*interval '1 minute',$6 FROM event_start`,
    [workspace, `event-${index}`, offset, hour, length, timeZone, title]);
  }
  for (const sample of sampleDocuments) {
    const document = (await client.query<{ id: string }>(`INSERT INTO documents(workspace_id,filename,kind,size_bytes,seed_key,status,demo_fictional)
      VALUES($1,$2,'markdown',$3,$4,'completed',true) RETURNING id`, [workspace, sample.name, Buffer.byteLength(sample.content), sample.key])).rows[0];
    for (const [index, section] of sample.content.split(/\n(?=## )/).entries()) {
      await client.query(`INSERT INTO document_chunks(workspace_id,document_id,ordinal,heading,extraction,content) VALUES($1,$2,$3,$4,'markdown',$5)`,
        [workspace, document.id, index, section.split('\n')[0].replace(/^#+\s+/, ''), section]);
    }
    await client.query('INSERT INTO agent_documents(workspace_id,agent_id,document_id) VALUES($1,$2,$3)', [workspace, agent.id, document.id]);
  }
}

export async function startDemo(db: Database, config: Config, request: Request, response: Response, timeZone: string, previous?: Session) {
  if (previous && previous.mode !== 'demo') throw new HttpError(403, 'Only a Demo workspace can be reset.');
  const priorBrowser = cookie(request, config, 'browser');
  const browser = /^[\w-]{43}$/.test(priorBrowser) ? priorBrowser : randomToken();
  const workspace = randomUUID();
  const token = await db.transaction(async client => {
    const subjects = [`demo-browser:${hmac(config.secrets.demo, browser)}`, `demo-ip:${hmac(config.secrets.demo, request.ip || 'unknown')}`];
    await reserve(client, `demo-create:${workspace}`, subjects.map(subject => ({ subject, metric: 'demo_sessions', count: 1, limit: config.limits.demoCreations })));
    if (previous) {
      const active = await client.query(`UPDATE workspaces SET retired_at=now() WHERE id=$1 AND mode='demo' AND retired_at IS NULL RETURNING id`, [previous.workspaceId]);
      if (!active.rowCount) throw new HttpError(409, 'That Demo session has already been reset.');
      await client.query('UPDATE sessions SET revoked_at=now() WHERE id=$1', [previous.id]);
    }
    await client.query(`INSERT INTO workspaces(id,mode,time_zone) VALUES($1,'demo',$2)`, [workspace, timeZone]);
    await seed(client, workspace, timeZone);
    return newSession(client, workspace, config.demoTtl);
  });
  setCookie(response, config, 'browser', browser, 2592000);
  sendSession(response, config, token, 'demo');
}
