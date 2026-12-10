import { McpServer } from '@modelcontextprotocol/server';
import { NodeStreamableHTTPServerTransport } from '@modelcontextprotocol/node';
import { Router, json } from 'express';
import { z } from 'zod';
import { verifyMcpToken } from './internalAuth.js';
import { registerGoogleTools } from './googleTools.js';
import { registerDocumentTool } from './documentTool.js';

// Recheck the session, chat, run and current agent permission for each MCP request.
export async function getToolContext(db, toolContext) {
  const result = await db.query(
    `SELECT w.mode, a.gmail_read, a.gmail_send, a.document_search,
            a.calendar_read, a.calendar_create,
            (w.mode = 'demo' OR EXISTS (
              SELECT 1 FROM agentdo.google_connections g
              WHERE g.workspace_id = w.id AND g.service = 'gmail'
                AND g.status = 'connected' AND g.processing_consent_at IS NOT NULL
            )) AS gmail_ready,
            (w.mode = 'demo' OR EXISTS (
              SELECT 1 FROM agentdo.google_connections g
              WHERE g.workspace_id = w.id AND g.service = 'calendar'
                AND g.status = 'connected' AND g.processing_consent_at IS NOT NULL
            )) AS calendar_ready
     FROM agentdo.sessions s
     JOIN agentdo.workspaces w ON w.id = s.workspace_id AND w.retired_at IS NULL
     JOIN agentdo.chats c ON c.workspace_id = s.workspace_id
     JOIN agentdo.agents a ON a.workspace_id = c.workspace_id AND a.id = c.agent_id
     JOIN agentdo.chat_runs r ON r.workspace_id = c.workspace_id AND r.chat_id = c.id
     WHERE s.id = $1 AND s.workspace_id = $2 AND s.revoked_at IS NULL
       AND s.expires_at > now() AND c.id = $3 AND c.agent_id = $4
       AND r.id = $5 AND r.state = 'running'`,
    [toolContext.sessionId, toolContext.workspaceId, toolContext.chatId,
      toolContext.agentId, toolContext.runId],
  );
  return result.rows[0] ?? null;
}

// Register a harmless diagnostic tool only for agents allowed to read Calendar.
export function createMcpServer(db, toolContext, current) {
  const server = new McpServer({ name: 'agentdo-internal', version: '1.0.0' });
  if (current.calendar_read && process.env.MCP_DIAGNOSTIC_TOOL_ENABLED === 'true') {
    server.registerTool('diagnostic_utc_time', {
      description: 'Return the current UTC time without contacting Google.',
      inputSchema: z.object({}),
    }, async () => {
      const latest = await getToolContext(db, toolContext);
      if (!latest?.calendar_read) {
        return { isError: true, content: [{ type: 'text', text: 'Tool permission was revoked.' }] };
      }
      return { content: [{ type: 'text', text: new Date().toISOString() }] };
    });
  }
  registerGoogleTools(server, db, toolContext, getToolContext, current);
  registerDocumentTool(server, db, toolContext, getToolContext, current);
  return server;
}

// Serve the actual MCP protocol on a token-protected loopback-only route.
export function createInternalMcpRoutes(getDatabase) {
  const router = Router();
  router.post('/', json({ limit: '32kb' }), async (request, response, next) => {
    const address = request.socket.remoteAddress;
    if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(address)) {
      response.status(403).end();
      return;
    }
    const token = request.get('authorization')?.replace(/^Bearer /, '');
    const toolContext = verifyMcpToken(token);
    if (!toolContext) {
      response.status(401).end();
      return;
    }
    try {
      const db = getDatabase();
      const current = await getToolContext(db, toolContext);
      if (!current) {
        response.status(403).end();
        return;
      }
      const server = createMcpServer(db, toolContext, current);
      const transport = new NodeStreamableHTTPServerTransport({ sessionIdGenerator: undefined });
      await server.connect(transport);
      response.once('close', () => server.close().catch(() => {}));
      await transport.handleRequest(request, response, request.body);
    } catch (error) {
      next(error);
    }
  });
  return router;
}
