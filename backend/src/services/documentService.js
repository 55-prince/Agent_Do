import { randomUUID } from 'node:crypto';
import {
  embedText, embeddingAllowed, hasEmbeddingCredentials,
} from '../integrations/ai/geminiEmbeddings.js';
import {
  downloadDocument, removeDocument, uploadDocument,} from '../integrations/storage/documentStorage.js';
import {
  claimDocument, createDocument, failDocument, failDocumentUpload,
  findDocumentFile, markDocumentDeleting, markDocumentUploaded,
  removeDocumentRow, reserveDocumentPages, reserveEmbeddingCall,
  saveDocumentChunks, searchDocumentChunks,
} from '../repositories/documentsRepository.js';
import { chunkSections, extractMarkdown, extractPdf } from './documentText.js';

// Validate file size and format before persisting a private original.
export function validateDocument(filename, kind, buffer, mode, env = process.env) {
  const sizeLimit = Number(env[mode === 'demo' ? 'DEMO_PDF_MAX_BYTES' :
    'LIVE_PDF_MAX_BYTES'] ?? (mode === 'demo' ? 10 : 20) * 1024 * 1024);
  const markdownLimit = Number(env.MARKDOWN_MAX_BYTES ?? 1048576);
  if (!Number.isSafeInteger(sizeLimit) || sizeLimit < 1 ||
      !Number.isSafeInteger(markdownLimit) || markdownLimit < 1) {
    throw new Error('Document size configuration is invalid.');
  }
  if (!Buffer.isBuffer(buffer) || buffer.length === 0 ||
      buffer.length > (kind === 'pdf' ? sizeLimit : markdownLimit)) {
    throw new Error('File is empty or exceeds the upload limit.');
  }
  if (kind === 'pdf' && buffer.subarray(0, 5).toString() !== '%PDF-') {
    throw new Error('File does not contain a PDF header.');
  }
  if (kind === 'markdown') {
    try {
      extractMarkdown(buffer);
    } catch {
      throw new Error('Markdown must be valid UTF-8.');
    }
  }
  const validExtension = kind === 'pdf'
    ? filename.toLowerCase().endsWith('.pdf')
    : /\.(md|markdown)$/i.test(filename);
  if (!validExtension) {
    throw new Error('Filename extension does not match the selected format.');
  }
}

// Save an original, then process it under the authenticated workspace.
export async function addDocument(db, auth, filename, kind, buffer, fictional = false) {
  validateDocument(filename, kind, buffer, auth.mode);
  const id = randomUUID();
  const storageKey = `${auth.workspaceId}/${id}/original.${kind === 'pdf' ? 'pdf' : 'md'}`;
  await createDocument(db, {
    id, workspaceId: auth.workspaceId, filename, kind,
    sizeBytes: buffer.length, storageKey,
    demoFictional: fictional && auth.mode === 'demo',
  });
  try {
    await uploadDocument(storageKey, buffer,
      kind === 'pdf' ? 'application/pdf' : 'text/markdown');
  } catch {
    await failDocumentUpload(db, auth.workspaceId, id);
    throw new Error('Private upload failed. The document remains visible for cleanup.');
  }
  await markDocumentUploaded(db, auth.workspaceId, id);
  await processDocument(db, auth, id, buffer);
  return id;
}

