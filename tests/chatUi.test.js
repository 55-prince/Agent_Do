import test from 'node:test';
import assert from 'node:assert/strict';
import authReducer, { loadSession } from '../frontend/src/store/slices/authSlice.js';
import chatsReducer, {
  openChat,
  removeChat,
  renameChat,
  sendMessage,
  startChat,
  stopActiveGeneration,
  syncMessages,
} from '../frontend/src/store/slices/chatsSlice.js';
import { sendChatMessage } from '../frontend/src/services/chats.js';
import {
  buildTranscriptTimeline,
  formatChatTitle,
} from '../frontend/src/utils/chatUi.js';
import {
  beginChatRun,
  deleteChat,
  failChatRun,
  findChat,
  listChats,
  listMessages,
  renameChat as renameChatRow,
} from '../backend/src/repositories/chatsRepository.js';
import { callInternalTool, ToolExecutionError } from '../backend/src/mcp/internalClient.js';
import { chatsController } from '../backend/src/controllers/chatsController.js';
import { sessionController } from '../backend/src/controllers/sessionController.js';
import { createAgentGraph } from '../backend/src/services/agentGraph.js';
import { resetProviderCooldowns } from '../backend/src/services/aiProviderService.js';

test('formatChatTitle creates concise readable labels from user prompts', () => {
  assert.equal(formatChatTitle('   '), 'New conversation');
  assert.equal(formatChatTitle('check my calendar'), 'Check my calendar');
  const long = 'write an email to shayan about tomorrow morning power system class notes and schedule';
  const formatted = formatChatTitle(long);
  assert.match(formatted, /^Write an email.*…$/);
  assert(formatted.length <= 53);
});

test('buildTranscriptTimeline keeps approval cards inline with their proposing turn', () => {
  const messages = [
    { id: 'm1', runId: 'run-1', role: 'user', content: 'Book a meeting with Shayan', createdAt: '2026-12-10T10:00:00Z' },
    { id: 'm2', runId: 'run-1', role: 'assistant', content: 'Proposed a Calendar booking.', createdAt: '2026-12-10T10:00:05Z' },
    { id: 'm3', runId: 'run-2', role: 'user', content: 'Summarize my documents', createdAt: '2026-12-10T10:01:00Z' },
    { id: 'm4', runId: 'run-2', role: 'assistant', content: 'Here is the summary.', createdAt: '2026-12-10T10:01:05Z' },
  ];
  const actions = [
    { id: 'a1', chatId: 'chat-1', runId: 'run-1', type: 'calendar.create', status: 'successful', createdAt: '2026-12-10T10:00:03Z' },
    { id: 'a2', chatId: 'chat-1', runId: 'run-1', type: 'gmail.send', status: 'pending', createdAt: '2026-12-10T10:02:00Z' },
  ];

  const timeline = buildTranscriptTimeline(messages, actions, 'chat-1');
  assert.equal(timeline.leadingActions.length, 0);
  assert.equal(timeline.trailingActions.length, 0);
  assert.deepEqual(
    timeline.actionsAfterMessage.get(1)?.map((a) => a.id),
    ['a1', 'a2'],
  );
  assert.equal(timeline.actionsAfterMessage.get(3), undefined);
});

test('buildTranscriptTimeline anchors interrupted turns and chronological fallbacks cleanly', () => {
  const messages = [
    { id: 'm1', runId: 'run-1', role: 'user', content: 'Send email', createdAt: '2026-12-10T10:00:00Z' },
    { id: 'm2', role: 'user', content: 'Follow up question', createdAt: '2026-12-10T10:01:00Z' },
  ];
  const actions = [
    { id: 'a1', chatId: 'chat-1', runId: 'run-1', type: 'gmail.send', status: 'pending', createdAt: '2026-12-10T10:00:02Z' },
    { id: 'a2', chatId: 'chat-1', runId: null, type: 'calendar.create', status: 'pending', createdAt: '2026-12-10T10:02:00Z' },
  ];

  const timeline = buildTranscriptTimeline(messages, actions, 'chat-1');
  assert.deepEqual(timeline.actionsAfterMessage.get(0)?.map((a) => a.id), ['a1']);
  assert.deepEqual(timeline.actionsAfterMessage.get(1)?.map((a) => a.id), ['a2']);
});

