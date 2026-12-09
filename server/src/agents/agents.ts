import type { AgentConfig, Permissions } from '../../../shared/contracts/index.js';
import type { Database, Queryable } from '../db/database.js';
import { HttpError } from '../errors.js';

export interface Agent extends AgentConfig { id: string }
const projection = `SELECT a.id,a.name,a.instructions,jsonb_build_object('gmailRead',a.gmail_read,'gmailSend',a.gmail_send,
  'calendarRead',a.calendar_read,'calendarCreate',a.calendar_create,'documentSearch',a.document_search) AS permissions,
  coalesce((SELECT jsonb_agg(ad.document_id ORDER BY ad.document_id) FROM agent_documents ad
    WHERE ad.workspace_id=a.workspace_id AND ad.agent_id=a.id),'[]'::jsonb) AS "documentIds" FROM agents a`;

export async function listAgents(db: Queryable, workspace: string) {
  return (await db.query<Agent>(`${projection} WHERE a.workspace_id=$1 ORDER BY a.created_at`, [workspace])).rows;
}

export async function getAgent(db: Queryable, workspace: string, id: string) {
  const agent = (await db.query<Agent>(`${projection} WHERE a.workspace_id=$1 AND a.id=$2`, [workspace, id])).rows[0];
  if (!agent) throw new HttpError(404, 'Agent not found.');
  return agent;
}

export async function saveAgent(db: Database, workspace: string, agent: AgentConfig, id?: string) {
  return db.transaction(async tx => {
    const active = await tx.query('SELECT id FROM workspaces WHERE id=$1 AND retired_at IS NULL FOR UPDATE', [workspace]);
    if (!active.rowCount) throw new HttpError(409, 'This workspace is no longer active.');
    const { permissions: p } = agent;
    const values = [workspace,agent.name,agent.instructions,p.gmailRead,p.gmailSend,p.calendarRead,p.calendarCreate,p.documentSearch];
    const row = id ? await tx.query<{ id: string }>(`UPDATE agents SET name=$2,instructions=$3,gmail_read=$4,gmail_send=$5,
      calendar_read=$6,calendar_create=$7,document_search=$8 WHERE workspace_id=$1 AND id=$9 RETURNING id`, [...values,id])
      : await tx.query<{ id: string }>(`INSERT INTO agents(workspace_id,name,instructions,gmail_read,gmail_send,calendar_read,calendar_create,document_search)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`, values);
    const agentId = row.rows[0]?.id;
    if (!agentId) throw new HttpError(404, 'Agent not found.');
    const assigned = [...new Set(agent.documentIds)];
    if (assigned.length) {
      const found = await tx.query(`SELECT id FROM documents WHERE workspace_id=$1 AND id=ANY($2::uuid[]) AND status<>'deleting'`, [workspace, assigned]);
      if (found.rowCount !== assigned.length) throw new HttpError(404, 'One or more documents are unavailable.');
    }
    await tx.query('DELETE FROM agent_documents WHERE workspace_id=$1 AND agent_id=$2', [workspace,agentId]);
    if (assigned.length) await tx.query(`INSERT INTO agent_documents(workspace_id,agent_id,document_id)
      SELECT $1,$2,unnest($3::uuid[])`, [workspace,agentId,assigned]);
    await tx.query('UPDATE workspaces SET policy_version=policy_version+1 WHERE id=$1', [workspace]);
    return getAgent(tx, workspace, agentId);
  });
}

export function checkPermission(agent: Agent, permission: keyof Permissions) {
  if (!agent.permissions[permission]) throw new HttpError(403, 'The active agent does not have permission to use this tool.', 'agent_permission');
}
