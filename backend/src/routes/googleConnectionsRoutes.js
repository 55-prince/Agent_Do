import { Router, json } from 'express';
import { googleConnectionsController } from '../controllers/googleConnectionsController.js';
import {
  requireCsrf,
  requireSession,
  requireTrustedOrigin,
} from '../middleware/authentication.js';

// Protect the private connection status endpoint with a database session.
export function createGoogleConnectionsRoutes(getDatabase) {
  const router = Router();
  const controller = googleConnectionsController(getDatabase);

  router.use((_request, response, next) => {
    response.set('Cache-Control', 'no-store');
    next();
  });

  router.param('service', (_request, response, next, service) => {
    if (service !== 'gmail' && service !== 'calendar') {
      response.status(404).json({ message: 'Unknown Google service.' });
      return;
    }

    next();
  });

  // Resolve workspace ownership from the active server-side session.
  const authenticate = (request, response, next) =>
    requireSession(getDatabase())(request, response, next);

  router.get('/', authenticate, controller.status);
  router.delete(
    '/:service',
    requireTrustedOrigin,
    authenticate,
    requireCsrf,
    controller.disconnect,
  );
  router.put(
    '/:service/consent',
    requireTrustedOrigin,
    authenticate,
    requireCsrf,
    json({ limit: '1kb' }),
    controller.consent,
  );

  return router;
}
