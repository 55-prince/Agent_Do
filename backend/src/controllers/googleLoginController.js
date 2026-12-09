import {
  beginGoogleLogin,
  finishGoogleLogin,
  LoginRejectedError,
} from '../services/googleLoginService.js';
import {
  cookieValue,
  expiredOAuthBrowserCookie,
  oauthBrowserCookie,
  sessionCookie,
} from '../utils/sessionCookie.js';

export function googleLoginController(getDatabase) {
  return {
    async start(_request, response, next) {
      try {
        const { url, browserSecret } = await beginGoogleLogin(getDatabase());
        response.setHeader('Set-Cookie', oauthBrowserCookie(browserSecret));
        response.redirect(url);
      } catch (error) {
        next(error);
      }
    },

    async callback(request, response, next) {
      const browserSecret = cookieValue(
        request.headers.cookie,
        'agentdo_oauth_browser',
      );
      response.setHeader('Set-Cookie', expiredOAuthBrowserCookie());

      if (request.query.error) {
        response.redirect('/?login=failed');
        return;
      }

      try {
        const result = await finishGoogleLogin(getDatabase(), {
          code: request.query.code,
          state: request.query.state,
          browserSecret,
        });

        response.setHeader('Set-Cookie', [
          expiredOAuthBrowserCookie(),
          sessionCookie(result.session.token, result.session.expiresAt),
        ]);
        response.redirect('/');
      } catch (error) {
        if (error instanceof LoginRejectedError) {
          response.redirect('/?login=failed');
          return;
        }

        next(error);
      }
    },
  };
}
