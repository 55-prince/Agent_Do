import { Router, json } from 'express';
import { agentsController } from '../controllers/agentsController.js';
import {
  requireCsrf,
  requireSession,
  requireTrustedOrigin,
} from '../middleware/authentication.js';

// Apply session and write protections to the agent API.
export function createAgentRoutes(getDatabase) {
  const router = Router();
  const controller = agentsController(getDatabase);

  // Resolve workspace ownership from a verified database session.
  const authenticate = (request, response, next) =>
    requireSession(getDatabase())(request, response, next);

  // Prevent caching private agent responses, including denied requests.
  router.use((_request, response, next) => {
    response.set('Cache-Control', 'no-store');
    next();
  });

  router.use(authenticate);

  router.get('/', controller.list);
  router.get('/:id', controller.get);
  router.post(
    '/',
    requireTrustedOrigin,
    requireCsrf,
    json({ limit: '32kb' }),
    controller.create,
  );
  router.put(
    '/:id',
    requireTrustedOrigin,
    requireCsrf,
    json({ limit: '32kb' }),
    controller.update,
  );

  return router;
}
