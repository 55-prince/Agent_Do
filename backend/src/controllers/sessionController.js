import { revokeVerifiedSession } from '../services/sessionService.js';
import { expiredSessionCookie } from '../utils/sessionCookie.js';
import { getDailyUsage } from '../repositories/usageRepository.js';

// Turn a verified database session into safe HTTP responses.
export function sessionController(getDatabase) {
  return {
    // Return the small amount of session state the browser needs.
    current(request, response) {
      response.json({
        authenticated: true,
        userId: request.auth.userId,
        userName: request.auth.userName ?? null,
        userEmail: request.auth.userEmail ?? null,
        mode: request.auth.mode,
        csrfToken: request.auth.csrfToken,
      });
    },

    // Report daily chat and PDF allowances from the current server-side session.
    async usage(request, response) {
      const consumed = await getDailyUsage(getDatabase(), request.auth);
      const demo = request.auth.mode === 'demo';
      const chatLimit = Number(process.env[demo ? 'DEMO_CHAT_DAILY_LIMIT' :
        'LIVE_CHAT_DAILY_LIMIT'] ?? (demo ? 25 : 50));
      const pageLimit = Number(process.env[demo ? 'DEMO_PDF_DAILY_PAGE_LIMIT' :
        'LIVE_PDF_DAILY_PAGE_LIMIT'] ?? (demo ? 50 : 100));
      if (![chatLimit, pageLimit].every((limit) =>
        Number.isSafeInteger(limit) && limit > 0)) {
        throw new Error('Usage limit configuration is invalid.');
      }
      const resetAt = new Date();
      resetAt.setUTCHours(24, 0, 0, 0);
      response.json({
        chat: { used: consumed.chat_daily ?? 0, limit: chatLimit,
          remaining: Math.max(0, chatLimit - (consumed.chat_daily ?? 0)) },
        pdfPages: { used: consumed.pdf_pages ?? 0, limit: pageLimit,
          remaining: Math.max(0, pageLimit - (consumed.pdf_pages ?? 0)) },
        resetAt: resetAt.toISOString(),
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
