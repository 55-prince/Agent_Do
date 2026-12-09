import { revokeVerifiedSession } from '../services/sessionService.js';
import { expiredSessionCookie } from '../utils/sessionCookie.js';

// Turn a verified database session into safe HTTP responses.
export function sessionController(getDatabase) {
  return {
    // Return the small amount of session state the browser needs.
    current(request, response) {
      response.json({
        authenticated: true,
        userId: request.auth.userId,
        mode: request.auth.mode,
        csrfToken: request.auth.csrfToken,
      });
    },

    // Revoke the current session and remove its browser cookie.
    async logout(request, response, next) {
      try {
        await revokeVerifiedSession(getDatabase(), {
          id: request.auth.sessionId,
          workspace_id: request.auth.workspaceId,
        });

        response.setHeader('Set-Cookie', expiredSessionCookie());
        response.status(204).end();
      } catch (error) {
        next(error);
      }
    },
  };
}