// Rebuild one document index while preserving the original in private storage.
export async function processDocument(db, auth, documentId, suppliedBuffer) {
  const document = await claimDocument(db, auth.workspaceId, documentId);
  if (!document) return false;
  try {
    const buffer = suppliedBuffer ?? await downloadDocument(document.storageKey);
    const extracted = document.kind === 'pdf'
      ? await extractPdf(buffer, (pages) => reserveDocumentPages(
        db, auth, pages,
        Number(process.env[auth.mode === 'demo' ? 'DEMO_PDF_DAILY_PAGE_LIMIT' :
          'LIVE_PDF_DAILY_PAGE_LIMIT'] ?? (auth.mode === 'demo' ? 50 : 100)),
      ))
      : extractMarkdown(buffer);
    const chunks = chunkSections(extracted.sections);
    let embeddingIssue = null;
    const dataClass = document.demoFictional ? 'fictional' : 'private';
    if (chunks.length && embeddingAllowed(dataClass) && hasEmbeddingCredentials()) {
      for (const chunk of chunks) {
        try {
          const limit = Number(process.env.AI_GLOBAL_DAILY_REQUEST_LIMIT ?? 1000);
          if (!await reserveEmbeddingCall(db, limit)) throw new Error('Embedding limit reached.');
          chunk.embedding = await embedText(chunk.content, 'RETRIEVAL_DOCUMENT', dataClass);
        } catch {
          embeddingIssue = 'Embeddings unavailable; text search remains available.';
          break;
        }
      }
    } else if (chunks.length) {
      embeddingIssue = 'Text search only; embedding is not permitted or configured.';
    }
    const status = chunks.length === 0 ? 'failed' :
      extracted.skippedPages.length ? 'partial' : 'completed';
    const issue = chunks.length === 0 ? 'No readable text was found.' :
      [extracted.skippedPages.length ? `Unreadable pages: ${extracted.skippedPages.join(', ')}.` : null,
        embeddingIssue].filter(Boolean).join(' ') || null;
    await saveDocumentChunks(db, auth.workspaceId, documentId, document.generation, {
      status, totalPages: extracted.totalPages,
      processedPages: extracted.sections.length,
      skippedPages: extracted.skippedPages,
      embeddingModel: chunks.find((chunk) => chunk.embedding)?.embedding?.model ?? null,
      issue,
    }, chunks);
    return true;
  } catch (error) {
    const message = error.message.startsWith('Daily PDF page limit')
      ? error.message : 'Document processing failed. Retry or delete this file.';
    await failDocument(db, auth.workspaceId, documentId, document.generation,
      message.startsWith('Daily PDF') ? 'pending' : 'failed', message);
    return false;
  }
}

// Tombstone a document before removing its private object and cascading its index.
export async function deleteDocument(db, auth, documentId) {
  const document = await markDocumentDeleting(db, auth.workspaceId, documentId);
  if (!document) return false;
  await removeDocument(document.storageKey);
  await removeDocumentRow(db, auth.workspaceId, documentId);
  return true;
}

// Download a user's original file without exposing the Storage service key.
export async function getDocumentFile(db, auth, documentId) {
  const document = await findDocumentFile(db, auth.workspaceId, documentId);
  if (!document) return null;
  return { ...document, buffer: await downloadDocument(document.storageKey) };
}

// Summarize which retrieval signals produced the final chunk list.
export function summarizeRetrievalMode(citations) {
  if (!citations.length) return 'none';
  const types = new Set(citations.map((citation) => citation.matchType).filter(Boolean));
  if (types.has('hybrid') || (types.has('vector') && types.has('text'))) return 'hybrid';
  if (types.has('vector')) return 'vector';
  if (types.has('overview')) return 'overview';
  return 'text';
}

// Search only current agent assignments using hybrid vector and text retrieval.
export async function searchDocuments(db, toolContext, query) {
  // A user question is private even when it is asked during a demo session.
  const dataClass = 'private';
  let embedding = null;
  if (String(query ?? '').trim() !== '*' && embeddingAllowed(dataClass) && hasEmbeddingCredentials()) {
    try {
      const limit = Number(process.env.AI_GLOBAL_DAILY_REQUEST_LIMIT ?? 1000);
      if (await reserveEmbeddingCall(db, limit)) {
        embedding = await embedText(query, 'RETRIEVAL_QUERY', dataClass);
      }
    } catch {
      // Text search is the safe fallback when Gemini is unavailable.
    }
  }
  const chunks = await searchDocumentChunks(db, toolContext.workspaceId,
    toolContext.agentId, query, embedding);
  return chunks.map((chunk, index) => ({
    marker: `[doc:${chunk.id}]`,
    number: index + 1,
    documentId: chunk.documentId,
    filename: chunk.filename,
    page: chunk.page,
    section: chunk.heading,
    text: chunk.content.slice(0, 900),
    demoFictional: chunk.demoFictional,
    skippedPages: chunk.skippedPages,
    matchType: chunk.matchType ?? 'text',
  }));
}
