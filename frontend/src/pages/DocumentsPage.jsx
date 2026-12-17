import { useEffect, useRef, useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import Icon from '../components/Icon.jsx';
import StatusBadge from '../components/StatusBadge.jsx';
import { loadAgents } from '../store/slices/agentsSlice.js';
import { changeDocument, loadDocuments } from '../store/slices/documentsSlice.js';

// Manage private originals and show their actual processing state.
export default function DocumentsPage() {
  const dispatch = useDispatch();
  const { items, status, error, saveStatus, saveError } = useSelector((state) => state.documents);
  const [file, setFile] = useState(null);
  const [search, setSearch] = useState('');
  const [dragging, setDragging] = useState(false);
  const [notice, setNotice] = useState(null);
  const [fileError, setFileError] = useState(null);
  const inputRef = useRef(null);
  const busy = saveStatus === 'loading';
  const visible = items.filter((document) => document.filename.toLowerCase()
    .includes(search.toLowerCase()));

  useEffect(() => { dispatch(loadDocuments()); }, [dispatch]);

  // Accept only the two formats supported by the current upload API.
  function chooseFile(candidate) {
    if (!candidate) return;
    if (!/\.(pdf|md|markdown)$/i.test(candidate.name)) {
      setFileError('Choose a PDF or Markdown file.');
      return;
    }
    setFile(candidate);
    setFileError(null);
  }

  // Apply an upload, retry or confirmed deletion through the existing thunk.
  async function change(action, id) {
    if (busy || (action === 'upload' && !file)) return;
    if (action === 'delete' && !window.confirm('Delete this document and its search index?')) return;
    setNotice(null);
    const result = await dispatch(changeDocument({ action, id, file }));
    if (changeDocument.fulfilled.match(result)) {
      setNotice(action === 'delete' ? 'Document deleted.' : action === 'upload'
        ? 'Document uploaded.' : 'Document index updated.');
      if (action === 'upload') { setFile(null); if (inputRef.current) inputRef.current.value = ''; }
      if (action === 'delete') dispatch(loadAgents());
    }
  }

  return <section className="space-y-7">
    <div><p className="eyebrow">Knowledge base</p>
      <h1 className="page-title">Documents</h1>
      <p className="page-subtitle">Upload PDFs or Markdown files. Every file stays private until you assign it to an agent.</p>
    </div>
    <div className={`panel p-6 text-center transition-colors ${dragging ? 'border-[#77dbe1] bg-[#263d43]' : 'border-dashed border-[#4b6068]'}`}
      onDragOver={(event) => { event.preventDefault(); setDragging(true); }}
      onDragLeave={() => setDragging(false)}
      onDrop={(event) => { event.preventDefault(); setDragging(false); chooseFile(event.dataTransfer.files[0]); }}>
      <span className="mx-auto mb-3 grid h-12 w-12 place-items-center rounded-xl border border-[#47717a] bg-[#284049] text-[#8ce4e8]"><Icon name="upload" size={23} /></span>
      <h2 className="section-heading">Drop a file here, or browse</h2>
      <p className="small-muted mt-1">PDF and Markdown only. Scanned pages without readable text may be skipped.</p>
      <input ref={inputRef} type="file" accept=".pdf,.md,.markdown,application/pdf,text/markdown"
        aria-label="Choose document" className="field mt-4 max-w-md" disabled={busy}
        onChange={(event) => chooseFile(event.target.files?.[0])} />
      {file && <p className="small-muted mt-2">Selected: {file.name}</p>}
      <button type="button" className="button button--primary mt-4" disabled={!file || busy}
        onClick={() => change('upload')}><Icon name="upload" size={16} />
        {busy ? 'Working…' : 'Upload document'}</button>
    </div>
    {fileError && <p role="alert" className="notice notice--error">{fileError}</p>}
    {saveError && <p role="alert" className="notice notice--error">{saveError}</p>}
    {notice && <p role="status" className="notice">{notice}</p>}
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><h2 className="section-heading">Your library</h2>
        <p className="small-muted mt-1">{items.length} document{items.length === 1 ? '' : 's'}</p></div>
      <label className="relative block w-full sm:w-64">
        <span className="sr-only">Search documents</span>
        <Icon name="search" size={17} className="pointer-events-none absolute top-3 left-3 text-[#8395a0]" />
        <input className="field pl-10" type="search" value={search}
          onChange={(event) => setSearch(event.target.value)} placeholder="Search library" />
      </label>
    </div>
    {status === 'loading' && <p className="muted">Loading documents…</p>}
    {status === 'error' && <p role="alert" className="notice notice--error">{error}{' '}
      <button className="underline" onClick={() => dispatch(loadDocuments())}>Retry</button></p>}
    {status === 'ready' && items.length === 0 && <div className="panel p-9 text-center">
      <Icon name="documents" size={29} className="mx-auto mb-3 text-[#82dbe1]" />
      <h3 className="section-heading">Your library is ready</h3>
      <p className="small-muted mt-1">Upload a file to make it available for agent assignment.</p>
    </div>}
    {status === 'ready' && items.length > 0 && visible.length === 0 &&
      <p className="small-muted">No documents match “{search}”.</p>}
    <ul className="space-y-3">
      {visible.map((document) => <li key={document.id} className="panel p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 items-start gap-3">
            <span className="feature-card__icon mb-0 shrink-0"><Icon name="documents" size={18} /></span>
            <div className="min-w-0"><h3 className="section-heading break-all">{document.filename}</h3>
              <p className="small-muted mt-1">{Math.ceil(document.sizeBytes / 1024)} KB · Uploaded {new Date(document.createdAt).toLocaleDateString()}</p></div>
          </div>
          <StatusBadge status={document.status} />
        </div>
        {document.kind === 'pdf' && <p className="small-muted mt-4">
          {document.processedPages}/{document.totalPages} pages processed · {document.ocrPages} OCR pages ·
          Unreadable pages: {document.skippedPages.join(', ') || 'none'}
        </p>}
        <p className="small-muted mt-2">
          Search index: {document.embeddingModel
            ? `Hybrid RAG (Vector: ${document.embeddingModel} + PostgreSQL full-text)`
            : 'Text search only (PostgreSQL full-text)'}
        </p>
        <p className="small-muted mt-1">Assigned to: {document.agentNames.join(', ') || 'No agents'}</p>
        {document.issue && <p role="status" className="notice notice--warning mt-3">{document.issue}</p>}
        <div className="divider mt-4 flex flex-wrap gap-2 pt-3">
          {document.status !== 'deleting' && <a className="button button--ghost" href={`/api/documents/${document.id}/file`}
            target="_blank" rel="noopener noreferrer"><Icon name="external" size={15} />Open</a>}
          {(['failed', 'partial', 'pending', 'processing'].includes(document.status) ||
            (document.status === 'completed' && !document.embeddingModel)) &&
            <button type="button" className="button button--ghost" disabled={busy}
              onClick={() => change('retry', document.id)}><Icon name="refresh" size={15} />
              {document.status === 'completed' && !document.embeddingModel ? 'Enable vector index' : 'Retry'}
            </button>}
          <button type="button" className="button button--danger ml-auto" disabled={busy}
            onClick={() => change('delete', document.id)}><Icon name="trash" size={15} />Delete</button>
        </div>
      </li>)}
    </ul>
  </section>;
}
