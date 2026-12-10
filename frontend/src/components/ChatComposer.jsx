import Icon from './Icon.jsx';

// Keep the message input and agent choice consistent in new and active chats.
export default function ChatComposer({ draft, onDraftChange, onSubmit, onStop,
  agents, agentId, onAgentChange, activeAgent, busy, starting, stopping }) {
  const selected = activeAgent ?? agents.find((agent) => agent.id === agentId);
  const tools = [
    selected?.gmailRead && 'Gmail read', selected?.gmailSend && 'Email approval',
    selected?.calendarRead && 'Calendar read', selected?.calendarCreate && 'Booking approval',
    selected?.documentSearch && 'Documents',
  ].filter(Boolean);

  // Send on Enter while keeping Shift+Enter available for multiline writing.
  function handleKeyDown(event) {
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    event.currentTarget.form?.requestSubmit();
  }

  return <form onSubmit={onSubmit} className="composer">
    <label htmlFor="chat-message" className="sr-only">Message your agent</label>
    <textarea id="chat-message" value={draft} maxLength={4000}
      onChange={(event) => onDraftChange(event.target.value)} onKeyDown={handleKeyDown}
      placeholder="Ask anything, or tell your agent what to do…" rows={1} />
    <div className="composer__footer">
      <div className="composer__tools">
        {activeAgent ? <span className="composer__select">{activeAgent.name}</span>
          : <select aria-label="Agent for new chat" className="composer__select"
            value={agentId} onChange={(event) => onAgentChange(event.target.value)}>
            <option value="">Select an agent</option>
            {agents.map((agent) => <option key={agent.id} value={agent.id}>{agent.name}</option>)}
          </select>}
        <span className="small-muted hidden sm:inline">{tools.length
          ? tools.join(' · ') : 'No tools enabled'}</span>
      </div>
      {busy ? <button type="button" aria-label={stopping ? 'Stopping generation' : 'Stop generation'}
        className="send-button" disabled={stopping} onClick={onStop}>
        <Icon name="stop" size={16} />
      </button>
        : <button type="submit" aria-label="Send message" className="send-button"
          disabled={!draft.trim() || !selected || starting}>
          <Icon name="send" size={17} />
        </button>}
    </div>
  </form>;
}
