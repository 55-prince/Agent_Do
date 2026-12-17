import { useEffect, useRef, useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router';
import { resetDemoSession } from '../services/demo.js';
import { fetchUsage } from '../services/usage.js';
import { loadSession } from '../store/slices/authSlice.js';
import { loadChats, removeChat, renameChat } from '../store/slices/chatsSlice.js';
import { loadConnections } from '../store/slices/connectionsSlice.js';
import BrandOrb from './BrandOrb.jsx';
import Icon from './Icon.jsx';

const navigation = [
  { to: '/chats', label: 'Chat', icon: 'chat' },
  { to: '/agents', label: 'My Agents', icon: 'agents' },
  { to: '/documents', label: 'Documents', icon: 'documents' },
  { to: '/account#integrations', label: 'Integrations', icon: 'workflow' },
  { to: '/account', label: 'Account & Usage', icon: 'account' },
];

const sidebarMinWidth = 210;
const sidebarMaxWidth = 420;
const sidebarDefaultWidth = 264;
const sidebarStorageKey = 'agentdo.sidebarWidth';

function readStoredSidebarWidth() {
  try {
    const raw = Number(window.localStorage.getItem(sidebarStorageKey));
    if (Number.isFinite(raw)) {
      return Math.min(sidebarMaxWidth, Math.max(sidebarMinWidth, Math.round(raw)));
    }
  } catch {
    // Ignore storage access errors.
  }
  return sidebarDefaultWidth;
}

// Keep the navigation, recent chats, mode and quota visible across the workspace.
export default function AppLayout() {
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const location = useLocation();
  const { status, mode, userName, userEmail, csrfToken } = useSelector((state) => state.auth);
  const chats = useSelector((state) => state.chats);
  const connections = useSelector((state) => state.connections);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [usage, setUsage] = useState(null);
  const [resetBusy, setResetBusy] = useState(false);
  const [resetError, setResetError] = useState(null);
  const [sidebarWidth, setSidebarWidth] = useState(readStoredSidebarWidth);
  const [resizing, setResizing] = useState(false);
  const [menuChatId, setMenuChatId] = useState(null);
  const [editingChatId, setEditingChatId] = useState(null);
  const [editingTitle, setEditingTitle] = useState('');
  const [chatActionBusyId, setChatActionBusyId] = useState(null);
  const [chatActionError, setChatActionError] = useState(null);
  const menuContainerRef = useRef(null);
  const authenticated = status === 'authenticated';

  useEffect(() => {
    setDrawerOpen(false);
    setMenuChatId(null);
  }, [location.pathname, location.search]);

  useEffect(() => {
    try {
      window.localStorage.setItem(sidebarStorageKey, String(sidebarWidth));
    } catch {
      // Ignore storage access errors.
    }
  }, [sidebarWidth]);

  useEffect(() => {
    if (!menuChatId) return undefined;
    function handleOutsideClick(event) {
      if (menuContainerRef.current && !menuContainerRef.current.contains(event.target)) {
        setMenuChatId(null);
      }
    }
    function handleKeyDown(event) {
      if (event.key === 'Escape') setMenuChatId(null);
    }
    document.addEventListener('mousedown', handleOutsideClick);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [menuChatId]);

  useEffect(() => {
    if (!authenticated || !csrfToken) return;
    dispatch(loadChats());
  }, [authenticated, csrfToken, mode, dispatch]);

  useEffect(() => {
    if (!authenticated || !csrfToken || mode !== 'live') return;
    if (chats.sendStatus !== 'loading') {
      dispatch(loadConnections());
    }
  }, [authenticated, csrfToken, mode, chats.sendStatus, dispatch]);

  useEffect(() => {
    if (!authenticated || !csrfToken) { setUsage(null); return undefined; }
    let active = true;
    const loadUsage = async (attempt = 0) => {
      try {
        const result = await fetchUsage();
        if (active) setUsage(result);
      } catch {
        if (active && attempt === 0) {
          setTimeout(() => { if (active) void loadUsage(1); }, 500);
        }
      }
    };
    void loadUsage();
    return () => { active = false; };
  }, [authenticated, csrfToken, chats.sendStatus]);

  // Drag the sidebar divider horizontally to balance sidebar and chat widths.
  function startResize(event) {
    event.preventDefault();
    const startX = event.clientX;
    const initialWidth = sidebarWidth;
    setResizing(true);

    function onMove(moveEvent) {
      const next = Math.round(initialWidth + (moveEvent.clientX - startX));
      setSidebarWidth(Math.min(sidebarMaxWidth, Math.max(sidebarMinWidth, next)));
    }
    function onUp() {
      setResizing(false);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    }

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  }

  function handleResizeKey(event) {
    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      setSidebarWidth((w) => Math.max(sidebarMinWidth, w - 16));
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      setSidebarWidth((w) => Math.min(sidebarMaxWidth, w + 16));
    }
  }

  // Reset only after the user confirms the loss of this Demo session's changes.
  async function resetDemo() {
    if (resetBusy || !window.confirm('Reset this Demo session and remove its changes?')) return;
    setResetBusy(true);
    setResetError(null);
    try {
      await resetDemoSession(csrfToken);
      window.location.assign('/');
    } catch (error) {
      setResetError(error.message);
      setResetBusy(false);
    }
  }

  function startRename(chat) {
    setMenuChatId(null);
    setChatActionError(null);
    setEditingChatId(chat.id);
    setEditingTitle(chat.title);
  }

  async function submitRename(event, chatId) {
    event.preventDefault();
    const trimmed = editingTitle.trim();
    if (!trimmed || chatActionBusyId) return;
    setChatActionBusyId(chatId);
    setChatActionError(null);
    try {
      await dispatch(renameChat({ id: chatId, title: trimmed })).unwrap();
      setEditingChatId(null);
    } catch (error) {
      setChatActionError(error.message || 'Could not rename conversation.');
    } finally {
      setChatActionBusyId(null);
    }
  }

  async function handleDeleteChat(chat) {
    setMenuChatId(null);
    if (chatActionBusyId || !window.confirm(`Delete "${chat.title}"?`)) return;
    setChatActionBusyId(chat.id);
    setChatActionError(null);
    try {
      const wasActive = chats.active?.id === chat.id ||
        new URLSearchParams(location.search).get('chat') === chat.id;
      await dispatch(removeChat(chat.id)).unwrap();
      if (editingChatId === chat.id) setEditingChatId(null);
      if (wasActive && location.pathname === '/chats') {
        navigate('/chats?new=1', { replace: true });
      }
    } catch (error) {
      setChatActionError(error.message || 'Could not delete conversation.');
    } finally {
      setChatActionBusyId(null);
    }
  }

  const pageTitle = {
    '/': 'Welcome', '/status': 'System status', '/chats': 'AI workspace',
    '/agents': 'My agents', '/documents': 'Documents', '/account': 'Account & integrations',
  }[location.pathname] ?? 'Workspace';

  return <div
    className={`app-shell ${resizing ? 'app-shell--resizing' : ''}`}
    style={{ '--sidebar-width': `${sidebarWidth}px` }}
  >
    {drawerOpen && <button className="sidebar-scrim" aria-label="Close navigation"
      onClick={() => setDrawerOpen(false)} />}
    <aside className={`sidebar ${drawerOpen ? 'sidebar--open' : ''}`} aria-label="Main navigation">
      <Link to="/" className="sidebar__brand"><BrandOrb />AgentDo</Link>
      {authenticated && <Link to="/chats?new=1" className="button button--primary mx-1">
        <Icon name="plus" size={16} /> New chat
      </Link>}
      <div className="sidebar__scroll">
        <p className="sidebar__section">Workspace</p>
        <nav className="space-y-0.5">
          {(authenticated ? navigation : [
            { to: '/', label: 'Home', icon: 'chat' },
            { to: '/status', label: 'System status', icon: 'workflow' },
          ]).map((item) => <NavLink key={item.label} to={item.to}
            className="sidebar__link">
            <Icon name={item.icon} size={17} />{item.label}
          </NavLink>)}
        </nav>
        {authenticated && <>
          <p className="sidebar__section">Recent conversations</p>
          {chats.status === 'loading' && <p className="small-muted px-2">Loading…</p>}
          {chats.status === 'ready' && chats.items.length === 0 &&
            <p className="small-muted px-2">Your chats will appear here.</p>}
          {chatActionError && <p role="alert" className="small-muted px-2 text-[#f87171]">{chatActionError}</p>}
          <nav aria-label="Recent conversations" className="space-y-0.5" ref={menuContainerRef}>
            {chats.items.slice(0, 30).map((chat, index, visibleChats) => {
              const active = chats.active?.id === chat.id;
              const menuOpen = menuChatId === chat.id;
              const busy = chatActionBusyId === chat.id;
              const flipUp = visibleChats.length > 2 && index >= visibleChats.length - 2;
              if (editingChatId === chat.id) {
                return <form key={chat.id} onSubmit={(event) => submitRename(event, chat.id)}
                  className="sidebar__chat-edit">
                  <input
                    className="sidebar__chat-input"
                    value={editingTitle}
                    maxLength={80}
                    autoFocus
                    disabled={busy}
                    aria-label="Rename conversation"
                    onChange={(event) => setEditingTitle(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Escape') setEditingChatId(null);
                    }}
                  />
                  <button type="submit" className="sidebar__chat-more" aria-label="Save name" disabled={busy || !editingTitle.trim()}>
                    <Icon name="check" size={14} />
                  </button>
                  <button type="button" className="sidebar__chat-more" aria-label="Cancel rename" disabled={busy}
                    onClick={() => setEditingChatId(null)}>
                    <Icon name="close" size={14} />
                  </button>
                </form>;
              }
              return <div key={chat.id} className={`sidebar__chat-row ${active ? 'sidebar__chat-row--active' : ''}`}>
                <Link to={`/chats?chat=${chat.id}`} className="sidebar__chat-link" title={chat.title}>
                  {chat.title}
                </Link>
                <button
                  type="button"
                  className="sidebar__chat-more"
                  aria-label={`Conversation options for ${chat.title}`}
                  aria-expanded={menuOpen}
                  disabled={busy}
                  onClick={() => setMenuChatId((current) => (current === chat.id ? null : chat.id))}
                >
                  <Icon name="more" size={15} />
                </button>
                {menuOpen && <div className={`sidebar__menu ${flipUp ? 'sidebar__menu--up' : ''}`} role="menu">
                  <button type="button" role="menuitem" className="sidebar__menu-item"
                    onClick={() => startRename(chat)}>
                    <Icon name="edit" size={14} /> Rename
                  </button>
                  <button type="button" role="menuitem" className="sidebar__menu-item sidebar__menu-item--danger"
                    onClick={() => handleDeleteChat(chat)}>
                    <Icon name="trash" size={14} /> Delete
                  </button>
                </div>}
              </div>;
            })}
          </nav>
        </>}
      </div>
      <div className="sidebar__bottom">
        {authenticated ? <>
          <div className="workspace-card workspace-card--compact">
            <div className="flex items-center justify-between gap-2">
              <span className="workspace-card__eyebrow">{mode === 'demo' ? 'Demo' : 'Live'}</span>
              <span className="text-xs font-semibold text-[#e9edf0]">
                {usage ? usage.chat.remaining : '—'} <span className="font-normal text-[#9ca9b4]">chats left</span>
              </span>
            </div>
            <div className="workspace-meter mt-1.5"><span style={{ width: `${usage ? 100 * usage.chat.remaining / usage.chat.limit : 0}%` }} /></div>
            {mode === 'live' && <Link
              to="/account#integrations"
              className={`workspace-card__muted mt-1.5 block truncate hover:underline ${
                connections.gmail?.status === 'reconnect' || connections.calendar?.status === 'reconnect'
                  ? 'text-[#f5ce7d]'
                  : ''
              }`}
              title={`Gmail: ${connections.gmail?.status ?? '—'} · Calendar: ${connections.calendar?.status ?? '—'}`}
            >
              Gmail: {connections.gmail?.status ?? '—'} · Cal: {connections.calendar?.status ?? '—'}
            </Link>}
            {mode === 'demo' && <button type="button" onClick={resetDemo}
              disabled={resetBusy} className="button button--ghost mt-1.5 min-h-0 w-full justify-start px-0 py-1 text-[11px]">
              <Icon name="refresh" size={13} />{resetBusy ? 'Resetting…' : 'Reset Demo'}
            </button>}
          </div>
          {resetError && <p role="alert" className="small-muted mt-1.5 text-[#f87171]">{resetError}</p>}
          <Link to="/account" className="sidebar__link mt-1.5" title={userEmail ?? 'Account'}>
            <Icon name="account" size={16} />
            <span className="truncate">{mode === 'live' && userName ? userName : 'Account'}</span>
          </Link>
        </> : <p className="small-muted px-2">One workspace for your agents, conversations and documents.</p>}
      </div>
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize sidebar"
        aria-valuemin={sidebarMinWidth}
        aria-valuemax={sidebarMaxWidth}
        aria-valuenow={sidebarWidth}
        tabIndex={0}
        title="Drag to resize sidebar (double-click to reset)"
        className="sidebar-resizer"
        onPointerDown={startResize}
        onDoubleClick={() => setSidebarWidth(sidebarDefaultWidth)}
        onKeyDown={handleResizeKey}
      />
    </aside>
    <main className="workspace-main">
      <div className="workspace-surface">
        <div className="workspace-content">
          <div className="workspace-topbar">
            <div className="flex items-center gap-3">
              <button className="mobile-menu" aria-label="Open navigation"
                onClick={() => setDrawerOpen(true)}><Icon name="menu" size={20} /></button>
              <span className="workspace-topbar__title">{pageTitle}</span>
            </div>
            {mode && <span className="mode-pill"><span className="mode-pill__dot" />
              {mode === 'demo' ? 'Demo · simulated actions' : 'Live mode'}</span>}
          </div>
          {status === 'error' && <div role="alert" className="notice notice--error mb-5">
            Could not check your session. <button className="underline"
              onClick={() => dispatch(loadSession())}>Retry</button>
          </div>}
          <Outlet />
        </div>
      </div>
    </main>
  </div>;
}
