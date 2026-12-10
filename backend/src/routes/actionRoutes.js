import { Router } from 'express';
import { actionsController } from '../controllers/actionsController.js';
import { requireCsrf, requireSession, requireTrustedOrigin } from '../middleware/authentication.js';

// Protect action history and decisions with session, Origin and CSRF checks.
export function createActionRoutes(getDatabase) {
  const router = Router();
  const controller = actionsController(getDatabase);
  router.use((_request, response, next) => {
    response.set('Cache-Control', 'no-store');
    next();
  });
  router.use((request, response, next) =>
    requireSession(getDatabase())(request, response, next));
  router.get('/chats/:chatId', controller.list);
  router.post('/:id/approve', requireTrustedOrigin, requireCsrf, controller.approve);
  router.post('/:id/recover', requireTrustedOrigin, requireCsrf, controller.recover);
  router.post('/:id/reject', requireTrustedOrigin, requireCsrf, controller.reject);
  return router;
}
