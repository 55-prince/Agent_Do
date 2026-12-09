import app from './app.js';
import { parsePort } from './config/env.js';

const port = parsePort(process.env.PORT);

const server = app.listen(port, '0.0.0.0');

server.once('listening', () => {
  console.log(`AgentDo backend listening on port ${port}`);
});
