import { timingSafeEqual } from 'node:crypto';
import { resolveSession } from '../services/sessionService.js';
import { cookieValue } from '../utils/sessionCookie.js';

export function requireSession(db) {
  return async (request, response, next) => {
    const token = cookieValue(request.headers.cookie, 'agentdo_session');
    const session = await resolveSession(db, token);

    if (!session) {
      response.status(401).json({ message: 'Sign in required.' });
      return;
    }

    // Workspace ownership comes from the database session, never the request body.
    request.auth = {
      sessionId: session.id,
      workspaceId: session.workspace_id,
      mode: session.mode,
      userId: session.user_id,
      userName: session.user_name ?? null,
      userEmail: session.user_email ?? null,
      csrfToken: session.csrf_token,
    };

    next();
  };
}

export function requireCsrf(request, response, next) {
  const supplied = request.get('x-csrf-token');
  const expected = request.auth?.csrfToken;

  if (typeof supplied !== 'string' || typeof expected !== 'string') {
    response.status(403).json({ message: 'Invalid request token.' });
    return;
  }

  const suppliedBytes = Buffer.from(supplied);
  const expectedBytes = Buffer.from(expected);

  if (
    suppliedBytes.length !== expectedBytes.length ||
    !timingSafeEqual(suppliedBytes, expectedBytes)
  ) {
    response.status(403).json({ message: 'Invalid request token.' });
    return;
  }

  next();
}

// Accept state-changing requests only from the app or the fixed local Vite origin.
export function requireTrustedOrigin(request, response, next) {
  const baseUrl = process.env.APP_BASE_URL
    ? new URL(process.env.APP_BASE_URL)
    : null;
  const allowedOrigins = new Set(baseUrl ? [baseUrl.origin] : []);

  if (
    process.env.NODE_ENV !== 'production' &&
    ['localhost', '127.0.0.1'].includes(baseUrl?.hostname)
  ) {
    allowedOrigins.add('http://localhost:5173');
  }

  if (!allowedOrigins.has(request.get('origin'))) {
    response.status(403).json({ message: 'Invalid request origin.' });
    return;
  }

  next();
}
