import { Router, raw } from 'express';
import { documentsController } from '../controllers/documentsController.js';
import { requireCsrf, requireSession, requireTrustedOrigin } from '../middleware/authentication.js';

// Apply the existing session and write guards to private document operations.
export function createDocumentRoutes(getDatabase) {
  const router = Router();
  const controller = documentsController(getDatabase);
  router.use((_request, response, next) => {
    response.set('Cache-Control', 'no-store');
    next();
  });
  router.use((request, response, next) =>
    requireSession(getDatabase())(request, response, next));
  router.get('/', controller.list);
  router.get('/:id/file', controller.download);
  router.post('/', requireTrustedOrigin, requireCsrf,
    raw({ type: '*/*', limit: '21mb' }), controller.upload);
  router.post('/:id/retry', requireTrustedOrigin, requireCsrf, controller.retry);
  router.delete('/:id', requireTrustedOrigin, requireCsrf, controller.remove);
  return router;
}
