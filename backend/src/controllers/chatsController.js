import { z } from 'zod';
import {
  createChat,
  deleteChat,
  findChat,
  listChats,
  listMessages,
  renameChat,
} from '../repositories/chatsRepository.js';
import { runChat } from '../services/chatService.js';

const uuid = z.uuid();
const submitInput = z.strictObject({
  requestId: uuid,
  content: z.string().trim().min(1).max(4000),
});
const renameInput = z.strictObject({
  title: z.string().trim().min(1).max(80),
});

// Read and write chats using only the verified session's workspace.
export function chatsController(getDatabase) {
  return {
    // List this workspace's conversations.
    async list(request, response) {
      response.json({ chats: await listChats(getDatabase(), request.auth.workspaceId) });
    },

    // Create a chat for one selected agent.
    async create(request, response) {
      const agentId = uuid.safeParse(request.body?.agentId);
      if (!agentId.success) return response.status(400).json({ message: 'Invalid agent ID.' });
      const chat = await createChat(getDatabase(), request.auth.workspaceId, agentId.data);
      if (!chat) return response.status(404).json({ message: 'Agent not found.' });
      response.status(201).json({ chat });
    },

    // Return the ordered transcript of one owned conversation.
    async get(request, response) {
      const id = uuid.safeParse(request.params.id);
      if (!id.success) return response.status(400).json({ message: 'Invalid chat ID.' });
      const db = getDatabase();
      const chat = await findChat(db, request.auth.workspaceId, id.data);
      if (!chat) return response.status(404).json({ message: 'Chat not found.' });
      const messages = await listMessages(db, request.auth.workspaceId, id.data);
      response.json({ chat, messages });
    },

    // Rename one conversation belonging to this workspace.
    async rename(request, response) {
      const id = uuid.safeParse(request.params.id);
      const input = renameInput.safeParse(request.body);
      if (!id.success || !input.success) {
        return response.status(400).json({ message: 'Invalid chat ID or title.' });
      }
      const chat = await renameChat(
        getDatabase(),
        request.auth.workspaceId,
        id.data,
        input.data.title,
      );
      if (!chat) return response.status(404).json({ message: 'Chat not found.' });
      response.json({ chat });
    },

    // Delete one conversation belonging to this workspace.
    async remove(request, response) {
      const id = uuid.safeParse(request.params.id);
      if (!id.success) return response.status(400).json({ message: 'Invalid chat ID.' });
      const deleted = await deleteChat(getDatabase(), request.auth.workspaceId, id.data);
      if (!deleted) return response.status(404).json({ message: 'Chat not found.' });
      response.status(204).end();
    },

    // Send validated SSE events and stop generation when the browser disconnects.
    async send(request, response) {
      const id = uuid.safeParse(request.params.id);
      const input = submitInput.safeParse(request.body);
      if (!id.success || !input.success) {
        response.status(400).json({ message: 'Invalid chat ID or message.' });
        return;
      }

      const cancellation = new AbortController();
      response.on('close', () => {
        if (!response.writableEnded) cancellation.abort();
      });
      response.set({
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Accel-Buffering': 'no',
      });
      response.flushHeaders();
      const canWrite = () =>
        !cancellation.signal.aborted && !response.writableEnded && !response.destroyed;
      const heartbeat = setInterval(() => {
        if (canWrite()) response.write(': keepalive\n\n');
      }, 10_000);
      try {
        for await (const event of runChat(
          getDatabase(), request.auth, id.data,
          input.data.requestId, input.data.content, cancellation.signal,
        )) {
          if (!canWrite()) break;
          response.write(`data: ${JSON.stringify(event)}\n\n`);
        }
      } catch {
        if (canWrite()) {
          response.write('data: {"type":"error","message":"Chat request failed."}\n\n');
        }
      } finally {
        clearInterval(heartbeat);
        if (!response.writableEnded) response.end();
      }
    },
  };
}
