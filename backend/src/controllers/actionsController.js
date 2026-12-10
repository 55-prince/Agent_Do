import { z } from 'zod';
import {
  approvePendingAction, getChatActions, rejectPendingAction,
} from '../services/actionService.js';

const id = z.uuid();

// Handle action decisions using only the verified session context.
export function actionsController(getDatabase) {
  return {
    // Return saved proposals and statuses after a reload.
    async list(request, response) {
      if (!id.safeParse(request.params.chatId).success) {
        response.status(400).json({ message: 'Invalid chat ID.' });
        return;
      }
      response.json({ actions: await getChatActions(
        getDatabase(), request.auth, request.params.chatId,
      ) });
    },

    // Execute one saved action after an explicit Approve request.
    async approve(request, response) {
      if (!id.safeParse(request.params.id).success) {
        response.status(400).json({ message: 'Invalid action ID.' });
        return;
      }
      try {
        const action = await approvePendingAction(
          getDatabase(), request.auth, request.params.id,
        );
        if (!action) return response.status(404).json({ message: 'Action not found.' });
        response.json({ action });
      } catch (error) {
        if (error.message.includes('Approval is no longer valid') ||
            error.message.includes('payload failed integrity')) {
          response.status(409).json({ message: 'Action cannot be approved in its current state.' });
          return;
        }
        throw error;
      }
    },

    // Reconcile an already-approved action without approving a pending one.
    async recover(request, response) {
      if (!id.safeParse(request.params.id).success) {
        response.status(400).json({ message: 'Invalid action ID.' });
        return;
      }
      const action = await approvePendingAction(
        getDatabase(), request.auth, request.params.id, true,
      );
      if (!action) return response.status(404).json({ message: 'Action not found.' });
      response.json({ action });
    },

    // Reject only a pending action without contacting Google.
    async reject(request, response) {
      if (!id.safeParse(request.params.id).success) {
        response.status(400).json({ message: 'Invalid action ID.' });
        return;
      }
      const action = await rejectPendingAction(getDatabase(), request.auth, request.params.id);
      if (!action) {
        response.status(409).json({ message: 'Action is no longer pending.' });
        return;
      }
      response.json({ action });
    },
  };
}
