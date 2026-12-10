import dns from 'node:dns';
import net from 'node:net';
import { fileURLToPath } from 'node:url';
import express from 'express';

// Prefer IPv4 first and shorten dual-stack fallback when hosts publish unreachable IPv6.
dns.setDefaultResultOrder('ipv4first');
net.setDefaultAutoSelectFamilyAttemptTimeout(150);
import { createDatabasePool } from './config/database.js';
import { handleError } from './middleware/handleError.js';
import { createAgentRoutes } from './routes/agentRoutes.js';
import { createActionRoutes } from './routes/actionRoutes.js';
import { createChatRoutes } from './routes/chatRoutes.js';
import { createDocumentRoutes } from './routes/documentRoutes.js';
import { createDemoRoutes } from './routes/demoRoutes.js';
import { createGoogleConnectionsRoutes } from './routes/googleConnectionsRoutes.js';
import { createGoogleLoginRoutes } from './routes/googleLoginRoutes.js';
import { createSessionRoutes } from './routes/sessionRoutes.js';
import { createToolOAuthRoutes } from './routes/toolOAuthRoutes.js';
import { createInternalMcpRoutes } from './mcp/internalServer.js';

const frontendDist = fileURLToPath(new URL('../../frontend/dist/', import.meta.url));
const app = express();
let databasePool;

// Create one PostgreSQL pool when a database-backed route first needs it.
function getDatabase() {
  databasePool ??= createDatabasePool();
  return databasePool;
}

// Close the shared database pool after the HTTP server stops accepting work.
export async function closeDatabase() {
  if (databasePool) await databasePool.end();
}

app.disable('x-powered-by');
if (process.env.TRUST_PROXY === '1') app.set('trust proxy', 1);

app.use('/auth/google/login', createGoogleLoginRoutes(getDatabase));
app.use('/auth/google/connections', createToolOAuthRoutes(getDatabase));
app.use('/api/session', createSessionRoutes(getDatabase));
app.use('/api/agents', createAgentRoutes(getDatabase));
app.use('/api/actions', createActionRoutes(getDatabase));
app.use('/api/chats', createChatRoutes(getDatabase));
app.use('/api/documents', createDocumentRoutes(getDatabase));
app.use('/api/demo', createDemoRoutes(getDatabase));
app.use('/api/google/connections', createGoogleConnectionsRoutes(getDatabase));
app.use('/internal/mcp', createInternalMcpRoutes(getDatabase));

app.get('/healthz', (_request, response) => {
  response.json({ status: 'ok' });
});

app.use(express.static(frontendDist));

app.get(['/', '/status', '/account', '/agents', '/chats', '/documents'], (_request, response, next) => {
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
