import { z } from 'zod';
import { listDocuments } from '../repositories/documentsRepository.js';
import {
  addDocument, deleteDocument, getDocumentFile, processDocument,
} from '../services/documentService.js';

const id = z.uuid();
const filename = z.string().min(1).max(255).regex(/^[^\\/\x00-\x1f]+$/);
const kind = z.enum(['pdf', 'markdown']);

// Keep document operations within the verified session's workspace.
export function documentsController(getDatabase) {
  return {
    // List a user's private library and current agent assignments.
    async list(request, response) {
      response.json({ documents: await listDocuments(
        getDatabase(), request.auth.workspaceId,
      ) });
    },

    // Validate and index one uploaded original without exposing storage credentials.
    async upload(request, response) {
      let decodedName;
      try {
        decodedName = decodeURIComponent(request.get('x-document-name') ?? '');
      } catch {
        return response.status(400).json({ message: 'Invalid filename.' });
      }
      const nameResult = filename.safeParse(decodedName);
      const kindResult = kind.safeParse(request.query.kind);
      if (!nameResult.success || !kindResult.success || !Buffer.isBuffer(request.body)) {
        return response.status(400).json({ message: 'Invalid document upload.' });
      }
      try {
        const documentId = await addDocument(getDatabase(), request.auth,
          nameResult.data, kindResult.data, request.body);
        response.status(201).json({ id: documentId });
      } catch (error) {
        if (error.message.startsWith('File is empty') ||
            error.message.startsWith('File does not contain') ||
            error.message.startsWith('Filename extension') ||
            error.message.startsWith('Markdown must be valid')) {
          return response.status(400).json({ message: 'File format or size is invalid.' });
        }
        throw error;
      }
    },

    // Retry an incomplete index using its already stored private original.
    async retry(request, response) {
      if (!id.safeParse(request.params.id).success) {
        return response.status(400).json({ message: 'Invalid document ID.' });
      }
      const started = await processDocument(getDatabase(), request.auth, request.params.id);
      if (!started) return response.status(409).json({ message: 'Document could not be processed.' });
      response.json({ status: 'processed' });
    },

    // Prevent retrieval before deleting the original and its indexed rows.
    async remove(request, response) {
      if (!id.safeParse(request.params.id).success) {
        return response.status(400).json({ message: 'Invalid document ID.' });
      }
      const removed = await deleteDocument(getDatabase(), request.auth, request.params.id);
      if (!removed) return response.status(404).json({ message: 'Document not found.' });
      response.status(204).end();
    },

    // Send a workspace-owned original through the authenticated API.
    async download(request, response) {
      if (!id.safeParse(request.params.id).success) {
        return response.status(400).json({ message: 'Invalid document ID.' });
      }
      const document = await getDocumentFile(getDatabase(), request.auth, request.params.id);
      if (!document) return response.status(404).json({ message: 'Document not found.' });
      response.type(document.kind === 'pdf' ? 'application/pdf' : 'text/markdown');
      response.set('X-Content-Type-Options', 'nosniff');
      response.set('Content-Disposition',
        `inline; filename*=UTF-8''${encodeURIComponent(document.filename)}`);
      response.send(document.buffer);
    },
  };
}
