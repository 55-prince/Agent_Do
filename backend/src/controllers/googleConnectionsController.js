import { z } from 'zod';
import {
  disconnectGoogleConnection,
  listGoogleConnectionStatuses,
  setGoogleProcessingConsent,
} from '../repositories/googleConnectionsRepository.js';

const consentInput = z.strictObject({ approved: z.boolean() });

// Return separate connection statuses for the authenticated Live workspace.
export function googleConnectionsController(getDatabase) {
  return {
    // Expose status and scopes without returning OAuth credentials.
    async status(request, response) {
      if (request.auth.mode !== 'live') {
        response.status(403).json({ message: 'Live account required.' });
        return;
      }

      const rows = await listGoogleConnectionStatuses(
        getDatabase(),
        request.auth.workspaceId,
      );
      const connections = {
        gmail: { status: 'disconnected', scopes: [], processingConsent: false },
        calendar: { status: 'disconnected', scopes: [], processingConsent: false },
      };

      for (const row of rows) {
        connections[row.service] = {
          status: row.status,
          scopes: row.scopes,
          processingConsent: row.processingConsent,
        };
      }

      response.json({ connections });
    },

    // Disable one tool without revoking Google's project-wide grant.
    async disconnect(request, response) {
      if (request.auth.mode !== 'live') {
        response.status(403).json({ message: 'Live account required.' });
        return;
      }

      const connection = await disconnectGoogleConnection(
        getDatabase(),
        request.auth.sessionId,
        request.params.service,
      );

      if (!connection) {
        response.status(401).json({ message: 'Sign in required.' });
        return;
      }

      response.json({ connection });
    },

    // Record an explicit choice to allow or stop private-data processing.
    async consent(request, response) {
      if (request.auth.mode !== 'live') {
        response.status(403).json({ message: 'Live account required.' });
        return;
      }

      const parsed = consentInput.safeParse(request.body);
      if (!parsed.success) {
        response.status(400).json({ message: 'approved must be a boolean.' });
        return;
      }

      const connection = await setGoogleProcessingConsent(
        getDatabase(),
        request.auth.sessionId,
        request.params.service,
        parsed.data.approved,
      );

      if (!connection) {
        response.status(404).json({ message: 'Connected Google tool not found.' });
        return;
      }

      response.json({ connection });
    },
  };
}
