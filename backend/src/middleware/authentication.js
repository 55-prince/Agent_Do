import { timingSafeEqual } from 'node:crypto';
import { resolveSession } from '../services/sessionService.js';

function sessionTokenFromCookie(header) {
  const matches = (header ?? '')
    .split(';')
    .map((part) => part.trim())
    .filter((part) => part.startsWith('agentdo_session='));

  if (matches.length !== 1) {
    return null;
  }

  try {
    return decodeURIComponent(matches[0].slice('agentdo_session='.length));
  } catch {
    return null;
  }
}

export function requireSession(db) {
  return async (request, response, next) => {
    const token = sessionTokenFromCookie(request.headers.cookie);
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

export function requireTrustedOrigin(request, response, next) {
  const expectedOrigin = process.env.APP_BASE_URL
    ? new URL(process.env.APP_BASE_URL).origin
    : null;

  if (!expectedOrigin || request.get('origin') !== expectedOrigin) {
    response.status(403).json({ message: 'Invalid request origin.' });
    return;
  }

  next();
}
