import { createHmac, timingSafeEqual } from 'node:crypto';

// Sign a short-lived tool scope derived from a verified chat session.
export function issueMcpToken(auth, chat, runId, secret = process.env.OAUTH_STATE_SECRET) {
  if (!secret || secret.length < 32) throw new Error('Internal MCP secret is not configured.');
  const payload = Buffer.from(JSON.stringify({
    workspaceId: auth.workspaceId,
    sessionId: auth.sessionId,
    chatId: chat.id,
    agentId: chat.agentId,
    runId,
    dataClass: auth.dataClass === 'fictional' ? 'fictional' : 'private',
    expiresAt: Date.now() + 90000,
  })).toString('base64url');
  const signature = createHmac('sha256', `agentdo-mcp:${secret}`).update(payload).digest('base64url');
  return `${payload}.${signature}`;
}

// Verify the token signature and expiry before any database or tool access.
export function verifyMcpToken(token, secret = process.env.OAUTH_STATE_SECRET) {
  if (!secret || secret.length < 32 || typeof token !== 'string') return null;
  const [payload, signature, extra] = token.split('.');
  if (!payload || !signature || extra) return null;
  const expected = createHmac('sha256', `agentdo-mcp:${secret}`).update(payload).digest();
  let actual;
  try {
    actual = Buffer.from(signature, 'base64url');
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;
    const scope = JSON.parse(Buffer.from(payload, 'base64url').toString());
    if (!Number.isSafeInteger(scope.expiresAt) || scope.expiresAt <= Date.now() ||
        !['fictional', 'private'].includes(scope.dataClass)) return null;
    return scope;
  } catch {
    return null;
  }
}