test('chatsSlice appends user message optimistically, updates title, and reconciles cleanly', () => {
  let state = chatsReducer(undefined, { type: '@@init' });
  const initialChat = { id: 'chat-1', agentId: 'a-1', agentName: 'wen agent', title: 'New conversation' };
  state = chatsReducer(state, startChat.pending('req-start', 'a-1'));
  state = chatsReducer(state, startChat.fulfilled(initialChat, 'req-start', 'a-1'));

  state = chatsReducer(
    state,
    sendMessage.pending('req-send-1', 'write a mail to shayan'),
  );
  assert.equal(state.messages.length, 1);
  assert.equal(state.messages[0].role, 'user');
  assert.equal(state.messages[0].content, 'write a mail to shayan');
  assert.equal(state.active.title, 'Write a mail to shayan');
  assert.equal(state.items[0].title, 'Write a mail to shayan');

  state = chatsReducer(
    state,
    sendMessage.fulfilled(
      {
        chat: { ...initialChat, title: 'Write a mail to shayan' },
        messages: [
          { id: 'db-1', runId: 'run-1', role: 'user', content: 'write a mail to shayan' },
          { id: 'db-2', runId: 'run-1', role: 'assistant', content: 'Proposal ready.' },
        ],
      },
      'req-send-1',
      'write a mail to shayan',
    ),
  );
  assert.equal(state.messages.length, 2);
  assert.equal(state.messages[0].id, 'db-1');

  state = chatsReducer(
    state,
    sendMessage.pending('req-send-2', 'offline prompt'),
  );
  assert.equal(state.messages.length, 3);
  state = chatsReducer(
    state,
    sendMessage.rejected(new Error('Network error'), 'req-send-2', 'offline prompt'),
  );
  assert.equal(state.messages.length, 2);

  state = chatsReducer(
    state,
    syncMessages({ chatId: 'chat-1', chat: initialChat, messages: [{ id: 'db-1', role: 'user', content: 'x' }] }),
  );
  assert.equal(state.messages.length, 1);
  state = chatsReducer(
    state,
    openChat.pending('req-open', 'chat-1'),
  );
  state = chatsReducer(
    state,
    openChat.fulfilled({ chat: { ...initialChat, title: 'Saved title' }, messages: [] }, 'req-open', 'chat-1'),
  );
  assert.equal(state.active.title, 'Saved title');
});

test('chatsRepository resolves legacy agent-named titles and selects message runId', async () => {
  const queries = [];
  const db = {
    async query(sql) {
      queries.push(sql);
      if (sql.includes('ORDER BY sequence')) {
        return { rows: [{ id: 'm1', runId: 'r1', sequence: 1, role: 'user', content: 'hi', citations: [] }] };
      }
      return {
        rows: [
          {
            id: 'c1',
            agentId: 'a1',
            title: 'wen agent',
            agentName: 'wen agent',
            firstPrompt: 'schedule 9am call with shayan',
            createdAt: '2026-12-10T10:00:00Z',
          },
        ],
      };
    },
    async connect() {
      return {
        async query(sql) {
          queries.push(sql);
          if (sql.includes('SELECT id, next_sequence')) {
            return { rowCount: 1, rows: [{ id: 'c1', next_sequence: 1 }] };
          }
          if (sql.includes('SELECT state FROM agentdo.chat_runs')) return { rowCount: 0, rows: [] };
          if (sql.includes('INSERT INTO agentdo.usage_buckets')) return { rowCount: 1, rows: [{ consumed: 1 }] };
          if (sql.includes('INSERT INTO agentdo.chat_runs')) return { rowCount: 1, rows: [{ id: 'run-1' }] };
          return { rowCount: 1, rows: [] };
        },
        release() {},
      };
    },
  };

  const listed = await listChats(db, 'ws-1');
  assert.equal(listed[0].title, 'Schedule 9am call with shayan');
  assert.equal('firstPrompt' in listed[0], false);

  const found = await findChat(db, 'ws-1', 'c1');
  assert.equal(found.title, 'Schedule 9am call with shayan');

  const messages = await listMessages(db, 'ws-1', 'c1');
  assert.equal(messages[0].runId, 'r1');

  const begun = await beginChatRun(db, {
    workspaceId: 'ws-1',
    chatId: 'c1',
    requestId: 'req-1',
    content: 'book a friday morning slot',
    mode: 'live',
    sessionId: 'sess-1',
  });
  assert.equal(begun.status, 'started');
  assert(queries.some((sql) => sql.includes('title = CASE WHEN next_sequence = 1')));
});

