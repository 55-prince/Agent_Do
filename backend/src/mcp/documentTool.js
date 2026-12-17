import { searchDocuments, summarizeRetrievalMode } from '../services/documentService.js';
import { toolDefinitions } from './toolDefinitions.js';

// Offer document retrieval only while the active agent's search switch is enabled.
export function registerDocumentTool(server, db, toolContext, getToolContext, current) {
  if (!current.document_search) return;
  const definition = toolDefinitions.document_search;
  server.registerTool('document_search', {
    description: definition.description,
    inputSchema: definition.parameters,
  }, async (rawArguments) => {
    const latest = await getToolContext(db, toolContext);
    if (!latest?.document_search) {
      return { isError: true, content: [{ type: 'text', text: 'Document search permission was disabled or changed.' }] };
    }
    try {
      const { query } = definition.parameters.parse(rawArguments);
      const citations = await searchDocuments(db, toolContext, query);
      return { content: [{ type: 'text', text: JSON.stringify({
        instruction: citations.length
          ? 'Use only supported excerpts and cite their exact [doc:chunk-id] markers.'
          : 'No matching assigned documents are available. Do not invent document facts.',
        citations,
        retrievalMode: summarizeRetrievalMode(citations),
        dataClass: citations.every((citation) => citation.demoFictional) ? 'fictional' : 'private',
      }) }] };
    } catch {
      return { isError: true, content: [{ type: 'text', text: 'Document search could not query assigned files.' }] };
    }
  });
}

// Read citation metadata from one internal MCP tool reply.
export function documentCitations(content) {
  try {
    const data = JSON.parse(content.slice(content.indexOf('\n') + 1));
    return Array.isArray(data.citations) ? data.citations : [];
  } catch {
    return [];
  }
}
