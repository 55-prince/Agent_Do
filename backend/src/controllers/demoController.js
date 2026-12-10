import { randomBytes } from 'node:crypto';
import { demoPrompts } from '../../../fixtures/demo/demoData.js';
import { resolveSession } from '../services/sessionService.js';
import { startDemoSession, resetDemoSession } from '../services/demoSessionService.js';
import { cookieValue, sessionCookie } from '../utils/sessionCookie.js';

// Keep the anonymous browser identifier private and persistent across resets.
function visitorCookie(visitorId) {
  const secure = process.env.NODE_ENV === 'production' ||
    process.env.APP_BASE_URL?.startsWith('https://');
  return [`agentdo_demo_visitor=${visitorId}`, 'Path=/', 'HttpOnly',
    'SameSite=Lax', 'Max-Age=2592000', ...(secure ? ['Secure'] : [])].join('; ');
}

// Create a private Demo workspace only when there is no active account session.
export async function startDemo(db, request, response) {
  const token = cookieValue(request.headers.cookie, 'agentdo_session');
  if (await resolveSession(db, token)) {
    response.status(409).json({ message: 'Sign out before starting a new Demo session.' });
    return;
  }
  const storedVisitor = cookieValue(request.headers.cookie, 'agentdo_demo_visitor');
  const visitorId = /^[A-Za-z0-9_-]{32,64}$/.test(storedVisitor ?? '')
    ? storedVisitor : randomBytes(24).toString('base64url');
  const session = await startDemoSession(db, visitorId);
  response.set('Set-Cookie', [
    sessionCookie(session.token, session.expiresAt), visitorCookie(visitorId),
  ]);
  response.status(201).json({ mode: 'demo', prompts: demoPrompts,
    sampleDocumentsReady: session.sampleDocumentsReady });
}

// Reset only the workspace proved by the current Demo session.
export async function resetDemo(db, request, response) {
  const visitorId = cookieValue(request.headers.cookie, 'agentdo_demo_visitor');
  if (!/^[A-Za-z0-9_-]{32,64}$/.test(visitorId ?? '')) {
    response.status(403).json({ message: 'Demo browser identifier is missing.' });
    return;
  }
  const session = await resetDemoSession(db, request.auth, visitorId);
  response.set('Set-Cookie', sessionCookie(session.token, session.expiresAt));
  response.json({ mode: 'demo', prompts: demoPrompts,
    sampleDocumentsReady: session.sampleDocumentsReady });
}

// Return server-authored prompts without exposing another workspace's data.
export function getDemoPrompts(_request, response) {
  response.json({ prompts: demoPrompts });
}

