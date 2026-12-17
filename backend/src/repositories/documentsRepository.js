// List only documents owned by the current workspace, including agent assignments.
export async function listDocuments(db, workspaceId) {
  const result = await db.query(
    `SELECT d.id, d.filename, d.kind, d.size_bytes AS "sizeBytes", d.status,
            d.total_pages AS "totalPages", d.processed_pages AS "processedPages",
            d.ocr_pages AS "ocrPages", d.skipped_pages AS "skippedPages",
            d.embedding_model AS "embeddingModel",
            d.issue, d.created_at AS "createdAt",
            COALESCE(array_agg(a.name ORDER BY a.name) FILTER (WHERE a.id IS NOT NULL), '{}')
              AS "agentNames"
     FROM agentdo.documents d
     LEFT JOIN agentdo.agent_documents ad
       ON ad.workspace_id = d.workspace_id AND ad.document_id = d.id
     LEFT JOIN agentdo.agents a
       ON a.workspace_id = ad.workspace_id AND a.id = ad.agent_id
     WHERE d.workspace_id = $1
     GROUP BY d.id ORDER BY d.created_at DESC`,
    [workspaceId],
  );
  return result.rows;
}

// Reserve an opaque original-file reference in the owner's workspace.
export async function createDocument(db, document) {
  const result = await db.query(
    `INSERT INTO agentdo.documents
       (id, workspace_id, filename, kind, size_bytes, storage_key, status,
        demo_fictional)
     VALUES ($1, $2, $3, $4, $5, $6, 'uploading', $7) RETURNING id`,
    [document.id, document.workspaceId, document.filename,
      document.kind, document.sizeBytes, document.storageKey,
      document.demoFictional ?? false],
  );
  return result.rows[0];
}

// Make an uploaded original eligible for processing.
export async function markDocumentUploaded(db, workspaceId, documentId) {
  await db.query(
    `UPDATE agentdo.documents SET status = 'pending'
     WHERE workspace_id = $1 AND id = $2 AND status = 'uploading'`,
    [workspaceId, documentId],
  );
}

// Keep an uncertain upload visible so it can be retried or deleted safely.
export async function failDocumentUpload(db, workspaceId, documentId) {
  await db.query(
    `UPDATE agentdo.documents SET status = 'failed', issue = 'Private upload failed.'
     WHERE workspace_id = $1 AND id = $2 AND status = 'uploading'`,
    [workspaceId, documentId],
  );
}

// Claim an unfinished or retryable document without racing deletion.
export async function claimDocument(db, workspaceId, documentId) {
  const result = await db.query(
    `UPDATE agentdo.documents
     SET status = 'processing', processing_generation = processing_generation + 1,
         lease_until = now() + interval '20 minutes', issue = NULL
     WHERE workspace_id = $1 AND id = $2 AND
       (status IN ('pending', 'failed', 'partial', 'completed') OR
        (status = 'processing' AND lease_until < now()))
     RETURNING id, kind, storage_key AS "storageKey",
               processing_generation AS generation, demo_fictional AS "demoFictional"`,
    [workspaceId, documentId],
  );
  return result.rows[0] ?? null;
}

// Atomically reserve a PDF page allowance before extraction or embedding.
export async function reserveDocumentPages(db, auth, pages, limit) {
  if (!Number.isSafeInteger(limit) || limit < 1) throw new Error('Invalid PDF page limit.');
  const day = new Date();
  day.setUTCHours(0, 0, 0, 0);
  const result = await db.query(
    `INSERT INTO agentdo.usage_buckets (subject, metric, window_start, consumed)
     SELECT $1, 'pdf_pages', $2, $3::bigint WHERE $3::bigint <= $4::bigint
     ON CONFLICT (subject, metric, window_start)
     DO UPDATE SET consumed = agentdo.usage_buckets.consumed + EXCLUDED.consumed
     WHERE agentdo.usage_buckets.consumed + EXCLUDED.consumed <= $4::bigint
     RETURNING consumed`,
    [`${auth.mode}:${auth.mode === 'demo' ? auth.sessionId : auth.workspaceId}`,
      day, pages, limit],
  );
  return result.rowCount === 1;
}

