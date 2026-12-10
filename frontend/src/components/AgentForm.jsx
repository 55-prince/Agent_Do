import { useState } from 'react';
import Icon from './Icon.jsx';

const permissions = [
  ['gmailRead', 'Read Gmail', 'Search and summarize messages', 'gmail'],
  ['gmailSend', 'Propose email', 'Sending still needs your approval', 'gmail'],
  ['calendarRead', 'Read Calendar', 'See events and free time', 'calendar'],
  ['calendarCreate', 'Propose bookings', 'Creating still needs your approval', 'calendar'],
  ['documentSearch', 'Search documents', 'Only files assigned below', 'documents'],
];

// Keep unsaved agent settings local until the user submits the form.
export default function AgentForm({ agent, documents, error, onCancel, onSave, saving }) {
  const [documentFilter, setDocumentFilter] = useState('');
  const [values, setValues] = useState({
    name: agent?.name ?? '', instructions: agent?.instructions ?? '',
    gmailRead: agent?.gmailRead ?? false, gmailSend: agent?.gmailSend ?? false,
    calendarRead: agent?.calendarRead ?? false, calendarCreate: agent?.calendarCreate ?? false,
    documentSearch: agent?.documentSearch ?? false, documentIds: agent?.documentIds ?? [],
  });

  // Update the one text field or permission changed by the user.
  function handleChange(event) {
    const { name, type, value, checked } = event.target;
    setValues((current) => ({ ...current, [name]: type === 'checkbox' ? checked : value }));
  }

  // Toggle one assigned file while retaining the other selections.
  function toggleDocument(documentId) {
    setValues((current) => ({
      ...current,
      documentIds: current.documentIds.includes(documentId)
        ? current.documentIds.filter((id) => id !== documentId)
        : [...current.documentIds, documentId],
    }));
  }

  // Submit a complete configuration only once per save.
  function handleSubmit(event) {
    event.preventDefault();
    if (!saving) onSave(values);
  }

  return <div className="fixed inset-0 z-40 flex items-center justify-center bg-[#070c12cc] p-4">
    <form role="dialog" aria-modal="true" aria-label={agent ? 'Edit agent' : 'Create agent'}
      onSubmit={handleSubmit} className="panel max-h-[90vh] w-full max-w-[650px] overflow-y-auto p-6 shadow-2xl">
      <div className="mb-6 flex items-start justify-between gap-3">
        <div><p className="eyebrow">Agent settings</p>
          <h2 className="page-title !text-[26px]">{agent ? 'Edit agent' : 'Create an agent'}</h2>
          <p className="small-muted mt-2">Choose exactly what this agent can access.</p></div>
        <button type="button" className="icon-button" aria-label="Close agent form"
          disabled={saving} onClick={onCancel}><Icon name="close" size={18} /></button>
      </div>
      <fieldset disabled={saving} className="space-y-5 disabled:opacity-60">
        <label className="block"><span className="field-label">Agent name</span>
          <input className="field" name="name" value={values.name}
            onChange={handleChange} maxLength={80} required placeholder="e.g. Work Assistant" />
        </label>
        <label className="block"><span className="field-label">Instructions</span>
          <textarea className="field min-h-32" name="instructions" rows={5}
            value={values.instructions} onChange={handleChange} maxLength={8000}
            placeholder="What should this agent help you with?" />
          <span className="field-hint">Describe the job, tone and important boundaries.</span>
        </label>
        <fieldset>
          <legend className="section-heading mb-3">Tool permissions</legend>
          <div className="grid gap-2 sm:grid-cols-2">
            {permissions.map(([name, label, description, icon]) =>
              <label key={name} className="panel-soft flex cursor-pointer items-start gap-3 p-3">
                <input className="mt-1" type="checkbox" name={name}
                  checked={values[name]} onChange={handleChange} />
                <Icon name={icon} size={17} className="mt-0.5 shrink-0 text-[#85dce2]" />
                <span><span className="block text-xs font-semibold">{label}</span>
                  <span className="small-muted">{description}</span></span>
              </label>)}
          </div>
        </fieldset>
        {values.documentSearch && <fieldset className="panel-soft p-4">
          <legend className="section-heading px-1">Assigned documents</legend>
          <p className="small-muted mb-3">New uploads stay unavailable until you select them here.</p>
          <input type="search" className="field" value={documentFilter}
            onChange={(event) => setDocumentFilter(event.target.value)} placeholder="Search documents" />
          <div className="my-3 flex gap-4">
            <button type="button" className="text-xs text-[#82dee3] underline"
              onClick={() => setValues((current) => ({ ...current,
                documentIds: documents.map((document) => document.id) }))}>Select all</button>
            <button type="button" className="text-xs text-[#82dee3] underline"
              onClick={() => setValues((current) => ({ ...current, documentIds: [] }))}>Deselect all</button>
          </div>
          {documents.length === 0 && <p className="small-muted">No documents available. Upload one first.</p>}
          <div className="max-h-44 space-y-1 overflow-auto">
            {documents.filter((document) => document.filename.toLowerCase()
              .includes(documentFilter.toLowerCase())).map((document) =>
                <label key={document.id} className="flex cursor-pointer items-center gap-2 rounded-lg p-2 hover:bg-[#2d3640]">
                  <input type="checkbox" checked={values.documentIds.includes(document.id)}
                    onChange={() => toggleDocument(document.id)} />
                  <Icon name="documents" size={16} className="text-[#8adbe2]" />
                  <span className="min-w-0 truncate text-xs">{document.filename}</span>
                  <span className="small-muted ml-auto">{document.status}</span>
                </label>)}
          </div>
        </fieldset>}
        <p className="small-muted">Sending email and creating events always need your approval. Document search uses only the files you assign.</p>
        {error && <p role="alert" className="notice notice--error">{error}</p>}
        <div className="flex flex-wrap justify-end gap-2 border-t border-[#39434c] pt-4">
          <button type="button" className="button" onClick={onCancel}>Cancel</button>
          <button type="submit" className="button button--primary">{saving ? 'Saving…' : 'Save agent'}</button>
        </div>
      </fieldset>
    </form>
  </div>;
}
