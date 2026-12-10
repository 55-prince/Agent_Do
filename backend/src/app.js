import { fileURLToPath } from 'node:url';
import express from 'express';
import { createDatabasePool } from './config/database.js';
import { handleError } from './middleware/handleError.js';
import { createAgentRoutes } from './routes/agentRoutes.js';
import { createGoogleConnectionsRoutes } from './routes/googleConnectionsRoutes.js';
import { createGoogleLoginRoutes } from './routes/googleLoginRoutes.js';
import { createSessionRoutes } from './routes/sessionRoutes.js';
import { createToolOAuthRoutes } from './routes/toolOAuthRoutes.js';

const frontendDist = fileURLToPath(new URL('../../frontend/dist/', import.meta.url));
const app = express();
let databasePool;

// Create one PostgreSQL pool when a database-backed route first needs it.
function getDatabase() {
  databasePool ??= createDatabasePool();
  return databasePool;
}

app.disable('x-powered-by');

app.use('/auth/google/login', createGoogleLoginRoutes(getDatabase));
app.use('/auth/google/connections', createToolOAuthRoutes(getDatabase));
app.use('/api/session', createSessionRoutes(getDatabase));
app.use('/api/agents', createAgentRoutes(getDatabase));
app.use('/api/google/connections', createGoogleConnectionsRoutes(getDatabase));

app.get('/healthz', (_request, response) => {
  response.json({ status: 'ok' });
});

app.use(express.static(frontendDist));

app.get(['/', '/status', '/account', '/agents'], (_request, response, next) => {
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
