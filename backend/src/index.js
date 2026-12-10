import app, { closeDatabase } from './app.js';
import { parsePort } from './config/env.js';

const port = parsePort(process.env.PORT);

const server = app.listen(port, '0.0.0.0');

server.once('listening', () => {
  console.log(`AgentDo backend listening on port ${port}`);
});

let stopping = false;

// Stop new requests, drain active connections, then release PostgreSQL clients.
async function shutdown(signal) {
  if (stopping) return;
  stopping = true;
  console.log(`AgentDo received ${signal}; shutting down.`);
  const deadline = setTimeout(() => server.closeAllConnections(), 10_000);
  deadline.unref();
  try {
    await new Promise((resolve, reject) => server.close((error) =>
      error ? reject(error) : resolve()));
    await closeDatabase();
  } catch {
    console.error('AgentDo shutdown did not finish cleanly.');
    process.exitCode = 1;
  } finally {
    clearTimeout(deadline);
  }
}

process.once('SIGTERM', () => { void shutdown('SIGTERM'); });
process.once('SIGINT', () => { void shutdown('SIGINT'); });
