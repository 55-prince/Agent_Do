import assert from 'node:assert/strict';
import { test } from 'node:test';
import { extractPdf, extractMarkdown, chunkSections } from '../backend/src/services/documentText.js';
import { embeddingAllowed, embedText } from '../backend/src/integrations/ai/geminiEmbeddings.js';
import { summarizeRetrievalMode } from '../backend/src/services/documentService.js';
import { numberDocumentCitations } from '../backend/src/services/documentCitations.js';
import { registerDocumentTool } from '../backend/src/mcp/documentTool.js';
import { toolDefinitions } from '../backend/src/mcp/toolDefinitions.js';
import {
  authorizedChunkIds, fuseHybridChunks, markDocumentDeleting, searchDocumentChunks,
} from '../backend/src/repositories/documentsRepository.js';

// Build a small text PDF in memory without adding a fixture file.
function samplePdf(stream = 'BT /F1 18 Tf 72 720 Td (Renewal notice is thirty days before June first.) Tj ET') {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = [];
  for (const [index, object] of objects.entries()) {
    offsets.push(Buffer.byteLength(pdf));
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
  }
  const xref = Buffer.byteLength(pdf);
  pdf += `xref\n0 6\n0000000000 65535 f \n${offsets.map((offset) =>
    `${String(offset).padStart(10, '0')} 00000 n \n`).join('')}`;
  pdf += `trailer\n<< /Root 1 0 R /Size 6 >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(pdf);
}

test('PDF.js keeps the original page number and readable text', async () => {
  let reservedPages;
  const result = await extractPdf(samplePdf(), async (pages) => {
    reservedPages = pages;
    return true;
  });
  assert.equal(reservedPages, 1);
  assert.equal(result.totalPages, 1);
  assert.equal(result.sections[0].page, 1);
  assert.match(result.sections[0].text, /Renewal notice/);
});

test('unreadable PDF pages are reported and page limits stop extraction', async () => {
  const result = await extractPdf(samplePdf(''));
  assert.deepEqual(result.skippedPages, [1]);
  assert.equal(result.sections.length, 0);
  await assert.rejects(extractPdf(samplePdf(), async () => false), /page limit/);
});

test('Markdown sections and overlapping chunks preserve citation boundaries', () => {
  const result = extractMarkdown(Buffer.from('# Agreement\nA'.repeat(700)));
  assert.equal(result.sections[0].heading, 'Agreement');
  const chunks = chunkSections([{ page: 2, heading: null, text: 'A'.repeat(1400) }]);
  assert.equal(chunks.length, 2);
  assert.equal(chunks[0].content.slice(-150), chunks[1].content.slice(0, 150));
  assert.equal(chunks[0].page, 2);
});

test('private embeddings fail closed without a verified Gemini policy', () => {
  assert.equal(embeddingAllowed('private', { AI_PROVIDER_DATA_POLICIES_JSON: '' }), false);
  assert.equal(embeddingAllowed('fictional', {}), true);
});

test('Gemini embedding request is bounded and validates the returned dimensions', async () => {
  const originalFetch = globalThis.fetch;
  let input;
  globalThis.fetch = async (_url, options) => {
    input = JSON.parse(options.body);
    return { ok: true, async json() { return { embedding: { values: [0.1, 0.2, 0.3] } }; } };
  };
  try {
    await assert.rejects(embedText('test', 'RETRIEVAL_DOCUMENT', 'fictional', {
      GEMINI_API_KEY: 'test-only', GEMINI_EMBEDDING_DIMENSIONS: '768',
    }), /invalid embedding/);
    assert.equal(input.outputDimensionality, 768);
    assert.equal(input.taskType, 'RETRIEVAL_DOCUMENT');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('vector and text search SQL both enforce agent assignment and workspace', async () => {
  const calls = [];
  const db = { async query(sql, values) {
    calls.push({ sql, values });
    return { rows: [] };
  } };
  await searchDocumentChunks(db, 'owner', 'agent', 'renewal date', {
    model: 'gemini-embedding-001', dimensions: 768, values: [0.1],
  });
  assert.equal(calls.length, 2);
  for (const call of calls) {
    assert.match(call.sql, /dc\.workspace_id = \$1/);
    assert.match(call.sql, /ad\.agent_id = \$2/);
    assert.match(call.sql, /a\.document_search/);
    assert.match(call.sql, /d\.status IN \('completed', 'partial'\)/);
    assert.deepEqual(call.values.slice(0, 2), ['owner', 'agent']);
  }
});

test('revocation lookup and deletion use the verified workspace', async () => {
  const calls = [];
  const db = { async query(sql, values) {
    calls.push({ sql, values });
    return { rows: [], rowCount: 0 };
  } };
  const allowed = await authorizedChunkIds(db, 'owner', 'agent', ['chunk']);
  assert.equal(allowed.size, 0);
  await markDocumentDeleting(db, 'owner', 'document');
  assert.match(calls[0].sql, /a\.document_search/);
  assert.match(calls[1].sql, /status = 'deleting'/);
  assert.deepEqual(calls[1].values, ['owner', 'document']);
});

test('numbered citations match retrieved chunks and reject invented markers', () => {
  const id = '11111111-1111-4111-8111-111111111111';
  const fake = '22222222-2222-4222-8222-222222222222';
  const citation = { marker: `[doc:${id}]`, documentId: 'document',
    filename: 'terms.pdf', page: 4, section: null };
  const result = numberDocumentCitations(`Renewal [doc:${id}] [doc:${fake}]`, [citation]);
  assert.equal(result.content, 'Renewal [1] ');
  assert.equal(result.citations[0].page, 4);
  assert.deepEqual(result.sources, [{ type: 'document', documentId: 'document' }]);
});

test('MCP document search rechecks permission and returns scoped citations', async () => {
  const id = '11111111-1111-4111-8111-111111111111';
  let handler;
  const server = { registerTool(_name, _options, invoke) { handler = invoke; } };
  const db = { async query(sql, values) {
    assert.match(sql, /ad\.agent_id = \$2/);
    assert.deepEqual(values.slice(0, 2), ['owner', 'agent']);
    return { rows: [{ id, documentId: 'doc', filename: 'terms.pdf',
      page: 3, heading: null, content: 'Renewal is on June 1.', skippedPages: [] }] };
  } };
  const context = { workspaceId: 'owner', agentId: 'agent', mode: 'live' };
  registerDocumentTool(server, db, context, async () => ({ document_search: true }),
    { document_search: true });
  const result = await handler({ query: 'renewal' });
  const data = JSON.parse(result.content[0].text);
  assert.equal(data.citations[0].marker, `[doc:${id}]`);
  registerDocumentTool(server, db, context, async () => ({ document_search: false }),
    { document_search: true });
  assert.equal((await handler({ query: 'renewal' })).isError, true);
});

test('document search supports wildcard and overview queries without loosening specific misses', async () => {
  assert.equal(toolDefinitions.document_search.parameters.safeParse({ query: '*' }).success, true);

  const calls = [];
  const sampleRow = { id: 'chunk-1', documentId: 'doc-1', filename: 'notes.pdf',
    page: 1, heading: null, content: 'Power systems notes.', skippedPages: [], demoFictional: false };
  const db = { async query(sql, values) {
    calls.push({ sql, values });
    if (sql.includes('ORDER BY d.created_at DESC, dc.ordinal ASC')) {
      return { rows: [sampleRow] };
    }
    return { rows: [] };
  } };

  const wildcard = await searchDocumentChunks(db, 'owner', 'agent', '*', null);
  assert.equal(wildcard.length, 1);
  assert.match(calls[0].sql, /dc\.workspace_id = \$1/);
  assert.match(calls[0].sql, /ad\.agent_id = \$2/);

  const summary = await searchDocumentChunks(db, 'owner', 'agent', 'Summarize assigned documents', null);
  assert.equal(summary.length, 1);

  const specificMiss = await searchDocumentChunks(db, 'owner', 'agent', 'quarterly salary bonus', null);
  assert.deepEqual(specificMiss, []);

  const filenameQuery = await searchDocumentChunks(db, 'owner', 'agent', 'resume_7dec', null);
  assert.deepEqual(filenameQuery, []);
  const lastTextCall = calls.at(-1);
  assert.match(lastTextCall.sql, /d\.filename/);
  assert.equal(lastTextCall.values[2], 'resume | 7dec');
});

test('embedding policy accepts dedicated private embedding config and rotates Gemini keys', async () => {
  const fictionalOnly = JSON.stringify({
    embedding: { model: 'gemini-embedding-2', tier: 'free', data: ['fictional'] },
  });
  assert.equal(embeddingAllowed('private', {
    GEMINI_EMBEDDING_MODEL: 'gemini-embedding-2',
    AI_PROVIDER_DATA_POLICIES_JSON: fictionalOnly,
  }), false);

  const privatePolicy = JSON.stringify({
    embedding: {
      model: 'gemini-embedding-2',
      tier: 'free',
      verified: true,
      allowPrivate: true,
      data: ['fictional', 'private'],
    },
  });
  assert.equal(embeddingAllowed('private', {
    GEMINI_EMBEDDING_MODEL: 'gemini-embedding-2',
    AI_PROVIDER_DATA_POLICIES_JSON: privatePolicy,
  }), true);

  const originalFetch = globalThis.fetch;
  const usedKeys = [];
  globalThis.fetch = async (_url, options) => {
    usedKeys.push(options.headers['x-goog-api-key']);
    if (usedKeys.length === 1) return { ok: false, status: 429 };
    return {
      ok: true,
      async json() { return { embedding: { values: new Array(768).fill(0.25) } }; },
    };
  };
  try {
    const result = await embedText('hello', 'RETRIEVAL_QUERY', 'private', {
      GEMINI_API_KEY: 'key-1',
      GEMINI_API_KEY_2: 'key-2',
      GEMINI_EMBEDDING_MODEL: 'gemini-embedding-2',
      GEMINI_EMBEDDING_DIMENSIONS: '768',
      AI_PROVIDER_DATA_POLICIES_JSON: privatePolicy,
    });
    assert.deepEqual(usedKeys, ['key-1', 'key-2']);
    assert.equal(result.model, 'gemini-embedding-2');
    assert.equal(result.values.length, 768);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('hybrid RRF fusion ranks shared vector+text chunks highest and keeps single-mode hits', async () => {
  const vectorOnly = { id: 'v1', documentId: 'd1', filename: 'a.pdf', page: 1, heading: null,
    content: 'Academic record', skippedPages: [], demoFictional: false };
  const both = { id: 'b1', documentId: 'd1', filename: 'resume.pdf', page: 1, heading: null,
    content: 'Prince Yadav CGPA 7.78', skippedPages: [], demoFictional: false };
  const textOnly = { id: 't1', documentId: 'd2', filename: 'notes.pdf', page: 2, heading: null,
    content: 'Exact keyword match', skippedPages: [], demoFictional: false };

  const fused = fuseHybridChunks([vectorOnly, both], [textOnly, both]);
  assert.equal(fused[0].id, 'b1');
  assert.equal(fused[0].matchType, 'hybrid');
  assert.equal(summarizeRetrievalMode(fused), 'hybrid');
  assert.equal(summarizeRetrievalMode([vectorOnly].map((r) => ({ ...r, matchType: 'vector' }))), 'vector');
  assert.equal(summarizeRetrievalMode([]), 'none');
});
