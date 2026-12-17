import test from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { configuredAiProviders } from '../backend/src/config/aiProviders.js';
import {
  generateAi,
  resetProviderCooldowns,
  streamAi,
} from '../backend/src/services/aiProviderService.js';

const privatePolicyEnv = {
  AI_PRIMARY_PROVIDER: 'gemini',
  AI_FALLBACK_PROVIDERS: 'groq,openrouter',
  GROQ_CHAT_MODEL: 'openai/gpt-oss-20b',
  AI_MAX_RETRIES: '2',
  AI_PROVIDER_COOLDOWN_SECONDS: '60',
  AI_PROVIDER_DATA_POLICIES_JSON: JSON.stringify({
    groq: {
      model: 'openai/gpt-oss-20b',
      tier: 'free',
      verified: true,
      allowPrivate: true,
      data: ['fictional', 'private'],
    },
  }),
};

test('configuredAiProviders loads numbered and list backup keys with unique slots', () => {
  const list = configuredAiProviders({
    GEMINI_API_KEY: 'gem-1',
    GEMINI_API_KEY_2: 'gem-2',
    GEMINI_API_KEY_3: 'gem-1',
    GROQ_API_KEY: 'groq-1',
    GROQ_API_KEY_2: ' groq-2 ',
    GROQ_API_KEY_3: '',
    GROQ_API_KEYS: 'groq-3,groq-2',
  });

  assert.deepEqual(
    list.map((p) => ({ slotId: p.slotId, key: p.key })),
    [
      { slotId: 'gemini#1', key: 'gem-1' },
      { slotId: 'gemini#2', key: 'gem-2' },
      { slotId: 'groq#1', key: 'groq-1' },
      { slotId: 'groq#2', key: 'groq-2' },
      { slotId: 'groq#3', key: 'groq-3' },
    ],
  );
});

