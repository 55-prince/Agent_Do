import { Router } from 'express';
import { toolOAuthController } from '../controllers/toolOAuthController.js';
import {
  requireCsrf,
  requireSession,
  requireTrustedOrigin,
} from '../middleware/authentication.js';
import { limitOAuthStarts } from '../middleware/oauthRateLimit.js';

// Mount guarded authorization routes for the two supported Google tools.
export function createToolOAuthRoutes(getDatabase) {
  const router = Router();
  const controller = toolOAuthController(getDatabase);

  router.use((_request, response, next) => {
    response.set('Cache-Control', 'no-store');
    response.set('Referrer-Policy', 'no-referrer');
    next();
  });

  router.param('service', (_request, response, next, service) => {
    if (service !== 'gmail' && service !== 'calendar') {
      response.status(404).json({ message: 'Unknown Google service.' });
      return;
    }

    next();
  });

  // Resolve workspace and session identity from the database, not the URL.
  const authenticate = (request, response, next) =>
    requireSession(getDatabase())(request, response, next);

  router.post(
    '/:service/start',
    requireTrustedOrigin,
    authenticate,
    requireCsrf,
    limitOAuthStarts(getDatabase),
    controller.start,
  );

  router.get(
    '/:service/callback',
    authenticate,
    controller.callback,
  );

  return router;
}
