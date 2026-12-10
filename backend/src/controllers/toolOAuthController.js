import {
  beginGoogleConnection,
  ConnectionRejectedError,
  finishGoogleConnection,
} from '../services/googleConnectionService.js';
import {
  cookieValue,
  expiredToolOAuthBrowserCookie,
  toolOAuthBrowserCookie,
  toolOAuthCookieName,
} from '../utils/sessionCookie.js';

// Handle consent starts and callbacks for Gmail and Calendar.
export function toolOAuthController(getDatabase) {
  return {
    // Start consent only for an authenticated Live session.
    async start(request, response, next) {
      if (request.auth.mode !== 'live') {
        response.status(403).json({ message: 'Live account required.' });
        return;
      }

      try {
        const { url, browserSecret } = await beginGoogleConnection(
          getDatabase(),
          {
            service: request.params.service,
            sessionId: request.auth.sessionId,
            workspaceId: request.auth.workspaceId,
          },
        );

        response.setHeader(
          'Set-Cookie',
          toolOAuthBrowserCookie(request.params.service, browserSecret),
        );
        response.json({ url });
      } catch (error) {
        next(error);
      }
    },

    // Finish a one-time callback without exposing Google's code or tokens.
    async callback(request, response, next) {
      const service = request.params.service;
      const browserSecret = cookieValue(
        request.headers.cookie,
        toolOAuthCookieName(service),
      );

      response.setHeader('Set-Cookie', expiredToolOAuthBrowserCookie(service));

      if (request.auth.mode !== 'live' || request.query.error) {
        response.redirect('/account?connection=failed');
        return;
      }

      try {
        await finishGoogleConnection(getDatabase(), {
          service,
          sessionId: request.auth.sessionId,
          code: request.query.code,
          state: request.query.state,
          browserSecret,
        });
        response.redirect('/account?connection=connected');
      } catch (error) {
        if (error instanceof ConnectionRejectedError) {
          response.redirect('/account?connection=failed');
          return;
        }

        next(error);
      }
    },
  };
}