test('sendChatMessage resets idle timer on SSE keepalives and fails cleanly on silent hang', async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  const encoder = new TextEncoder();
  globalThis.fetch = async () => ({
    ok: true,
    body: new ReadableStream({
      start(controller) {
        controller.enqueue(encoder.encode(': keepalive\n\n'));
        setTimeout(() => {
          controller.enqueue(encoder.encode('data: {"type":"text","text":"ok"}\n\n'));
          controller.enqueue(encoder.encode('data: {"type":"completed"}\n\n'));
          controller.close();
        }, 40);
      },
    }),
  });

  const events = [];
  for await (const event of sendChatMessage('c1', 'hi', 'csrf', undefined, 80)) {
    events.push(event);
  }
  assert.deepEqual(events.map((e) => e.type), ['text', 'completed']);

  globalThis.fetch = async (_url, init) => {
    await new Promise((_, reject) => {
      init.signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
    });
  };
  await assert.rejects(
    async () => {
      for await (const _event of sendChatMessage('c1', 'hi', 'csrf', undefined, 30)) {
        // should abort on timeout
      }
    },
    /stopped responding/i,
  );
});

test('stopActiveGeneration settles immediately without waiting for slow chat reload', async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  globalThis.fetch = async (url, init) => {
    if (String(url).includes('/messages')) {
      return {
        ok: true,
        body: new ReadableStream({
          start() {
            init.signal?.addEventListener('abort', () => {});
          },
          cancel() {},
        }),
      };
    }
    return new Promise(() => {});
  };

  const dispatched = [];
  const state = {
    auth: { status: 'authenticated', logoutStatus: 'idle', csrfToken: 'csrf-1' },
    chats: {
      active: { id: 'chat-1', agentId: 'a-1', title: 'Test' },
      sendStatus: 'loading',
      openRequestId: null,
      startRequestId: null,
    },
  };

  const thunkPromise = sendMessage('hello')(
    (action) => {
      dispatched.push(action);
      return action;
    },
    () => ({ ...state, chats: { ...state.chats, sendStatus: 'idle' } }),
    undefined,
  );

  await new Promise((resolve) => setTimeout(resolve, 25));
  const tStop = Date.now();
  stopActiveGeneration();
  const result = await thunkPromise;
  assert(Date.now() - tStop < 500);
  assert.equal(result.error.message, 'Generation stopped.');
});

test('renameChat and deleteChat repository helpers update title and clear prerequisite links', async () => {
  const queries = [];
  const db = {
    async query(sql, params) {
      queries.push({ sql, params });
      if (sql.includes('UPDATE agentdo.chats SET title')) {
        return { rowCount: 1, rows: [{ id: params[1] }] };
      }
      return {
        rows: [{
          id: '11111111-1111-4111-8111-111111111111',
          agentId: 'a1',
          title: 'Renamed Topic',
          agentName: 'Auto_Agent',
          firstPrompt: 'original',
        }],
      };
    },
    async connect() {
      return {
        async query(sql, params) {
          queries.push({ sql, params });
          if (sql.includes('DELETE FROM agentdo.chats')) {
            return { rowCount: 1, rows: [{ id: params[1] }] };
          }
          return { rowCount: 1, rows: [] };
        },
        release() {},
      };
    },
  };

  const renamed = await renameChatRow(db, 'ws-1', '11111111-1111-4111-8111-111111111111', 'Renamed Topic');
  assert.equal(renamed.title, 'Renamed Topic');
  assert(await deleteChat(db, 'ws-1', '11111111-1111-4111-8111-111111111111'));
  assert(queries.some((q) => q.sql.includes('SET prerequisite_id = NULL')));
  assert(queries.some((q) => q.sql.includes('DELETE FROM agentdo.chats')));
});

