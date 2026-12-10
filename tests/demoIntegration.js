import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import { createDatabasePool } from '../backend/src/config/database.js';

if (process.env.RUN_DEMO_INTEGRATION !== '1') {
  throw new Error('Set RUN_DEMO_INTEGRATION=1 to use isolated fictional cloud resources.');
}

const port = Number(process.env.INTEGRATION_PORT ?? 3199);
const baseUrl = `http://127.0.0.1:${port}`;
process.env.PORT = String(port);
process.env.APP_BASE_URL = baseUrl;
const { default: app, closeDatabase } = await import('../backend/src/app.js');
const server = app.listen(port, '127.0.0.1');
await new Promise((resolve) => server.once('listening', resolve));
const cookies = new Map();
const db = createDatabasePool();

// Keep the opaque session cookie in this test process, never in output.
function recordCookies(response) {
  for (const header of response.headers.getSetCookie()) {
    const [name, value] = header.split(';')[0].split('=');
    if (value) cookies.set(name, value);
  }
}

// Send a same-origin request using only this test browser's cookies.
async function request(path, method = 'GET', body, csrfToken) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      ...(method !== 'GET' ? { origin: baseUrl } : {}),
      ...(body ? { 'content-type': 'application/json' } : {}),
      ...(csrfToken ? { 'x-csrf-token': csrfToken } : {}),
      cookie: [...cookies].map(([name, value]) => `${name}=${value}`).join('; '),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  recordCookies(response);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`${path}: HTTP ${response.status}: ${data.message ?? 'request failed'}`);
  return data;
}

// Submit one example prompt and require a completed server-sent response.
async function sendMessage(chatId, content, csrfToken) {
  const response = await fetch(`${baseUrl}/api/chats/${chatId}/messages`, {
    method: 'POST',
    headers: {
      origin: baseUrl, 'content-type': 'application/json',
      'x-csrf-token': csrfToken,
      cookie: [...cookies].map(([name, value]) => `${name}=${value}`).join('; '),
    },
    body: JSON.stringify({ requestId: randomUUID(), content }),
  });
  if (!response.ok) throw new Error(`Chat HTTP ${response.status}.`);
  const events = (await response.text()).split('\n')
    .filter((line) => line.startsWith('data: '))
    .map((line) => JSON.parse(line.slice(6)));
  const failure = events.find((event) => event.type === 'error');
  if (failure) throw new Error(`Chat: ${failure.message}`);
  assert(events.some((event) => event.type === 'completed'));
  return events.filter((event) => event.type === 'text')
    .map((event) => event.text).join('');
}

// Resolve this test session's workspace for read-only verification queries.
async function workspaceId() {
  const rawToken = cookies.get('agentdo_session');
  const tokenHash = createHash('sha256').update(decodeURIComponent(rawToken)).digest('hex');
  const result = await db.query(
    `SELECT workspace_id FROM agentdo.sessions WHERE token_hash = $1`, [tokenHash]);
  return result.rows[0].workspace_id;
}

