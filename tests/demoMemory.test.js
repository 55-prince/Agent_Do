import assert from 'node:assert/strict';
import { test } from 'node:test';
import { demoEmails, demoEvents } from '../fixtures/demo/demoData.js';
import { seedDemoData, reserveDemoCreation } from '../backend/src/repositories/demoRepository.js';
import { getDemoEvents, searchDemoEmails } from '../backend/src/integrations/demo/demoReadTools.js';
import { actionPayloadHash, completeDemoAction, createPendingAction } from '../backend/src/repositories/actionsRepository.js';
import { claimAction, rejectAction } from '../backend/src/repositories/actionsRepository.js';
import { registerGoogleTools } from '../backend/src/mcp/googleTools.js';
import { issueMcpToken, verifyMcpToken } from '../backend/src/mcp/internalAuth.js';
import { sourceAllowed } from '../backend/src/repositories/memoryRepository.js';
import { prepareMemory, sourcesAllowed } from '../backend/src/services/conversationMemory.js';

test('Demo fixtures contain isolated, relative fictional mail and meetings', () => {
  const start = new Date('2026-12-10T05:00:00Z');
  const emails = demoEmails(start);
  const events = demoEvents(start);
  assert.equal(emails.length, 40);
  assert.equal(events.length, 15);
  assert(emails.some((email) => email.labels.includes('UNREAD')));
  assert(events.every((event) => event.startsAt > start));
  assert(emails.every((email) => email.sender.endsWith('@example.com')));
});

test('Demo seeding writes every record into only the supplied workspace', async () => {
  const calls = [];
  const client = { async query(sql, values) {
    calls.push({ sql, values });
    return { rows: [{ id: 'agent-1' }], rowCount: 1 };
  } };
  const agentId = await seedDemoData(client, 'demo-workspace', new Date());
  assert.equal(agentId, 'agent-1');
  assert.equal(calls.length, 56);
  assert(calls.every((call) => call.values[0] === 'demo-workspace'));
  assert.equal(calls.filter((call) => call.sql.includes('demo_emails')).length, 40);
  assert.equal(calls.filter((call) => call.sql.includes('demo_events')).length, 15);
});

test('Demo creation quota uses atomic counters for visitor and application', async () => {
  const calls = [];
  const client = { async query(sql, values) {
    calls.push({ sql, values });
    return { rowCount: 1 };
  } };
  assert.equal(await reserveDemoCreation(client, 'visitor-hash', 12), true);
  assert.equal(calls.length, 2);
  assert(calls.every((call) => call.sql.includes('ON CONFLICT')));
  assert.deepEqual(calls.map((call) => call.values[0]),
    ['demo-visitor:visitor-hash', 'application']);
});

test('MCP classification is signed and Demo proposals retain it without Google access', async () => {
  const secret = 'test-secret-with-more-than-thirty-two-characters';
  const token = issueMcpToken({ workspaceId: 'owner', sessionId: 'session',
    dataClass: 'fictional' }, { id: 'chat', agentId: 'agent' }, 'run', secret);
  assert.equal(verifyMcpToken(token, secret).dataClass, 'fictional');
  const calls = [];
  const client = { async query(sql, values) {
    calls.push({ sql, values });
    if (sql.includes('SELECT a.gmail_send')) return { rows: [{ gmail_send: true }] };
    if (sql.includes('SELECT a.id, a.type')) return { rows: [] };
    if (sql.includes('INSERT INTO agentdo.workflows')) {
      return { rows: [{ id: 'workflow' }] };
    }
    if (sql.includes('INSERT INTO agentdo.actions')) {
      return { rows: [{ id: 'action' }] };
    }
    return { rows: [] };
  }, release() {} };
  const db = { async connect() { return client; } };
  const id = await createPendingAction(db, {
    workspaceId: 'owner', sessionId: 'session', chatId: 'chat',
    agentId: 'agent', runId: 'run', mode: 'demo', dataClass: 'fictional',
  }, 'gmail', 'gmail.send', 'gmail_send', {
    to: 'maya@example.com', subject: 'Review', body: 'See you there.',
  });
  assert.equal(id, 'action');
  assert.equal(calls.find((call) => call.sql.includes('INSERT INTO agentdo.actions'))
    .values.at(-1), 'fictional');
  assert(!calls.some((call) => call.sql.includes('JOIN agentdo.google_connections')));
});

