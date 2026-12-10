import { useEffect, useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { useNavigate } from 'react-router';
import AgentForm from '../components/AgentForm.jsx';
import BrandOrb from '../components/BrandOrb.jsx';
import Icon from '../components/Icon.jsx';
import { clearSaveError, loadAgents, saveAgent } from '../store/slices/agentsSlice.js';
import { startChat } from '../store/slices/chatsSlice.js';
import { loadDocuments } from '../store/slices/documentsSlice.js';

// Present saved agents and their permissions without changing backend authorization.
export default function AgentsPage() {
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const { items, loadStatus, loadError, saveStatus, saveError } =
    useSelector((state) => state.agents);
  const documents = useSelector((state) => state.documents.items);
  const chatStarting = useSelector((state) => Boolean(state.chats.startRequestId));
  const [formAgent, setFormAgent] = useState(undefined);
  const [notice, setNotice] = useState(null);
  const [chatError, setChatError] = useState(null);
  const saving = saveStatus === 'loading';

  useEffect(() => { dispatch(loadAgents()); dispatch(loadDocuments()); }, [dispatch]);

  // Open a fresh create or edit form with old save feedback cleared.
  function openForm(agent) {
    dispatch(clearSaveError());
    setNotice(null);
    setFormAgent(agent);
  }

  // Keep the form open on a rejected save and show success after persistence.
  async function handleSave(values) {
    const editing = Boolean(formAgent?.id);
    const result = await dispatch(saveAgent({ id: formAgent?.id, values }));
    if (saveAgent.fulfilled.match(result)) {
      setFormAgent(undefined);
      setNotice(editing ? 'Agent updated.' : 'Agent created.');
    }
  }

  // Create a conversation fixed to the selected saved agent.
  async function beginChat(agentId) {
    if (chatStarting) return;
    setChatError(null);
    const result = await dispatch(startChat(agentId));
    if (startChat.fulfilled.match(result)) navigate('/chats');
    else setChatError(result.error?.message ?? 'Could not start a chat.');
  }

  return <section className="space-y-7">
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div><p className="eyebrow">Your workspace</p>
        <h1 className="page-title">My agents</h1>
        <p className="page-subtitle">Give each assistant a purpose and only the tools and documents it needs.</p></div>
      <button type="button" className="button button--primary" disabled={saving || loadStatus !== 'ready'}
        onClick={() => openForm(null)}><Icon name="plus" size={17} />Create agent</button>
    </div>
    {(loadStatus === 'idle' || loadStatus === 'loading') && <p className="muted">Loading agents…</p>}
    {loadStatus === 'error' && <p role="alert" className="notice notice--error">{loadError}{' '}
      <button className="underline" onClick={() => dispatch(loadAgents())}>Retry</button></p>}
    {notice && <p role="status" className="notice">{notice}</p>}
    {chatError && <p role="alert" className="notice notice--error">{chatError}</p>}
    {loadStatus === 'ready' && items.length === 0 && <div className="panel p-10 text-center">
      <BrandOrb size="hero" />
      <h2 className="section-heading mt-6">Your first agent starts here</h2>
      <p className="page-subtitle mx-auto">Choose a name, instructions and the tools it can use.</p>
      <button className="button button--primary mt-5" onClick={() => openForm(null)}>Create agent</button>
    </div>}
    {loadStatus === 'ready' && <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
      {items.map((agent) => {
        const enabled = [
          agent.gmailRead && ['gmail', 'Gmail read'], agent.gmailSend && ['gmail', 'Email approval'],
          agent.calendarRead && ['calendar', 'Calendar read'], agent.calendarCreate && ['calendar', 'Booking approval'],
          agent.documentSearch && ['documents', 'Documents'],
        ].filter(Boolean);
        const assigned = documents.filter((document) => agent.documentIds?.includes(document.id));
        return <article className="panel flex flex-col p-5" key={agent.id}>
          <div className="flex items-start justify-between gap-3">
            <BrandOrb />
            <button className="icon-button" type="button" aria-label={`Edit ${agent.name}`}
              disabled={saving} onClick={() => openForm(agent)}><Icon name="edit" size={17} /></button>
          </div>
          <h2 className="mt-5 text-lg font-semibold tracking-tight">{agent.name}</h2>
          <p className="small-muted mt-2 line-clamp-3 min-h-12">{agent.instructions || 'Ready for your instructions.'}</p>
          <div className="divider my-4" />
          <p className="eyebrow mb-2">Enabled tools</p>
          <div className="flex min-h-12 flex-wrap items-start gap-1.5">
            {enabled.length ? enabled.map(([icon, label], index) => <span key={`${label}-${index}`}
              className="inline-flex items-center gap-1 rounded-lg border border-[#43525b] bg-[#29343d] px-2 py-1 text-[10px] text-[#b7d7db]">
              <Icon name={icon} size={13} />{label}</span>)
              : <span className="small-muted">No tools enabled</span>}
          </div>
          <p className="small-muted mt-4">{assigned.length} assigned document{assigned.length === 1 ? '' : 's'}
            {assigned.length > 0 && ` · ${assigned.map((document) => document.filename).join(', ')}`}</p>
          <button type="button" className="button button--primary mt-5 w-full"
            disabled={chatStarting} onClick={() => beginChat(agent.id)}>
            Start chat <Icon name="arrow" size={16} />
          </button>
        </article>;
      })}
    </div>}
    {formAgent !== undefined && <AgentForm key={formAgent?.id ?? 'new'}
      agent={formAgent} documents={documents.filter((document) => document.status !== 'deleting')}
      error={saveError} saving={saving} onSave={handleSave}
      onCancel={() => setFormAgent(undefined)} />}
  </section>;
}