// Cap application-wide embedding calls before each outbound API request.
export async function reserveEmbeddingCall(db, limit) {
  if (!Number.isSafeInteger(limit) || limit < 1) throw new Error('Invalid embedding limit.');
  const day = new Date();
  day.setUTCHours(0, 0, 0, 0);
  const result = await db.query(
    `INSERT INTO agentdo.usage_buckets (subject, metric, window_start, consumed)
     VALUES ('application', 'ai_daily', $1, 1)
     ON CONFLICT (subject, metric, window_start)
     DO UPDATE SET consumed = agentdo.usage_buckets.consumed + 1
     WHERE agentdo.usage_buckets.consumed < $2 RETURNING consumed`,
    [day, limit],
  );
  return result.rowCount === 1;
}

// Publish a complete replacement index only for the claimed generation.
export async function saveDocumentChunks(db, workspaceId, documentId, generation, details, chunks) {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const document = await client.query(
      `SELECT id FROM agentdo.documents
       WHERE workspace_id = $1 AND id = $2 AND status = 'processing'
         AND processing_generation = $3 FOR UPDATE`,
      [workspaceId, documentId, generation],
    );
    if (!document.rowCount) throw new Error('Document processing claim is no longer valid.');
    await client.query(
      `DELETE FROM agentdo.document_chunks WHERE workspace_id = $1 AND document_id = $2`,
      [workspaceId, documentId],
    );
    for (const chunk of chunks) {
      await client.query(
        `INSERT INTO agentdo.document_chunks
           (workspace_id, document_id, ordinal, page, heading, extraction,
            content, embedding, embedding_model, embedding_dimensions)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8::agentdo.vector, $9, $10)`,
        [workspaceId, documentId, chunk.ordinal, chunk.page, chunk.heading,
          chunk.extraction, chunk.content,
          chunk.embedding ? JSON.stringify(chunk.embedding.values) : null,
          chunk.embedding?.model ?? null, chunk.embedding?.dimensions ?? null],
      );
    }
    await client.query(
      `UPDATE agentdo.documents
       SET status = $4, total_pages = $5, processed_pages = $6,
           skipped_pages = $7, embedding_model = $8, issue = $9, lease_until = NULL
       WHERE workspace_id = $1 AND id = $2 AND processing_generation = $3`,
      [workspaceId, documentId, generation, details.status, details.totalPages,
        details.processedPages, details.skippedPages, details.embeddingModel, details.issue],
    );
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

// Record a safe processing failure without publishing incomplete chunks.
export async function failDocument(db, workspaceId, documentId, generation, status, issue) {
  await db.query(
    `UPDATE agentdo.documents SET status = $4, issue = $5, lease_until = NULL
     WHERE workspace_id = $1 AND id = $2 AND processing_generation = $3
       AND status = 'processing'`,
    [workspaceId, documentId, generation, status, issue],
  );
}

// Block retrieval before removing a document's original object.
export async function markDocumentDeleting(db, workspaceId, documentId) {
  const result = await db.query(
    `UPDATE agentdo.documents SET status = 'deleting', lease_until = NULL
     WHERE workspace_id = $1 AND id = $2
     RETURNING storage_key AS "storageKey"`,
    [workspaceId, documentId],
  );
  return result.rows[0] ?? null;
}

// Cascade chunks and assignments after private storage deletion succeeds.
export async function removeDocumentRow(db, workspaceId, documentId) {
  await db.query(
    `DELETE FROM agentdo.documents
     WHERE workspace_id = $1 AND id = $2 AND status = 'deleting'`,
    [workspaceId, documentId],
  );
}

// Read a private original only through a workspace-owned document row.
export async function findDocumentFile(db, workspaceId, documentId) {
  const result = await db.query(
    `SELECT filename, kind, storage_key AS "storageKey"
     FROM agentdo.documents WHERE workspace_id = $1 AND id = $2
       AND status NOT IN ('uploading', 'deleting')`,
    [workspaceId, documentId],
  );
  return result.rows[0] ?? null;
}

const overviewTerms = new Set([
  'all', 'assign', 'assigned', 'content', 'contents', 'doc', 'docs',
  'document', 'documents', 'everything', 'file', 'files', 'overview',
  'read', 'summarize', 'summary',
]);

const rrfConstant = 60;
const searchLimit = 5;
const candidateLimit = 10;

// Allow wildcard or summary-only queries to inspect leading assigned chunks safely.
function isOverviewQuery(query, terms) {
  const trimmed = String(query ?? '').trim();
  if (!trimmed) return false;
  if (trimmed === '*') return true;
  return terms.length > 0 && terms.every((term) => overviewTerms.has(term));
}

// Merge pgvector similarity and PostgreSQL full-text results with Reciprocal Rank Fusion.
export function fuseHybridChunks(vectorRows, textRows, limit = searchLimit) {
  const scored = new Map();
  const addRankings = (rows, source) => {
    rows.forEach((row, index) => {
      const entry = scored.get(row.id) ?? { row, score: 0, bestRank: index, sources: new Set() };
      entry.score += 1 / (rrfConstant + index + 1);
      entry.bestRank = Math.min(entry.bestRank, index);
      entry.sources.add(source);
      scored.set(row.id, entry);
    });
  };
  addRankings(vectorRows, 'vector');
  addRankings(textRows, 'text');
  return [...scored.values()]
    .sort((left, right) => right.score - left.score || left.bestRank - right.bestRank)
    .slice(0, limit)
    .map(({ row, sources }) => ({
      ...row,
      matchType: sources.size > 1 ? 'hybrid' : [...sources][0],
    }));
}

// Retrieve only chunks still assigned to this agent using hybrid vector + text search.
export async function searchDocumentChunks(db, workspaceId, agentId, query, embedding) {
  const base = `FROM agentdo.document_chunks dc
    JOIN agentdo.documents d ON d.workspace_id = dc.workspace_id AND d.id = dc.document_id
    JOIN agentdo.agent_documents ad ON ad.workspace_id = d.workspace_id
      AND ad.document_id = d.id AND ad.agent_id = $2
    JOIN agentdo.agents a ON a.workspace_id = ad.workspace_id AND a.id = ad.agent_id
    WHERE dc.workspace_id = $1 AND a.document_search
      AND d.status IN ('completed', 'partial')`;
  const columns = `dc.id, dc.document_id AS "documentId", d.filename,
    dc.page, dc.heading, dc.content, d.skipped_pages AS "skippedPages",
    d.demo_fictional AS "demoFictional"`;
  const terms = String(query ?? '').toLowerCase().match(/[\p{L}\p{N}]{3,}/gu)?.slice(0, 12) ?? [];
  const combinedVector =
    "dc.search_vector || to_tsvector('simple', regexp_replace(coalesce(d.filename, ''), '[^[:alnum:]]+', ' ', 'g'))";

  const vectorPromise = embedding
    ? db.query(
        `SELECT ${columns} ${base}
           AND dc.embedding_model = $3 AND dc.embedding_dimensions = $4
           AND dc.embedding IS NOT NULL
         ORDER BY dc.embedding OPERATOR(agentdo.<=>) $5::agentdo.vector LIMIT ${candidateLimit}`,
        [workspaceId, agentId, embedding.model, embedding.dimensions,
          JSON.stringify(embedding.values)],
      )
    : Promise.resolve({ rows: [] });

  const textPromise = terms.length
    ? db.query(
        `SELECT ${columns} ${base}
           AND (${combinedVector}) @@ to_tsquery('simple', $3)
         ORDER BY ts_rank(${combinedVector}, to_tsquery('simple', $3)) DESC,
           d.created_at DESC, dc.ordinal ASC LIMIT ${candidateLimit}`,
        [workspaceId, agentId, terms.join(' | ')],
      )
    : Promise.resolve({ rows: [] });

  const [vectorResult, textResult] = await Promise.all([vectorPromise, textPromise]);
  const fused = fuseHybridChunks(vectorResult.rows, textResult.rows);
  if (fused.length) return fused;

  if (!isOverviewQuery(query, terms)) return [];
  const overview = await db.query(
    `SELECT ${columns} ${base}
     ORDER BY d.created_at DESC, dc.ordinal ASC LIMIT ${searchLimit}`,
    [workspaceId, agentId],
  );
  return overview.rows.map((row) => ({ ...row, matchType: 'overview' }));
}

// Recheck saved chunk IDs before any retrieved text reaches a later model step.
export async function authorizedChunkIds(db, workspaceId, agentId, chunkIds) {
  if (!chunkIds.length) return new Set();
  const result = await db.query(
    `SELECT dc.id FROM agentdo.document_chunks dc
     JOIN agentdo.documents d ON d.workspace_id = dc.workspace_id
       AND d.id = dc.document_id AND d.status IN ('completed', 'partial')
     JOIN agentdo.agent_documents ad ON ad.workspace_id = d.workspace_id
       AND ad.document_id = d.id AND ad.agent_id = $2
     JOIN agentdo.agents a ON a.workspace_id = ad.workspace_id
       AND a.id = ad.agent_id AND a.document_search
     WHERE dc.workspace_id = $1 AND dc.id = ANY($3::uuid[])`,
    [workspaceId, agentId, chunkIds],
  );
  return new Set(result.rows.map((row) => row.id));
}