test('generateAi fails over immediately across backup keys on 429 and remembers cooled key', async (t) => {
  resetProviderCooldowns();
  const originalFetch = globalThis.fetch;
  const originalWarn = console.warn;
  console.warn = () => {};
  t.after(() => {
    globalThis.fetch = originalFetch;
    console.warn = originalWarn;
    resetProviderCooldowns();
  });

  const usedKeys = [];
  globalThis.fetch = async (_url, init) => {
    const auth = init.headers.authorization;
    usedKeys.push(auth);
    if (auth === 'Bearer gsk-key-1') {
      return new Response(JSON.stringify({ error: { message: 'rate limit' } }), { status: 429 });
    }
    if (auth === 'Bearer gsk-key-2') {
      return new Response(JSON.stringify({ error: { message: 'bad key' } }), { status: 401 });
    }
    return new Response(
      JSON.stringify({
        model: 'openai/gpt-oss-20b',
        choices: [{ finish_reason: 'stop', message: { content: 'Recovered with key 3' } }],
        usage: { prompt_tokens: 10, completion_tokens: 5 },
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
  };

  const env = {
    ...privatePolicyEnv,
    GROQ_API_KEY: 'gsk-key-1',
    GROQ_API_KEY_2: 'gsk-key-2',
    GROQ_API_KEY_3: 'gsk-key-3',
  };

  const first = await generateAi(
    { dataClass: 'private', messages: [{ role: 'user', content: 'hi' }] },
    env,
  );
  assert.equal(first.text, 'Recovered with key 3');
  assert.deepEqual(usedKeys, ['Bearer gsk-key-1', 'Bearer gsk-key-2', 'Bearer gsk-key-3']);

  const second = await generateAi(
    { dataClass: 'private', messages: [{ role: 'user', content: 'hi again' }] },
    env,
  );
  assert.equal(second.text, 'Recovered with key 3');
  assert.deepEqual(usedKeys, [
    'Bearer gsk-key-1',
    'Bearer gsk-key-2',
    'Bearer gsk-key-3',
    'Bearer gsk-key-3',
  ]);
});

test('streamAi fails over from 429 key #1 to backup key #2 before visible output', async (t) => {
  resetProviderCooldowns();
  const originalFetch = globalThis.fetch;
  const originalWarn = console.warn;
  console.warn = () => {};
  t.after(() => {
    globalThis.fetch = originalFetch;
    console.warn = originalWarn;
    resetProviderCooldowns();
  });

  const usedKeys = [];
  const encoder = new TextEncoder();
  globalThis.fetch = async (_url, init) => {
    const auth = init.headers.authorization;
    usedKeys.push(auth);
    if (auth === 'Bearer gsk-stream-1') {
      return new Response('{}', { status: 429 });
    }
    return {
      ok: true,
      status: 200,
      body: new ReadableStream({
        start(controller) {
          controller.enqueue(
            encoder.encode(
              'data: {"choices":[{"delta":{"content":"Hello from key 2"},"finish_reason":null}]}\n\n',
            ),
          );
          controller.enqueue(encoder.encode('data: [DONE]\n\n'));
          controller.close();
        },
      }),
    };
  };

  const env = {
    ...privatePolicyEnv,
    GROQ_API_KEY: 'gsk-stream-1',
    GROQ_API_KEY_2: 'gsk-stream-2',
  };

  const chunks = [];
  for await (const event of streamAi(
    { dataClass: 'private', messages: [{ role: 'user', content: 'hello' }] },
    env,
  )) {
    if (event.type === 'text') chunks.push(event.text);
  }
  assert.equal(chunks.join(''), 'Hello from key 2');
  assert.deepEqual(usedKeys, ['Bearer gsk-stream-1', 'Bearer gsk-stream-2']);
});

test('generateAi falls back across policy-approved Gemini -> Groq -> OpenRouter in private mode', async (t) => {
  resetProviderCooldowns();
  const originalFetch = globalThis.fetch;
  const originalWarn = console.warn;
  console.warn = () => {};
  t.after(() => {
    globalThis.fetch = originalFetch;
    console.warn = originalWarn;
    resetProviderCooldowns();
  });

  const hosts = [];
  globalThis.fetch = async (url) => {
    const parsed = new URL(url);
    hosts.push(parsed.hostname);
    if (parsed.hostname.includes('googleapis.com')) {
      return new Response('{}', { status: 429 });
    }
    if (parsed.hostname.includes('groq.com')) {
      return new Response('{}', { status: 503 });
    }
    return new Response(
      JSON.stringify({
        model: 'openrouter/free',
        choices: [{ finish_reason: 'stop', message: { content: 'From OpenRouter fallback' } }],
        usage: { prompt_tokens: 5, completion_tokens: 4 },
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
  };

  const env = {
    AI_PRIMARY_PROVIDER: 'gemini',
    AI_FALLBACK_PROVIDERS: 'groq,openrouter',
    GEMINI_API_KEY: 'gem-key',
    GEMINI_CHAT_MODEL: 'gemini-3.5-flash-lite',
    GROQ_API_KEY: 'groq-key',
    GROQ_CHAT_MODEL: 'openai/gpt-oss-20b',
    OPENROUTER_API_KEY: 'or-key',
    OPENROUTER_CHAT_MODEL: 'openrouter/free',
    AI_MAX_RETRIES: '0',
    AI_PROVIDER_COOLDOWN_SECONDS: '60',
    AI_PROVIDER_DATA_POLICIES_JSON: JSON.stringify({
      gemini: { model: 'gemini-3.5-flash-lite', verified: true, allowPrivate: true },
      groq: { model: 'openai/gpt-oss-20b', verified: true, allowPrivate: true },
      openrouter: { model: 'openrouter/free', verified: true, allowPrivate: true },
    }),
  };

  const res = await generateAi(
    { dataClass: 'private', messages: [{ role: 'user', content: 'test fallback' }] },
    env,
  );
  assert.equal(res.provider, 'openrouter');
  assert.equal(res.text, 'From OpenRouter fallback');
  assert.deepEqual(hosts, [
    'generativelanguage.googleapis.com',
    'api.groq.com',
    'openrouter.ai',
  ]);

  const unverifiedEnv = {
    ...env,
    AI_PROVIDER_DATA_POLICIES_JSON: JSON.stringify({
      gemini: { model: 'gemini-3.5-flash-lite', verified: true, allowPrivate: false },
    }),
  };
  await assert.rejects(
    () => generateAi({ dataClass: 'private', messages: [{ role: 'user', content: 'hi' }] }, unverifiedEnv),
    /eligible/i,
  );
});

test('generateAi fails over to backup provider when primary returns invalid tool arguments', async (t) => {
  resetProviderCooldowns();
  const originalFetch = globalThis.fetch;
  const originalWarn = console.warn;
  console.warn = () => {};
  t.after(() => {
    globalThis.fetch = originalFetch;
    console.warn = originalWarn;
    resetProviderCooldowns();
  });

  const hosts = [];
  globalThis.fetch = async (url) => {
    const parsed = new URL(url);
    hosts.push(parsed.hostname);
    if (parsed.hostname.includes('googleapis.com')) {
      return new Response(
        JSON.stringify({
          candidates: [{
            finishReason: 'STOP',
            content: { parts: [{ functionCall: { name: 'gmail_search', args: { query: '' } } }] },
          }],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }
    return new Response(
      JSON.stringify({
        model: 'openai/gpt-oss-20b',
        choices: [{
          finish_reason: 'tool_calls',
          message: {
            content: '',
            tool_calls: [{ id: 'tc-1', type: 'function', function: { name: 'gmail_search', arguments: '{"query":"project"}' } }],
          },
        }],
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
  };

  const tools = [{
    name: 'gmail_search',
    description: 'Search email',
    parameters: z.object({ query: z.string().trim().min(1) }),
  }];
  const env = {
    AI_PRIMARY_PROVIDER: 'gemini',
    AI_FALLBACK_PROVIDERS: 'groq,openrouter',
    GEMINI_API_KEY: 'gem-1',
    GEMINI_API_KEY_2: 'gem-2',
    GEMINI_CHAT_MODEL: 'gemini-3.5-flash-lite',
    GROQ_API_KEY: 'groq-1',
    GROQ_CHAT_MODEL: 'openai/gpt-oss-20b',
    AI_PROVIDER_DATA_POLICIES_JSON: JSON.stringify({
      gemini: { model: 'gemini-3.5-flash-lite', verified: true, allowPrivate: true },
      groq: { model: 'openai/gpt-oss-20b', verified: true, allowPrivate: true },
    }),
  };

  const res = await generateAi(
    { dataClass: 'private', tools, messages: [{ role: 'user', content: 'find email' }] },
    env,
  );
  assert.equal(res.provider, 'groq');
  assert.equal(res.toolCalls[0].arguments.query, 'project');
  assert.deepEqual(hosts, ['generativelanguage.googleapis.com', 'api.groq.com']);

  await assert.rejects(
    () => generateAi(
      { dataClass: 'private', providerLock: 'gemini', tools, messages: [{ role: 'user', content: 'find email' }] },
      env,
    ),
    /validation/i,
  );
});

test('generateAi distinguishes TimeoutError deadline from explicit user cancellation', async () => {
  const timeoutSignal = AbortSignal.timeout(1);
  await new Promise((resolve) => setTimeout(resolve, 15));
  await assert.rejects(
    () => generateAi(
      { dataClass: 'fictional', signal: timeoutSignal, messages: [{ role: 'user', content: 'hi' }] },
      privatePolicyEnv,
    ),
    (err) => err.kind === 'timeout' && /timed out/i.test(err.message),
  );

  const cancelController = new AbortController();
  cancelController.abort();
  await assert.rejects(
    () => generateAi(
      { dataClass: 'fictional', signal: cancelController.signal, messages: [{ role: 'user', content: 'hi' }] },
      privatePolicyEnv,
    ),
    (err) => err.kind === 'cancelled' && /cancelled/i.test(err.message),
  );
});

test('generateAi and streamAi fail over on empty responses and convert post-tool turns cleanly', async (t) => {
  resetProviderCooldowns();
  const originalFetch = globalThis.fetch;
  const originalWarn = console.warn;
  console.warn = () => {};
  t.after(() => {
    globalThis.fetch = originalFetch;
    console.warn = originalWarn;
    resetProviderCooldowns();
  });

  let geminiBodySeen;
  globalThis.fetch = async (url, init) => {
    const parsed = new URL(url);
    if (parsed.hostname.includes('googleapis.com')) {
      geminiBodySeen = JSON.parse(init.body);
      return new Response(
        JSON.stringify({
          candidates: [{ finishReason: 'STOP', content: { parts: [{ text: '   ' }] } }],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }
    return new Response(
      JSON.stringify({
        model: 'openai/gpt-oss-20b',
        choices: [{ finish_reason: 'stop', message: { content: 'Recovered non-empty reply' } }],
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
  };

  const env = {
    AI_PRIMARY_PROVIDER: 'gemini',
    AI_FALLBACK_PROVIDERS: 'groq,openrouter',
    GEMINI_API_KEY: 'gem-1',
    GEMINI_CHAT_MODEL: 'gemini-3.5-flash-lite',
    GROQ_API_KEY: 'groq-1',
    GROQ_CHAT_MODEL: 'openai/gpt-oss-20b',
    AI_PROVIDER_DATA_POLICIES_JSON: JSON.stringify({
      gemini: { model: 'gemini-3.5-flash-lite', verified: true, allowPrivate: true },
      groq: { model: 'openai/gpt-oss-20b', verified: true, allowPrivate: true },
    }),
  };

  const postToolMessages = [
    { role: 'user', content: 'yes' },
    { role: 'assistant', content: '', toolCalls: [{ id: 't1', name: 'calendar_propose_create', arguments: { title: 'Sync' } }] },
    { role: 'tool', toolCallId: 't1', name: 'calendar_propose_create', content: '{"status":"pending_approval"}' },
  ];

  const generated = await generateAi({ dataClass: 'private', messages: postToolMessages }, env);
  assert.equal(generated.provider, 'groq');
  assert.equal(generated.text, 'Recovered non-empty reply');
  assert.equal(geminiBodySeen.contents.some((c) => c.parts.some((p) => p.functionCall || p.functionResponse)), false);

  const encoder = new TextEncoder();
  globalThis.fetch = async (url) => {
    const parsed = new URL(url);
    if (parsed.hostname.includes('googleapis.com')) {
      return {
        ok: true,
        status: 200,
        body: new ReadableStream({
          start(controller) {
            controller.enqueue(encoder.encode('data: {"usageMetadata":{"promptTokenCount":5}}\n\n'));
            controller.enqueue(encoder.encode('data: [DONE]\n\n'));
            controller.close();
          },
        }),
      };
    }
    return {
      ok: true,
      status: 200,
      body: new ReadableStream({
        start(controller) {
          controller.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"Streamed after empty"},"finish_reason":"stop"}]}\n\n'));
          controller.enqueue(encoder.encode('data: [DONE]\n\n'));
          controller.close();
        },
      }),
    };
  };

  const streamed = [];
  for await (const ev of streamAi({ dataClass: 'private', messages: postToolMessages }, env)) {
    if (ev.type === 'text') streamed.push(ev.text);
  }
  assert.equal(streamed.join(''), 'Streamed after empty');
});