test('Calendar proposals cannot include a follow-up email without send permission', async () => {
  const client = { async query(sql) {
    if (sql.includes('SELECT a.gmail_send')) {
      return { rows: [{ calendar_create: true, gmail_send: false }] };
    }
    return { rows: [], rowCount: 1 };
  }, release() {} };
  await assert.rejects(createPendingAction({ async connect() { return client; } }, {
    workspaceId: 'owner', sessionId: 'session', chatId: 'chat', agentId: 'agent',
    runId: 'run', mode: 'demo', dataClass: 'fictional',
  }, 'calendar', 'calendar.create', 'calendar_create', {
    title: 'Review', startsAt: '2026-12-11T10:45:00+05:30',
    endsAt: '2026-12-11T11:15:00+05:30', timeZone: 'Asia/Calcutta',
    attendees: [], confirmationEmail: { to: 'maya@example.com', subject: 'Review' },
  }), /not permitted/);
});

test('Demo reads scope SQL to workspace and classify changed records private', async () => {
  const calls = [];
  const db = { async query(sql, values) {
    calls.push({ sql, values });
    if (sql.includes('demo_emails')) {
      return { rows: [{ id: 'mail-1', threadId: 'thread-1', fictional: false }] };
    }
    return { rows: [{ id: 'event-1', title: 'Review', startsAt: new Date(),
      endsAt: new Date(), timeZone: 'Asia/Calcutta', attendees: [], fictional: true }] };
  } };
  const mail = await searchDemoEmails(db, 'owner', { query: 'in:sent' });
  const calendar = await getDemoEvents(db, 'owner', {
    from: '2026-12-10T09:00:00+05:30', to: '2026-12-11T09:00:00+05:30',
  });
  assert.equal(mail.dataClass, 'private');
  assert.equal(calendar.dataClass, 'fictional');
  assert(calls.every((call) => call.values[0] === 'owner' &&
    call.sql.includes('workspace_id = $1')));
});

test('A simulated booking and dependent email proposal commit atomically', async () => {
  const payload = { title: 'Review', startsAt: '2026-12-11T10:45:00+05:30',
    endsAt: '2026-12-11T11:15:00+05:30', timeZone: 'Asia/Calcutta',
    attendees: ['maya@example.com'] };
  const followUp = { to: 'maya@example.com', subject: 'Review confirmed' };
  const saved = { id: 'action-1', workspace_id: 'owner', chat_id: 'chat-1',
    agent_id: 'agent-1', workflow_id: 'flow-1', type: 'calendar.create',
    payload, follow_up: followUp, payload_digest: actionPayloadHash('calendar.create',
      payload, followUp), gmail_send: true, calendar_create: true, prerequisite_id: null,
    lease_id: 'lease-1', lookup_id: '11111111-1111-4111-8111-111111111111',
    data_class: 'fictional' };
  const calls = [];
  const client = { async query(sql, values) {
    calls.push({ sql, values });
    if (sql.includes('SELECT ac.*')) return { rows: [saved], rowCount: 1 };
    if (sql.includes('SELECT id FROM agentdo.demo_events')) return { rowCount: 0 };
    if (sql.includes('INSERT INTO agentdo.demo_events')) {
      return { rows: [{ id: saved.lookup_id }], rowCount: 1 };
    }
    return { rows: [{ id: 'owner' }], rowCount: 1 };
  }, release() { calls.push({ sql: 'RELEASE' }); } };
  const result = await completeDemoAction({ async connect() { return client; } },
    { ...saved, leaseId: 'lease-1' });
  assert.equal(result.status, 'successful');
  assert(calls.some((call) => call.sql.includes('INSERT INTO agentdo.demo_events')));
  assert.equal(calls.find((call) => call.sql.includes('INSERT INTO agentdo.demo_events'))
    .values.at(-1), true);
  assert(calls.some((call) => call.sql.includes("'gmail.send'")));
  assert(calls.some((call) => call.sql === 'COMMIT'));
  assert(!calls.some((call) => /googleapis|gmail\.google/i.test(call.sql)));
});

test('Revoked document and Google grants are excluded from memory', async () => {
  const db = { async query() { return { rowCount: 0 }; } };
  assert.equal(await sourceAllowed(db, 'owner', 'agent',
    { type: 'document', documentId: '11111111-1111-4111-8111-111111111111' }), false);
  assert.equal(await sourcesAllowed(db, 'owner', 'agent',
    [{ type: 'gmail', grantVersion: 2, permission: 'read' }]), false);
  assert.equal(await sourcesAllowed(db, 'owner', 'agent', [{ type: 'demo' }]), true);
});