// Exercise the real HTTP, AI, MCP, approval, Storage and persistence paths.
async function main() {
  const started = await request('/api/demo/start', 'POST');
  console.log(`demo_start=ok sample_documents=${started.sampleDocumentsReady}`);
  assert.equal(started.sampleDocumentsReady, true);
  const firstWorkspace = await workspaceId();
  const session = await request('/api/session');
  assert.equal(session.mode, 'demo');
  const agents = (await request('/api/agents')).agents;
  const documents = (await request('/api/documents')).documents;
  assert.equal(agents.length, 1);
  assert.equal(documents.length, 3);
  console.log(`seed=ok agents=${agents.length} documents=${documents.length}`);

  const prompts = (await request('/api/demo/prompts')).prompts;
  const chat = (await request('/api/chats', 'POST',
    { agentId: agents[0].id }, session.csrfToken)).chat;
  const multiToolAnswer = await sendMessage(chat.id, prompts[0], session.csrfToken);
  assert(multiToolAnswer.length > 0);
  console.log('multi_tool_answer=ok');
  if (process.env.INTEGRATION_SKIP_DOCUMENT !== '1') {
    const documentAnswer = await sendMessage(chat.id, prompts[2], session.csrfToken);
    console.log(`document_answer=${documentAnswer.length > 0}`);
    const transcript = await request(`/api/chats/${chat.id}`);
    assert(transcript.messages.some((message) => message.citations?.length));
    console.log('document_citation=ok');
  }

  const bookingAnswer = await sendMessage(chat.id, prompts[1], session.csrfToken);
  console.log(`booking_answer=${bookingAnswer.length > 0}`);
  const actions = (await request(`/api/actions/chats/${chat.id}`)).actions;
  const booking = actions.find((action) =>
    action.type === 'calendar.create' && action.status === 'pending');
  assert(booking, 'The agent did not propose a Calendar booking.');
  const approvedBooking = (await request(`/api/actions/${booking.id}/approve`,
    'POST', undefined, session.csrfToken)).action;
  assert.equal(approvedBooking.status, 'successful');
  const dependent = (await request(`/api/actions/chats/${chat.id}`)).actions
    .find((action) => action.type === 'gmail.send' &&
      action.prerequisiteId === booking.id && action.status === 'pending');
  assert(dependent, 'A separate confirmation email card was not created.');
  const approvedEmail = (await request(`/api/actions/${dependent.id}/approve`,
    'POST', undefined, session.csrfToken)).action;
  assert.equal(approvedEmail.status, 'successful');
  console.log('simulated_booking_and_email=ok');

  const saved = await request(`/api/chats/${chat.id}`);
  assert(saved.messages.length >= (process.env.INTEGRATION_SKIP_DOCUMENT === '1' ? 4 : 6));
  const resumed = await request('/api/session');
  assert.equal(resumed.mode, 'demo');
  console.log('reload_persistence=ok');

  const usage = await request('/api/session/usage');
  assert(usage.chat.used >= (process.env.INTEGRATION_SKIP_DOCUMENT === '1' ? 2 : 3));
  console.log(`usage=ok chat_used=${usage.chat.used}`);
  const invocations = await db.query(
    `SELECT name FROM agentdo.tool_invocations
     WHERE workspace_id = $1 AND status = 'completed'`, [firstWorkspace]);
  console.log(`mcp_tools=${invocations.rows.map((row) => row.name).join(',')}`);
  assert(invocations.rows.some((row) => row.name === 'gmail_search'));
  assert(invocations.rows.some((row) => row.name === 'calendar_free_busy'));
  assert(invocations.rows.some((row) => row.name === 'document_search'));

  await request('/api/demo/reset', 'POST', undefined, session.csrfToken);
  const resetSession = await request('/api/session');
  assert.equal(resetSession.mode, 'demo');
  assert.equal((await request('/api/chats')).chats.length, 0);
  assert.equal((await request('/api/documents')).documents.length, 3);
  const counts = await db.query(
    `SELECT
       (SELECT count(*) FROM agentdo.demo_emails WHERE workspace_id = $1) AS emails,
       (SELECT count(*) FROM agentdo.demo_events WHERE workspace_id = $1) AS events`,
    [firstWorkspace],
  );
  assert.equal(Number(counts.rows[0].emails), 40);
  assert.equal(Number(counts.rows[0].events), 15);
  console.log('reset=ok emails=40 events=15');

  const otherBrowser = await fetch(`${baseUrl}/api/demo/start`, {
    method: 'POST', headers: { origin: baseUrl },
  });
  assert.equal(otherBrowser.status, 201);
  const otherCookie = otherBrowser.headers.getSetCookie()
    .find((value) => value.startsWith('agentdo_session='))
    .split(';')[0];
  const otherToken = decodeURIComponent(otherCookie.split('=')[1]);
  const otherHash = createHash('sha256').update(otherToken).digest('hex');
  const otherWorkspace = await db.query(
    `SELECT workspace_id FROM agentdo.sessions WHERE token_hash = $1`, [otherHash]);
  assert.notEqual(otherWorkspace.rows[0].workspace_id, firstWorkspace);
  const otherChats = await fetch(`${baseUrl}/api/chats`, {
    headers: { cookie: otherCookie },
  });
  assert.equal(otherChats.status, 200);
  assert.equal((await otherChats.json()).chats.length, 0);
  console.log('separate_browser_workspace=ok');
}

try {
  await main();
} finally {
  await db.end();
  await new Promise((resolve) => server.close(resolve));
  await closeDatabase();
}
