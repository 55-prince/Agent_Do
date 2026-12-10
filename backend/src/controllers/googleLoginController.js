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

const allowedFailureReasons = new Set([
  'oauth_denied',
  'attempt_invalid',
  'token_exchange',
  'identity_check',
  'not_allowlisted',
  'login_failed',
]);

// Build a safe failure redirect URL from an allowlisted reason code.
function loginFailedRedirect(reason) {
  const safeReason = allowedFailureReasons.has(reason) ? reason : 'login_failed';
  return `/?login=failed&reason=${safeReason}`;
}

export function googleLoginController(getDatabase) {
  return {
    async start(request, response, next) {
      try {
        const selectAccount = request.query?.select_account === '1';
        const { url, browserSecret } = await beginGoogleLogin(
          getDatabase(),
          undefined,
          { selectAccount },
        );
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
        const oauthError =
          typeof request.query.error === 'string' &&
          /^[a-z0-9_]{1,64}$/i.test(request.query.error)
            ? request.query.error
            : null;
        console.warn('[auth] Google login rejected.', {
          reason: 'oauth_denied',
          oauthError,
        });
        response.redirect(loginFailedRedirect('oauth_denied'));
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
          response.redirect(loginFailedRedirect(error.reason));
          return;
        }

        next(error);
      }
    },
  };
}
