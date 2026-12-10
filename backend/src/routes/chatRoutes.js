import { Router, json } from 'express';
import { chatsController } from '../controllers/chatsController.js';
import { requireCsrf, requireSession, requireTrustedOrigin } from '../middleware/authentication.js';

// Apply session ownership and write guards to every chat endpoint.
export function createChatRoutes(getDatabase) {
  const router = Router();
  const controller = chatsController(getDatabase);
  router.use((_request, response, next) => {
    response.set('Cache-Control', 'no-store');
    next();
  });
  router.use((request, response, next) => requireSession(getDatabase())(request, response, next));
  router.get('/', controller.list);
  router.get('/:id', controller.get);
  router.post('/', requireTrustedOrigin, requireCsrf, json({ limit: '8kb' }), controller.create);
  router.patch('/:id', requireTrustedOrigin, requireCsrf, json({ limit: '4kb' }), controller.rename);
  router.delete('/:id', requireTrustedOrigin, requireCsrf, controller.remove);
  router.post('/:id/messages', requireTrustedOrigin, requireCsrf, json({ limit: '8kb' }), controller.send);
  return router;
}
