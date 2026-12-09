import { randomUUID } from 'node:crypto';
import pgvector from 'pgvector';
import type { Config, DataClass } from '../config.js';
import type { Database, Queryable } from '../db/database.js';
import type { Session } from '../auth/sessions.js';
import type { AI } from '../ai/providers.js';
import { fictionalInput } from '../ai/providers.js';
import { HttpError } from '../errors.js';
import { sampleDocuments } from '../../../fixtures/demo/scenarios.js';
import { reserve } from '../usage/usage.js';
import { extractPdf, markdownChunks, pdfPages } from './extract.js';
import type { Storage } from './storage.js';
import type { Citation } from '../../../shared/contracts/index.js';
import { checkPermission, getAgent } from '../agents/agents.js';

type DocumentRow = { id: string; workspace_id: string; filename: string; kind: 'pdf' | 'markdown'; storage_key: string | null;
  seed_key: string | null; status: string; processing_generation: number; total_pages: number; demo_fictional: boolean;
  embedding_model: string | null; workspace_mode?: 'live'|'demo' };
type Result = Citation & { content: string; fictional: boolean };

export function documentService(db: Database, config: Config, storage: Storage, ai: AI) {
  async function list(workspace: string) {
    return (await db.query(`SELECT d.id,d.filename,d.kind,d.size_bytes,d.status,d.total_pages,d.processed_pages,d.ocr_pages,d.skipped_pages,d.created_at,d.issue,
      coalesce((SELECT jsonb_agg(jsonb_build_object('id',a.id,'name',a.name)) FROM agent_documents ad JOIN agents a
        ON a.workspace_id=ad.workspace_id AND a.id=ad.agent_id WHERE ad.workspace_id=d.workspace_id AND ad.document_id=d.id),'[]'::jsonb) AS agents
      FROM documents d WHERE d.workspace_id=$1 AND d.status NOT IN ('deleting','uploading') ORDER BY d.created_at DESC`, [workspace])).rows;
  }

  async function get(tx: Queryable, workspace: string, id: string, lock = false) {
    const result=await tx.query<DocumentRow>(`SELECT * FROM documents WHERE workspace_id=$1 AND id=$2 AND status<>'deleting' ${lock?'FOR UPDATE':''}`,[workspace,id]);
    if (!result.rows[0]) throw new HttpError(404,'Document not found.');
    return result.rows[0];
  }

  async function upload(session: Session, file: Express.Multer.File, fictional: boolean) {
    const filename=file.originalname.replace(/[/\\\u0000-\u001f]/g,'_').trim().slice(0,180);
    const kind=filename.toLowerCase().endsWith('.pdf') ? 'pdf' : filename.toLowerCase().endsWith('.md') || filename.toLowerCase().endsWith('.markdown') ? 'markdown' : null;
    if (!kind) throw new HttpError(415,'Upload a PDF or Markdown file.');
    const limit=kind === 'pdf'?config.limits[session.mode].bytes:config.docs.markdownBytes;
    if (file.size>limit || file.size===0) throw new HttpError(413,'The file is empty or exceeds the upload limit.');
    let text='';
    if (kind === 'pdf' && !file.buffer.subarray(0,5).equals(Buffer.from('%PDF-'))) throw new HttpError(415,'The upload is not a valid PDF.');
    if (kind === 'markdown') {
      try { text=new TextDecoder('utf-8',{fatal:true}).decode(file.buffer); }
      catch { throw new HttpError(415,'Upload UTF-8 encoded Markdown.'); }
      if (!text.trim() || text.includes('\u0000')) throw new HttpError(415,'The Markdown file has no valid text.');
    }
    const count=kind === 'pdf'?await pdfPages(file.buffer):0;
    const id=randomUUID(), key=`${session.workspaceId}/${id}/${kind==='pdf'?'source.pdf':'source.md'}`;
    await db.transaction(async tx=>{
      if (count) await reserve(tx,`document:${id}:1`,[{subject:session.workspaceId,metric:'pdf_pages',count,limit:config.limits[session.mode].pages}]);
      const active=await tx.query('SELECT 1 FROM workspaces WHERE id=$1 AND retired_at IS NULL FOR UPDATE',[session.workspaceId]);
      if (!active.rowCount) throw new HttpError(409,'The workspace was reset.');
      await tx.query(`INSERT INTO documents(id,workspace_id,filename,kind,size_bytes,storage_key,status,total_pages,demo_fictional,lease_until)
       VALUES($1,$2,$3,$4,$5,$6,'uploading',$7,$8,now()+interval '2 minutes')`,[id,session.workspaceId,filename,kind,file.size,key,count,session.mode==='demo'&&fictional]);
    });
    try { await storage.put(key,file.buffer,kind==='pdf'?'application/pdf':'text/markdown'); }
    catch (error) {
      await db.query(`UPDATE documents SET status='deleting',lease_until=NULL WHERE workspace_id=$1 AND id=$2 AND status='uploading'`,[session.workspaceId,id]);
      throw error;
    }
    await db.query(`UPDATE documents SET status='pending',lease_until=NULL WHERE workspace_id=$1 AND id=$2 AND status='uploading'`,[session.workspaceId,id]);
    return {id,status:'pending'};
  }

  async function preview(session: Session,id: string,agentId?: string) {
    const row=await get(db,session.workspaceId,id);
    if (agentId) {
      const agent=await getAgent(db,session.workspaceId,agentId);
      checkPermission(agent,'documentSearch');
      if (!agent.documentIds.includes(id)) throw new HttpError(404,'Document not found.');
    }
    const fixture=sampleDocuments.find(sample=>sample.key===row.seed_key);
    if (!fixture && !row.storage_key) throw new HttpError(404,'Original file is unavailable.');
    return {row,bytes:fixture?Buffer.from(fixture.content):await storage.get(row.storage_key!)};
  }

  async function remove(session: Session,id: string) {
    await db.transaction(async tx=>{
      await tx.query('SELECT 1 FROM workspaces WHERE id=$1 FOR UPDATE',[session.workspaceId]);
      await get(tx,session.workspaceId,id,true);
      await tx.query(`UPDATE documents SET status='deleting',lease_until=NULL,processing_generation=processing_generation+1 WHERE workspace_id=$1 AND id=$2`,[session.workspaceId,id]);
      await tx.query('DELETE FROM agent_documents WHERE workspace_id=$1 AND document_id=$2',[session.workspaceId,id]);
      await tx.query('DELETE FROM document_chunks WHERE workspace_id=$1 AND document_id=$2',[session.workspaceId,id]);
      await tx.query('UPDATE workspaces SET policy_version=policy_version+1 WHERE id=$1',[session.workspaceId]);
    });
  }

  async function retry(session: Session,id: string) {
    await db.transaction(async tx=>{
      const row=await get(tx,session.workspaceId,id,true);
      if (!['partial','failed','completed'].includes(row.status)) throw new HttpError(409,'This document is already queued or processing.');
      if (row.total_pages) await reserve(tx,`document:${id}:${row.processing_generation+1}`,[{subject:session.workspaceId,metric:'pdf_pages',count:row.total_pages,limit:config.limits[session.mode].pages}]);
      await tx.query(`UPDATE documents SET status='pending',processing_generation=processing_generation+1,issue=NULL WHERE workspace_id=$1 AND id=$2`,[session.workspaceId,id]);
    });
  }

  async function processOne() {
    const claim=await db.query<DocumentRow>(`WITH next AS (
      SELECT d.id,w.mode FROM documents d JOIN workspaces w ON w.id=d.workspace_id
      WHERE w.retired_at IS NULL AND (d.status='pending' OR (d.status='processing' AND d.lease_until<now()))
      ORDER BY d.created_at LIMIT 1 FOR UPDATE OF d SKIP LOCKED)
      UPDATE documents d SET status='processing',lease_until=now()+interval '15 minutes',
       processing_generation=d.processing_generation+CASE WHEN d.status='processing' THEN 1 ELSE 0 END
      FROM next WHERE d.id=next.id RETURNING d.*,next.mode AS workspace_mode`);
    const row=claim.rows[0];
    if (!row) return false;
    const heartbeat=setInterval(()=>{void db.query(`UPDATE documents SET lease_until=now()+interval '15 minutes' WHERE id=$1 AND workspace_id=$2 AND status='processing' AND processing_generation=$3`,[row.id,row.workspace_id,row.processing_generation]).catch(()=>undefined);},60000);
    try {
      const sample=sampleDocuments.find(item=>item.key===row.seed_key);
      const bytes=sample?Buffer.from(sample.content):await storage.get(row.storage_key!);
      const output=row.kind==='pdf'?await extractPdf(bytes,config):{chunks:markdownChunks(bytes.toString('utf8')),total:0,processed:0,ocr:0,skipped:[]};
      const content=output.chunks.map(chunk=>chunk.content).join('\n');
      const dataClass=row.workspace_mode==='demo'?fictionalInput(row.demo_fictional,content):'private';
      const embeddings: Array<number[]|null>=[];
      let canEmbed=true;
      for (const chunk of output.chunks) {
        const vector=canEmbed?await ai.embed(chunk.content,dataClass,'RETRIEVAL_DOCUMENT'):null;
        if (!vector) canEmbed=false;
        embeddings.push(vector);
      }
      await db.transaction(async tx=>{
        const live=await tx.query(`SELECT 1 FROM documents d JOIN workspaces w ON w.id=d.workspace_id WHERE d.id=$1 AND d.workspace_id=$2
          AND d.status='processing' AND d.processing_generation=$3 AND w.retired_at IS NULL FOR UPDATE OF d`,[row.id,row.workspace_id,row.processing_generation]);
        if (!live.rowCount) return;
        await tx.query('DELETE FROM document_chunks WHERE workspace_id=$1 AND document_id=$2',[row.workspace_id,row.id]);
        for (const [index,chunk] of output.chunks.entries()) {
          const vector=embeddings[index];
          await tx.query(`INSERT INTO document_chunks(workspace_id,document_id,ordinal,page,heading,extraction,low_confidence,content,embedding,embedding_model,embedding_dimensions)
            VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9::vector,$10,$11)`,[row.workspace_id,row.id,index,chunk.page,chunk.heading,chunk.extraction,chunk.lowConfidence,chunk.content,
            vector?pgvector.toSql(vector):null,vector?config.ai.embedding.model:null,vector?.length??null]);
        }
        const status=!output.chunks.length?'failed':output.skipped.length||!canEmbed?'partial':'completed';
        const issue=!output.chunks.length?'No readable content was found.':[
          output.skipped.length?'Some pages could not be read.':'',!canEmbed?'Full-text search is available while embeddings are unavailable.':'',
        ].filter(Boolean).join(' ')||null;
        await tx.query(`UPDATE documents SET status=$3,issue=$4,total_pages=$5,processed_pages=$6,ocr_pages=$7,skipped_pages=$8,
          embedding_model=$9,lease_until=NULL,demo_fictional=$10 WHERE workspace_id=$1 AND id=$2`,[row.workspace_id,row.id,status,issue,output.total,output.processed,output.ocr,output.skipped,
          embeddings.some(Boolean)?config.ai.embedding.model:null,dataClass==='fictional']);
      });
    } catch {
      await db.query(`UPDATE documents SET status='failed',issue='Document processing failed. You can retry.',lease_until=NULL
        WHERE workspace_id=$1 AND id=$2 AND status='processing' AND processing_generation=$3`,[row.workspace_id,row.id,row.processing_generation]);
    } finally { clearInterval(heartbeat); }
    return true;
  }

  async function cleanOne() {
    const result=await db.query<{id:string;workspace_id:string;storage_key:string|null}>(`WITH next AS (
      SELECT d.id FROM documents d JOIN workspaces w ON w.id=d.workspace_id WHERE
        (d.status='deleting' OR (d.status='uploading' AND d.lease_until<now()) OR w.retired_at IS NOT NULL)
        AND (d.status='uploading' OR d.lease_until IS NULL OR d.lease_until<now()) LIMIT 1 FOR UPDATE OF d SKIP LOCKED)
      UPDATE documents d SET status='deleting',lease_until=now()+interval '2 minutes' FROM next WHERE d.id=next.id RETURNING d.id,d.workspace_id,d.storage_key`);
    const row=result.rows[0];
    if (!row) return false;
    if (row.storage_key) await storage.remove(row.storage_key);
    await db.query(`DELETE FROM documents WHERE workspace_id=$1 AND id=$2 AND status='deleting'`,[row.workspace_id,row.id]);
    return true;
  }

  async function search(session: Session,agentId: string,query: string,dataClass: DataClass) {
    const agent=await getAgent(db,session.workspaceId,agentId);
    checkPermission(agent,'documentSearch');
    if (!agent.documentIds.length) return {results:[],notice:'This agent has no documents assigned.'};
    const base=`SELECT c.id,c.document_id AS "documentId",d.filename AS "documentName",c.page,c.heading,c.content,c.low_confidence AS "lowConfidence",d.demo_fictional AS fictional
      FROM document_chunks c JOIN documents d ON d.workspace_id=c.workspace_id AND d.id=c.document_id
      JOIN agent_documents ad ON ad.workspace_id=c.workspace_id AND ad.document_id=c.document_id
      JOIN agents a ON a.workspace_id=ad.workspace_id AND a.id=ad.agent_id
      JOIN workspaces w ON w.id=c.workspace_id
      WHERE c.workspace_id=$1 AND a.id=$2 AND a.document_search AND w.retired_at IS NULL AND d.status IN ('completed','partial')`;
    const vector=await ai.embed(query,dataClass,'RETRIEVAL_QUERY');
    const semantic=vector?await db.query<Result>(`${base} AND c.embedding_model=$3 AND c.embedding_dimensions=$4 ORDER BY c.embedding <=> $5::vector LIMIT 6`,
      [session.workspaceId,agentId,config.ai.embedding.model,vector.length,pgvector.toSql(vector)]):null;
    const lexical=await db.query<Result>(`${base} AND c.search_vector @@ websearch_to_tsquery('simple',$3)
      ORDER BY ts_rank(c.search_vector,websearch_to_tsquery('simple',$3)) DESC LIMIT 6`,[session.workspaceId,agentId,query]);
    let matches=[...new Map([...(semantic?.rows??[]),...lexical.rows].map(row=>[row.id,row])).values()].slice(0,6);
    if (!matches.length && !vector) {
      const terms = query.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [];
      const keywords=terms.filter(word=>!['what','where','when','does','with','from','about','and','the','can','please'].includes(word)).slice(0,8);
      if (keywords.length) matches=(await db.query<Result>(`${base} AND c.search_vector @@ to_tsquery('simple',$3)
        ORDER BY ts_rank(c.search_vector,to_tsquery('simple',$3)) DESC LIMIT 6`,[session.workspaceId,agentId,keywords.join(' | ')])).rows;
    }
    return {results:matches,notice:!matches.length?'No assigned passages matched the search.':undefined};
  }
  return {list,upload,preview,remove,retry,processOne,cleanOne,search};
}

export type Documents = ReturnType<typeof documentService>;