test('An invalidated summary is removed before context is built', async () => {
  const calls = [];
  const db = { async query(sql, values) {
    calls.push({ sql, values });
    if (sql.includes('FROM agentdo.chat_summaries')) {
      return { rows: [{ content: 'Revoked private text', throughSequence: 2,
        sources: [{ type: 'gmail', grantVersion: 1, permission: 'read' }],
        dataClass: 'private', policyVersion: '1', currentPolicyVersion: '1' }] };
    }
    if (sql.includes('FROM agentdo.messages')) return { rows: [] };
    return { rowCount: 0 };
  } };
  const result = await prepareMemory(db, 'owner', 'chat', 'agent',
    [{ sequence: 3, role: 'user', content: 'Next', sources: [] }]);
  assert.equal(result, null);
  assert(calls.some((call) => call.sql.includes('DELETE FROM agentdo.chat_summaries')));
});

test('MCP Demo email reads use the synthetic workspace and no Google transport', async () => {
  const handlers = new Map();
  const server = { registerTool(name, _definition, handler) {
    handlers.set(name, handler);
  } };
  const current = { mode: 'demo', gmail_read: true, gmail_send: false,
    calendar_read: false, calendar_create: false, gmail_ready: true,
    calendar_ready: true };
  const db = { async query(sql, values) {
    assert.match(sql, /agentdo\.demo_emails/);
    assert.equal(values[0], 'owner');
    return { rows: [{ id: 'mail-1', threadId: 'thread', fictional: true }] };
  } };
  registerGoogleTools(server, db, { workspaceId: 'owner' },
    async () => current, current);
  const result = await handlers.get('gmail_search')({ query: 'launch' });
  const data = JSON.parse(result.content[0].text);
  assert.equal(data.dataClass, 'fictional');
  assert.equal(data.messages[0].id, 'mail-1');
  assert(!handlers.has('gmail_propose_send'));
});

test('Repeated Demo approval and rejection do not dispatch an action', async () => {
  const calls = [];
  const client = { async query(sql) {
    calls.push(sql);
    if (sql.includes('SELECT ac.*')) {
      return { rows: [{ status: 'successful' }], rowCount: 1 };
    }
    return { rowCount: 1 };
  }, release() {} };
  const db = { async connect() { return client; }, async query(sql, values) {
    calls.push(sql);
    assert.deepEqual(values, ['owner', 'action']);
    return { rows: [{ id: 'action', status: 'rejected' }] };
  } };
  const repeated = await claimAction(db, {
    workspaceId: 'owner', sessionId: 'session', mode: 'demo',
  }, 'action');
  assert.equal(repeated.claimed, false);
  assert.equal(repeated.status, 'successful');
  assert.equal((await rejectAction(db, 'owner', 'action')).status, 'rejected');
  assert(!calls.some((sql) => sql.includes('INSERT INTO agentdo.demo_')));
});

test('Rolling memory summarizes permitted older turns and skips revoked facts', async () => {
  const calls = [];
  const db = { async query(sql, values) {
    calls.push({ sql, values });
    if (sql.includes('FROM agentdo.chat_summaries')) return { rows: [] };
    if (sql.includes('FROM agentdo.messages')) return { rows: [
      { sequence: 1, role: 'assistant', content: 'revoked mail', dataClass: 'private',
        sources: [{ type: 'gmail', grantVersion: 1, permission: 'read' }] },
      { sequence: 2, role: 'user', content: 'Remember the launch date',
        dataClass: 'fictional', sources: [] },
    ] };
    if (sql.includes('FROM agentdo.google_connections')) return { rowCount: 0 };
    return { rowCount: 1 };
  } };
  let input;
  const summary = await prepareMemory(db, 'owner', 'chat', 'agent',
    [{ sequence: 3, content: 'Recent', sources: [], dataClass: 'fictional' }],
    async (request) => { input = request; return { text: 'Launch date remains open.' }; });
  assert.equal(summary.content, 'Launch date remains open.');
  assert.equal(summary.dataClass, 'fictional');
  assert(!input.messages[1].content.includes('revoked mail'));
  assert.deepEqual(summary.sources, []);
  assert(calls.some((call) => call.sql.includes('INSERT INTO agentdo.chat_summaries')));
});
