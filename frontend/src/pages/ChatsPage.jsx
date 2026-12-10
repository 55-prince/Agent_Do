import { useEffect, useRef, useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { Link, useNavigate, useSearchParams } from 'react-router';
import ApprovalCard from '../components/ApprovalCard.jsx';
import BrandOrb from '../components/BrandOrb.jsx';
import ChatComposer from '../components/ChatComposer.jsx';
import Icon from '../components/Icon.jsx';
import MarkdownMessage from '../components/MarkdownMessage.jsx';
import { decideAction, fetchActions } from '../services/actions.js';
import { getDemoPrompts } from '../services/demo.js';
import { loadAgents } from '../store/slices/agentsSlice.js';
import { openChat, sendMessage, startChat, stopActiveGeneration } from '../store/slices/chatsSlice.js';
import { buildTranscriptTimeline } from '../utils/chatUi.js';

const features = [
  { title: 'Gmail Assistant', icon: 'gmail', description: 'Find threads and prepare replies.', prompt: 0 },
  { title: 'Calendar Planner', icon: 'calendar', description: 'Check time and propose meetings.', prompt: 1 },
  { title: 'Document Intelligence', icon: 'documents', description: 'Answer from your assigned files.', prompt: 2 },
  { title: 'Smart Workflows', icon: 'workflow', description: 'Coordinate your enabled tools.', prompt: 0 },
];

const livePrompts = [
  'Find the most relevant email about my current project.',
  'Check my calendar availability for tomorrow afternoon.',
  'Summarize the documents assigned to this agent with citations.',
];

// Show one fixed-agent chat, its saved history, and any approval cards.
export default function ChatsPage() {
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const agents = useSelector((state) => state.agents.items);
  const chats = useSelector((state) => state.chats);
  const csrfToken = useSelector((state) => state.auth.csrfToken);
  const mode = useSelector((state) => state.auth.mode);
  const [demoPrompts, setDemoPrompts] = useState([]);
  const [agentId, setAgentId] = useState('');
  const [draft, setDraft] = useState('');
  const [actions, setActions] = useState([]);
  const [actionError, setActionError] = useState(null);
  const [busyActionId, setBusyActionId] = useState(null);
  const [stopRequested, setStopRequested] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const transcript = useRef(null);
  const followLatest = useRef(true);
  const composer = useRef(null);
  const currentChat = useRef(null);
  const newView = searchParams.get('new') === '1' || !chats.active;
  const activeAgent = newView ? null : agents.find((agent) => agent.id === chats.active?.agentId);
  currentChat.current = { id: chats.active?.id, csrfToken };

  useEffect(() => { dispatch(loadAgents()); }, [dispatch]);

  useEffect(() => {
    if (!agentId && agents.length) setAgentId(agents[0].id);
  }, [agentId, agents]);

  useEffect(() => {
    if (mode !== 'demo') return undefined;
    let active = true;
    getDemoPrompts().then((prompts) => { if (active) setDemoPrompts(prompts); });
    return () => { active = false; };
  }, [mode]);

  useEffect(() => {
    const id = searchParams.get('chat');
    if (id && id !== chats.active?.id && chats.sendStatus !== 'loading') dispatch(openChat(id));
  }, [searchParams, chats.active?.id, chats.sendStatus, dispatch]);

  useEffect(() => {
    const chatId = chats.active?.id;
    let cancelled = false;
    if (!chatId || !csrfToken) {
      setActions([]);
      setActionError(null);
      return undefined;
    }
    const loadActions = async (attempt = 0) => {
      try {
        const items = await fetchActions(chatId);
        if (!cancelled) {
          setActions(items);
          setActionError(null);
        }
      } catch {
        if (cancelled) return;
        if (attempt === 0) {
          setTimeout(() => { if (!cancelled) void loadActions(1); }, 400);
          return;
        }
        setActionError('Could not load approval cards.');
      }
    };
    void loadActions();
    return () => { cancelled = true; };
  }, [chats.active?.id, chats.messages.length, chats.sendStatus, csrfToken]);

  useEffect(() => {
    if (!actions.some((action) => action.status === 'executing') || !csrfToken) return undefined;
    const chatId = chats.active?.id;
    let active = true;
    const timer = setInterval(async () => {
      try {
        for (const action of actions.filter((item) => item.status === 'executing')) {
          await decideAction(action.id, 'recover', csrfToken);
        }
        const updated = await fetchActions(chatId);
        if (active && currentChat.current.id === chatId &&
            currentChat.current.csrfToken === csrfToken) setActions(updated);
      } catch {
        if (active) setActionError('Could not refresh action status.');
      }
    }, 5000);
    return () => { active = false; clearInterval(timer); };
  }, [actions, chats.active?.id, csrfToken]);

  useEffect(() => { followLatest.current = true; }, [chats.active?.id]);

  useEffect(() => {
    if (followLatest.current && transcript.current) {
      transcript.current.scrollTop = transcript.current.scrollHeight;
    }
  }, [chats.messages, chats.partial, actions]);

  // Stop following new output when the user scrolls up to read earlier messages.
  function handleTranscriptScroll(event) {
    const element = event.currentTarget;
    followLatest.current = element.scrollHeight - element.scrollTop - element.clientHeight < 100;
  }

  // Apply one decision and reload the exact saved action and dependent cards.
  async function handleAction(actionId, decision) {
    if (busyActionId || !csrfToken) return;
    const chatId = chats.active?.id;
    setBusyActionId(actionId);
    setActionError(null);
    try {
      await decideAction(actionId, decision, csrfToken);
      const updated = await fetchActions(chatId);
      if (currentChat.current.id === chatId &&
          currentChat.current.csrfToken === csrfToken) setActions(updated);
    } catch (error) {
      if (currentChat.current.id === chatId &&
          currentChat.current.csrfToken === csrfToken) {
        setActionError(error.message);
        const updated = await fetchActions(chatId).catch(() => actions);
        if (currentChat.current.id === chatId &&
            currentChat.current.csrfToken === csrfToken) setActions(updated);
      }
    } finally {
      setBusyActionId(null);
    }
  }

  // Start a new fixed-agent chat when needed, then use the existing SSE send action.
  async function submitMessage(event) {
    event.preventDefault();
    const content = draft.trim();
    if (!content || submitting || chats.sendStatus === 'loading' || chats.startRequestId ||
        (newView && !agentId)) return;
    setSubmitting(true);
    setDraft('');
    if (newView) {
      const started = await dispatch(startChat(agentId));
      if (!startChat.fulfilled.match(started)) {
        setDraft(content);
        setSubmitting(false);
        return;
      }
      navigate('/chats', { replace: true });
    }
    setStopRequested(false);
    followLatest.current = true;
    const request = dispatch(sendMessage(content));
    const result = await request;
    setStopRequested(false);
    const stopped = result.meta?.aborted || result.error?.message === 'Generation stopped.';
    if (!sendMessage.fulfilled.match(result) && !stopped) {
      setDraft((current) => current || content);
    }
    setSubmitting(false);
  }

  // Cancel the current stream once and show that the stop request is underway.
  function stopGeneration() {
    if (stopRequested) return;
    setStopRequested(true);
    stopActiveGeneration();
  }

  // Put a supported example into the composer without making an AI request.
  function choosePrompt(index) {
    setDraft(mode === 'demo' ? demoPrompts[index] ?? '' : livePrompts[index] ?? livePrompts[0]);
    composer.current?.querySelector('textarea')?.focus();
  }

  const renderActionCard = (action) => (
    <div className="mx-auto mb-5 max-w-[760px]" key={action.id}>
      <ApprovalCard action={action} busy={Boolean(busyActionId)}
        mode={mode} onDecision={handleAction} />
    </div>
  );

  const timeline = newView
    ? null
    : buildTranscriptTimeline(chats.messages, actions, chats.active?.id);

  return <section ref={composer}>
    {chats.error && <p role="alert" className="notice notice--error mb-5">{chats.error}</p>}
    {newView ? <div className="welcome">
      <BrandOrb size="hero" />
      <p className="eyebrow">Welcome to AgentDo</p>
      <h1 className="welcome__title">Your work, intelligently automated.</h1>
      <p className="welcome__subtitle">Choose an agent and bring your documents, inbox and calendar into one conversation. You approve every send and booking.</p>
      {agents.length === 0 && <p className="notice mb-5">Create an agent before starting a chat. <Link to="/agents" className="underline">Open My Agents</Link></p>}
      <ChatComposer draft={draft} onDraftChange={setDraft} onSubmit={submitMessage}
        onStop={stopGeneration} stopping={stopRequested} agents={agents} agentId={agentId}
        onAgentChange={setAgentId} activeAgent={null}
        busy={chats.sendStatus === 'loading'} starting={Boolean(chats.startRequestId) || submitting} />
      {mode === 'demo' && <p className="small-muted mt-3">Use a sample request below for fictional data and eligible free AI. Email and Calendar writes are simulated.</p>}
      <div className="feature-grid">
        {features.map((feature) => <button key={feature.title} type="button"
          className="feature-card" onClick={() => choosePrompt(feature.prompt)}>
          <span className="feature-card__icon"><Icon name={feature.icon} size={19} /></span>
          <span className="feature-card__title">{feature.title}<Icon name="arrow" size={15} /></span>
          <span className="feature-card__desc">{feature.description}</span>
        </button>)}
      </div>
      {mode === 'demo' && <div className="mt-7 w-full max-w-[700px] text-left">
        <p className="eyebrow mb-3">Try these fictional requests</p>
        <div className="flex flex-wrap gap-2">{demoPrompts.map((prompt, index) =>
          <button key={prompt} className="button button--ghost border border-[#3d4751] text-left"
            type="button" onClick={() => choosePrompt(index)}>{prompt}</button>)}</div>
      </div>}
    </div> : <div className="chat-view">
      <header className="chat-header">
        <div className="flex min-w-0 items-center gap-3"><BrandOrb size="avatar" />
          <div className="min-w-0"><h1 className="section-heading truncate">{chats.active.title}</h1>
            <p className="small-muted truncate">{chats.active.agentName ?? activeAgent?.name ?? 'Agent'} · {mode === 'demo' ? 'Simulated external actions' : 'Live workspace'}</p>
          </div>
        </div>
        <Link className="button button--ghost shrink-0" to="/chats?new=1"><Icon name="plus" size={16} />New chat</Link>
      </header>
      <div ref={transcript} onScroll={handleTranscriptScroll} aria-live="polite" className="chat-transcript">
        {chats.messages.length === 0 && !timeline?.leadingActions.length && !timeline?.trailingActions.length &&
          <p className="muted mt-10 text-center text-sm">Ask your agent something to begin.</p>}
        {timeline?.leadingActions.map(renderActionCard)}
        {chats.messages.map((message, index) => <div key={message.id}>
          <div className={`message message--${message.role === 'user' ? 'user' : 'assistant'}`}>
            {message.role !== 'user' && <BrandOrb size="avatar" />}
            <div className="message__content">
              {message.role !== 'user' && <p className="message__label">AgentDo</p>}
              {message.role === 'user' ? <p className="whitespace-pre-wrap">{message.content}</p>
                : <MarkdownMessage content={message.content} />}
              {message.citations?.length > 0 && <div className="mt-3 flex flex-wrap gap-2">
                {message.citations.map((citation) => <a className="citation-link"
                  key={`${citation.number}-${citation.documentId}`}
                  href={`/api/documents/${citation.documentId}/file${citation.page ? `#page=${citation.page}` : ''}`}
                  target="_blank" rel="noopener noreferrer">
                  [{citation.number}] {citation.filename}{citation.page
                    ? ` · p. ${citation.page}` : ` · § ${citation.section}`}
                </a>)}
              </div>}
            </div>
          </div>
          {timeline?.actionsAfterMessage.get(index)?.map(renderActionCard)}
        </div>)}
        {chats.partial && <div className="message message--assistant"><BrandOrb size="avatar" />
          <div className="message__content"><p className="message__label">AgentDo · writing</p>
            <MarkdownMessage content={chats.partial} streaming /></div></div>}
        {chats.sendStatus === 'loading' && !chats.partial && <div className="message message--assistant">
          <BrandOrb size="avatar" /><p className="small-muted pt-2">Thinking through your request…</p>
        </div>}
        {timeline?.trailingActions.map(renderActionCard)}
      </div>
      {chats.sendError && <p role="status" className={`notice mb-2 ${chats.sendError === 'Generation stopped.' ? '' : 'notice--error'}`}>
        {chats.sendError}
      </p>}
      {actionError && <p role="alert" className="notice notice--error mb-2">{actionError}</p>}
      <ChatComposer draft={draft} onDraftChange={setDraft} onSubmit={submitMessage}
        onStop={stopGeneration} stopping={stopRequested} agents={agents} agentId={agentId}
        onAgentChange={setAgentId} activeAgent={activeAgent ?? { name: chats.active.agentName ?? 'Agent' }}
        busy={chats.sendStatus === 'loading'} starting={Boolean(chats.startRequestId) || submitting} />
      <p className="small-muted mt-1 text-center text-[11px]">AI can make mistakes. Review all details before approving an action.</p>
    </div>}
  </section>;
}
