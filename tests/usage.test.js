import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sessionController } from '../backend/src/controllers/sessionController.js';
import {
  getDailyUsage, reserveOAuthStart,
} from '../backend/src/repositories/usageRepository.js';

test('usage reads only the verified Live or Demo subject', async () => {
  const subjects = [];
  const db = { query: async (_sql, values) => {
    subjects.push(values[0]);
    return { rows: [{ metric: 'chat_daily', consumed: '3' }] };
  } };
  assert.deepEqual(await getDailyUsage(db, {
    mode: 'live', workspaceId: 'workspace-1', sessionId: 'session-1',
  }), { chat_daily: 3 });
  await getDailyUsage(db, {
    mode: 'demo', workspaceId: 'workspace-2', sessionId: 'session-2',
  });
  assert.deepEqual(subjects, ['live:workspace-1', 'demo:session-2']);
});

test('OAuth start reservation uses one atomic conflict update', async () => {
  const db = { query: async (sql, values) => {
    assert.match(sql, /ON CONFLICT \(subject, metric, window_start\)/);
    assert.match(sql, /consumed < \$3 RETURNING consumed/);
    assert.equal(values[0], 'oauth:visitor');
    assert.equal(values[2], 25);
    return { rowCount: 1 };
  } };
  assert.equal(await reserveOAuthStart(db, 'oauth:visitor', 25), true);
});

test('usage response calculates remaining daily allowance and UTC reset', async () => {
  const db = { query: async () => ({ rows: [
    { metric: 'chat_daily', consumed: '4' },
    { metric: 'pdf_pages', consumed: '7' },
  ] }) };
  const controller = sessionController(() => db);
  let body;
  await controller.usage({ auth: { mode: 'demo', sessionId: 's' } }, {
    json(value) { body = value; },
  });
  assert.deepEqual(body.chat, { used: 4, limit: 25, remaining: 21 });
  assert.deepEqual(body.pdfPages, { used: 7, limit: 50, remaining: 43 });
  assert.match(body.resetAt, /T00:00:00\.000Z$/);
});
