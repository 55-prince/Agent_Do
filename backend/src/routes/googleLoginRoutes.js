import { Router } from 'express';
import { googleLoginController } from '../controllers/googleLoginController.js';
import { limitOAuthStarts } from '../middleware/oauthRateLimit.js';

export function createGoogleLoginRoutes(getDatabase) {
  const router = Router();
  const controller = googleLoginController(getDatabase);

  router.use((_request, response, next) => {
    response.set('Cache-Control', 'no-store');
    response.set('Pragma', 'no-cache');
    response.set('Referrer-Policy', 'no-referrer');
    next();
  });

  router.get('/', limitOAuthStarts(getDatabase), controller.start);
  router.get('/callback', controller.callback);

  return router;
}
