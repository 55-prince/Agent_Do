import { z } from 'zod';
import {
  createAgent,
  findAgent,
  listAgents,
  updateAgent,
} from '../repositories/agentsRepository.js';

const agentInput = z.strictObject({
  name: z.string().trim().min(1).max(80),
  instructions: z.string().max(8000),
  gmailRead: z.boolean(),
  gmailSend: z.boolean(),
  calendarRead: z.boolean(),
  calendarCreate: z.boolean(),
  documentSearch: z.boolean(),
  documentIds: z.array(z.uuid()).max(100)
    .refine((ids) => new Set(ids).size === ids.length, 'Duplicate document IDs.')
    .default([]),
});

const agentId = z.uuid();

// Describe a validation error without repeating the submitted value.
function validationMessage(result) {
  const issue = result.error.issues[0];
  const field = issue.path[0];
  return field ? `${field}: ${issue.message}` : 'Invalid agent configuration.';
}

// Validate HTTP input and use the workspace from the verified session.
export function agentsController(getDatabase) {
  return {
    // Return agents visible to the signed-in workspace.
    async list(request, response) {
      const agents = await listAgents(getDatabase(), request.auth.workspaceId);
      response.json({ agents });
    },

    // Return one agent or a 404 when it is not in this workspace.
    async get(request, response) {
      const id = agentId.safeParse(request.params.id);
      if (!id.success) {
        response.status(400).json({ message: 'Invalid agent ID.' });
        return;
      }

      const agent = await findAgent(
        getDatabase(),
        request.auth.workspaceId,
        id.data,
      );

      if (!agent) {
        response.status(404).json({ message: 'Agent not found.' });
        return;
      }

      response.json({ agent });
    },

    // Create an agent after validating all permission switches.
    async create(request, response) {
      const input = agentInput.safeParse(request.body);
      if (!input.success) {
        response.status(400).json({ message: validationMessage(input) });
        return;
      }

      let agent;
      try {
        agent = await createAgent(getDatabase(), request.auth.workspaceId, input.data);
      } catch (error) {
        if (error.message === 'One or more documents are unavailable.') {
          return response.status(400).json({ message: error.message });
        }
        throw error;
      }

      response.status(201).json({ agent });
    },

    // Replace the settings of an agent owned by this workspace.
    async update(request, response) {
      const id = agentId.safeParse(request.params.id);
      if (!id.success) {
        response.status(400).json({ message: 'Invalid agent ID.' });
        return;
      }

      const input = agentInput.safeParse(request.body);
      if (!input.success) {
        response.status(400).json({ message: validationMessage(input) });
        return;
      }

      let agent;
      try {
        agent = await updateAgent(getDatabase(), request.auth.workspaceId, id.data, input.data);
      } catch (error) {
        if (error.message === 'One or more documents are unavailable.') {
          return response.status(400).json({ message: error.message });
        }
        throw error;
      }

      if (!agent) {
        response.status(404).json({ message: 'Agent not found.' });
        return;
      }

      response.json({ agent });
    },
  };
}
