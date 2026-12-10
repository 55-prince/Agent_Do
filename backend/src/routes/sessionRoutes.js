import { Router } from 'express';
import {
  requireCsrf,
  requireSession,
  requireTrustedOrigin,
} from '../middleware/authentication.js';
import { sessionController } from '../controllers/sessionController.js';

// Mount session lookup and guarded logout on one API router.
export function createSessionRoutes(getDatabase) {
  const router = Router();
  const controller = sessionController(getDatabase);

  // Resolve the session only when a request reaches this router.
  const authenticate = (request, response, next) =>
    requireSession(getDatabase())(request, response, next);

  router.use((_request, response, next) => {
    response.set('Cache-Control', 'no-store');
    next();
  });

  router.get('/', authenticate, controller.current);
  router.get('/usage', authenticate, controller.usage);
  router.post(
    '/logout',
    requireTrustedOrigin,
    authenticate,
    requireCsrf,
    controller.logout,
  );

  return router;
}
