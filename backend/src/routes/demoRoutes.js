import { Router } from 'express';
import { startDemo, resetDemo, getDemoPrompts } from '../controllers/demoController.js';
import { requireCsrf, requireSession, requireTrustedOrigin } from '../middleware/authentication.js';

// Guard Demo creation and reset with the same origin and session boundaries as Live.
export function createDemoRoutes(getDatabase) {
  const router = Router();
  const authenticate = (request, response, next) =>
    requireSession(getDatabase())(request, response, next);
  router.use((_request, response, next) => {
    response.set('Cache-Control', 'no-store');
    next();
  });
  router.post('/start', requireTrustedOrigin, (request, response, next) => {
    Promise.resolve(startDemo(getDatabase(), request, response)).catch(next);
  });
  router.get('/prompts', authenticate, (request, response) => {
    if (request.auth.mode !== 'demo') return response.status(403).end();
    return getDemoPrompts(request, response);
  });
  router.post('/reset', requireTrustedOrigin, authenticate, requireCsrf,
    (request, response, next) => {
      if (request.auth.mode !== 'demo') return response.status(403).end();
      return Promise.resolve(resetDemo(getDatabase(), request, response)).catch(next);
    });
  return router;
}
