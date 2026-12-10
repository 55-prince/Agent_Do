import { createHmac, randomBytes } from 'node:crypto';
import {
  demoAgentInstructions, demoAgentName, demoDocuments,
} from '../../../fixtures/demo/demoData.js';
import { listDocuments } from '../repositories/documentsRepository.js';
import { clearDemoData, reserveDemoCreation, seedDemoData } from '../repositories/demoRepository.js';
import { createDemoWorkspace } from '../repositories/workspacesRepository.js';
import { issueSession } from './sessionService.js';
import { addDocument, deleteDocument } from './documentService.js';
import { updateAgent } from '../repositories/agentsRepository.js';

// Bind anonymous creation limits to a browser identifier without storing it raw.
function visitorHash(visitorId) {
  const secret = process.env.DEMO_ABUSE_HMAC_KEY || process.env.OAUTH_STATE_SECRET;
  if (!secret || Buffer.byteLength(secret) < 32) {
    throw new Error('Demo abuse protection is not configured.');
  }
  return createHmac('sha256', secret).update(visitorId).digest('hex');
}

// Add sample originals through the same private document pipeline as user uploads.
async function seedDemoDocuments(db, workspaceId, sessionId, agentId) {
  const auth = { workspaceId, sessionId, mode: 'demo' };
  const documentIds = [];
  for (const sample of demoDocuments) {
    const id = await addDocument(db, auth, sample.filename, 'markdown',
      Buffer.from(sample.text), true);
    documentIds.push(id);
  }
  await updateAgent(db, workspaceId, agentId, {
    name: demoAgentName,
    instructions: demoAgentInstructions,
    gmailRead: true, gmailSend: true, calendarRead: true,
    calendarCreate: true, documentSearch: true, documentIds,
  });
  const stored = await listDocuments(db, workspaceId);
  if (stored.some((document) => documentIds.includes(document.id) &&
      document.status !== 'completed')) {
    throw new Error('Sample documents could not all be indexed.');
  }
}

// Create an isolated workspace, dataset and short-lived anonymous session.
export async function startDemoSession(db, visitorId) {
  const visitor = visitorId || randomBytes(24).toString('base64url');
  const limit = Number(process.env.DEMO_CREATIONS_PER_DAY ?? 12);
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
    throw new Error('Demo creation limit is invalid.');
  }
  const client = await db.connect();
  let workspaceId;
  let session;
  let agentId;
  try {
    await client.query('BEGIN');
    if (!await reserveDemoCreation(client, visitorHash(visitor), limit)) {
      throw new Error('Demo creation limit reached. Try again tomorrow.');
    }
    const workspace = await createDemoWorkspace(client, 'Asia/Calcutta');
    workspaceId = workspace.id;
    session = await issueSession(client, workspaceId,
      process.env.DEMO_SESSION_TTL_SECONDS ?? 86400);
    agentId = await seedDemoData(client, workspaceId, new Date());
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
  let sampleDocumentsReady = true;
  try {
    await seedDemoDocuments(db, workspaceId, session.sessionId, agentId);
  } catch {
    sampleDocumentsReady = false;
  }
  return { ...session, visitorId: visitor, sampleDocumentsReady };
}

// Restore one Demo workspace and rotate its session after clearing old data.
export async function resetDemoSession(db, auth, visitorId) {
  if (auth.mode !== 'demo') throw new Error('Demo session required.');
  const visitor = visitorId || randomBytes(24).toString('base64url');
  const limit = Number(process.env.DEMO_CREATIONS_PER_DAY ?? 12);
  const quotaClient = await db.connect();
  try {
    await quotaClient.query('BEGIN');
    if (!await reserveDemoCreation(quotaClient, visitorHash(visitor), limit)) {
      throw new Error('Demo reset limit reached. Try again tomorrow.');
    }
    await quotaClient.query('COMMIT');
  } catch (error) {
    await quotaClient.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    quotaClient.release();
  }
  const documents = await listDocuments(db, auth.workspaceId);
  for (const document of documents) {
    await deleteDocument(db, auth, document.id);
  }
  const client = await db.connect();
  let session;
  let agentId;
  try {
    await client.query('BEGIN');
    await clearDemoData(client, auth.workspaceId);
    await client.query(
      `UPDATE agentdo.sessions SET revoked_at = now()
       WHERE workspace_id = $1 AND revoked_at IS NULL`,
      [auth.workspaceId],
    );
    session = await issueSession(client, auth.workspaceId,
      process.env.DEMO_SESSION_TTL_SECONDS ?? 86400);
    agentId = await seedDemoData(client, auth.workspaceId, new Date());
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
  let sampleDocumentsReady = true;
  try {
    await seedDemoDocuments(db, auth.workspaceId, session.sessionId, agentId);
  } catch {
    sampleDocumentsReady = false;
  }
  return { ...session, visitorId: visitor, sampleDocumentsReady };
}
