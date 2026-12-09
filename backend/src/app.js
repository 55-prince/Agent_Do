import { fileURLToPath } from 'node:url';
import express from 'express';
import { handleError } from './middleware/handleError.js';

const frontendDist = fileURLToPath(new URL('../../frontend/dist/', import.meta.url));
const app = express();

app.disable('x-powered-by');

app.get('/healthz', (_request, response) => {
  response.json({ status: 'ok' });
});

app.use(express.static(frontendDist));

app.get(['/', '/status'], (_request, response, next) => {
  response.sendFile('index.html', { root: frontendDist }, (error) => {
    if (error?.status === 404 && !response.headersSent) {
      response.status(503).json({ message: 'Frontend build is unavailable.' });
      return;
    }

    if (error) {
      next(error);
    }
  });
});

app.use(handleError);

export default app;