test('chatsController rename and remove validate IDs and return expected status codes', async () => {
  const validId = '11111111-1111-4111-8111-111111111111';
  const controller = chatsController(() => ({
    async query(sql) {
      if (sql.includes('UPDATE agentdo.chats SET title')) return { rowCount: 1, rows: [{ id: validId }] };
      return { rows: [{ id: validId, title: 'Quarterly Review', agentName: 'Auto_Agent' }] };
    },
    async connect() {
      return {
        async query(sql) {
          if (sql.includes('DELETE FROM agentdo.chats')) return { rowCount: 1, rows: [{ id: validId }] };
          return { rowCount: 1, rows: [] };
        },
        release() {},
      };
    },
  }));

  const makeRes = () => {
    const out = { statusCode: 200, body: null, ended: false };
    return {
      out,
      status(code) { out.statusCode = code; return this; },
      json(data) { out.body = data; return this; },
      end() { out.ended = true; return this; },
    };
  };

  const badRename = makeRes();
  await controller.rename({ auth: { workspaceId: 'ws-1' }, params: { id: 'bad' }, body: { title: 'x' } }, badRename);
  assert.equal(badRename.out.statusCode, 400);

  const okRename = makeRes();
  await controller.rename({ auth: { workspaceId: 'ws-1' }, params: { id: validId }, body: { title: 'Quarterly Review' } }, okRename);
  assert.equal(okRename.out.statusCode, 200);
  assert.equal(okRename.out.body.chat.title, 'Quarterly Review');

  const okDelete = makeRes();
  await controller.remove({ auth: { workspaceId: 'ws-1' }, params: { id: validId } }, okDelete);
  assert.equal(okDelete.out.statusCode, 204);
  assert.equal(okDelete.out.ended, true);
});

test('sessionController and auth/chats slices keep user identity and chat rename/delete in sync', async () => {
  const controller = sessionController(() => null);
  let sessionBody;
  controller.current(
    { auth: { userId: 'u-1', userName: 'Prince Kumar', userEmail: 'prince@example.com', mode: 'live', csrfToken: 'csrf-1' } },
    { json(data) { sessionBody = data; } },
  );
  assert.equal(sessionBody.userName, 'Prince Kumar');
  assert.equal(sessionBody.userEmail, 'prince@example.com');

  const authState = authReducer(undefined, loadSession.fulfilled(sessionBody, 'req-auth'));
  assert.equal(authState.userName, 'Prince Kumar');
  assert.equal(authState.userEmail, 'prince@example.com');

  let chatState = chatsReducer(undefined, { type: '@@init' });
  chatState = chatsReducer(chatState, startChat.pending('req-s', 'a-1'));
  chatState = chatsReducer(
    chatState,
    startChat.fulfilled({ id: 'c-1', agentId: 'a-1', title: 'Old Name' }, 'req-s', 'a-1'),
  );
  chatState = chatsReducer(
    chatState,
    renameChat.fulfilled({ id: 'c-1', title: 'Renamed Chat' }, 'req-r', { id: 'c-1', title: 'Renamed Chat' }),
  );
  assert.equal(chatState.items[0].title, 'Renamed Chat');
  assert.equal(chatState.active.title, 'Renamed Chat');

  chatState = chatsReducer(chatState, removeChat.fulfilled('c-1', 'req-d', 'c-1'));
  assert.equal(chatState.items.length, 0);
  assert.equal(chatState.active, null);
});

test('sendChatMessage normalizes dropped stream network errors clearly', async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  const encoder = new TextEncoder();
  globalThis.fetch = async () => ({
    ok: true,
    body: new ReadableStream({
      start(controller) {
        controller.enqueue(encoder.encode('data: {"type":"started"}\n\n'));
        controller.error(new TypeError('network error'));
      },
    }),
  });

  await assert.rejects(
    async () => {
      for await (const _event of sendChatMessage('c1', 'hi', 'csrf')) {
        // stream fails mid-response
      }
    },
    /Connection to the server was interrupted/i,
  );
});

test('createAgentGraph stops cleanly at iteration limit instead of throwing', async (t) => {
  resetProviderCooldowns();
  const originalFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = originalFetch;
    resetProviderCooldowns();
  });

  let modelCalls = 0;
  globalThis.fetch = async () => {
    modelCalls += 1;
    return new Response(
      JSON.stringify({
        candidates: [{
          finishReason: 'STOP',
          content: { parts: [{ functionCall: { name: 'diagnostic_utc_time', args: {} } }] },
        }],
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
  };

  let invocationSeq = 0;
  const db = {
    async query(sql) {
      if (sql.includes('INSERT INTO agentdo.tool_invocations')) {
        invocationSeq += 1;
        return { rows: [{ id: `inv-${invocationSeq}` }] };
      }
      return { rows: [], rowCount: 1 };
    },
  };
  const client = {
    async callTool() {
      return { isError: false, content: [{ type: 'text', text: '2026-12-10T12:00:00Z' }] };
    },
  };
  const graph = createAgentGraph({
    db,
    workspaceId: 'ws-1',
    agentId: 'agent-1',
    runId: 'run-1',
    client,
    tools: [{ name: 'diagnostic_utc_time', description: 'UTC time', parameters: (await import('zod')).z.object({}) }],
    signal: new AbortController().signal,
  });

  const prevEnv = {
    AI_PRIMARY_PROVIDER: process.env.AI_PRIMARY_PROVIDER,
    AI_FALLBACK_PROVIDERS: process.env.AI_FALLBACK_PROVIDERS,
    GEMINI_API_KEY: process.env.GEMINI_API_KEY,
    GEMINI_CHAT_MODEL: process.env.GEMINI_CHAT_MODEL,
    AI_PROVIDER_DATA_POLICIES_JSON: process.env.AI_PROVIDER_DATA_POLICIES_JSON,
  };
  process.env.AI_PRIMARY_PROVIDER = 'gemini';
  process.env.AI_FALLBACK_PROVIDERS = 'groq,openrouter';
  process.env.GEMINI_API_KEY = 'gem-test';
  process.env.GEMINI_CHAT_MODEL = 'gemini-3.5-flash-lite';
  process.env.AI_PROVIDER_DATA_POLICIES_JSON = JSON.stringify({
    gemini: { model: 'gemini-3.5-flash-lite', verified: true, allowPrivate: true },
  });
  t.after(() => {
    for (const [key, value] of Object.entries(prevEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  const result = await graph.invoke(
    { messages: [{ role: 'user', content: 'loop' }], iteration: 0, toolCount: 0,
      answer: '', dataClass: 'fictional', sources: [], mode: 'demo', actionProposed: false },
    { recursionLimit: 14 },
  );
  assert.equal(modelCalls, 5);
  assert.equal(result.iteration, 5);
  assert.equal(result.toolCount, 5);
});

test('callInternalTool and failChatRun preserve specific tool failure reasons', async () => {
  const mcpClient = {
    async callTool() {
      return {
        isError: true,
        content: [{ type: 'text', text: 'Google Calendar: Google access could not be refreshed. Open Account & Usage to reconnect.' }],
      };
    },
  };
  await assert.rejects(
    () => callInternalTool(
      mcpClient,
      { name: 'calendar_free_busy', arguments: { from: '2026-12-18T10:00:00Z', to: '2026-12-18T11:00:00Z' } },
      new AbortController().signal,
    ),
    (err) => err instanceof ToolExecutionError && /Reconnect/i.test(err.message),
  );

  let recordedReason;
  const db = {
    async query(_sql, values) {
      recordedReason = values[2];
      return { rowCount: 1 };
    },
  };
  await failChatRun(db, 'ws-1', 'run-1', 'Request timed out waiting for AI providers.');
  assert.equal(recordedReason, 'Request timed out waiting for AI providers.');
});
