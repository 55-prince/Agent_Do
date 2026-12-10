import { useEffect, useState } from 'react';
import { useDispatch, useSelector, useStore } from 'react-redux';
import { useSearchParams } from 'react-router';
import Icon from '../components/Icon.jsx';
import StatusBadge from '../components/StatusBadge.jsx';
import { beginGoogleConnection, disconnectGoogleConnection,
  setGoogleProcessingConsent } from '../services/connections.js';
import { fetchUsage } from '../services/usage.js';
import { logoutSession, sessionExpired } from '../store/slices/authSlice.js';
import { loadConnections } from '../store/slices/connectionsSlice.js';

// Show account mode, separate Google grants, consent choices and usage.
export default function AccountPage() {
  const dispatch = useDispatch();
  const store = useStore();
  const { mode, userId, userName, userEmail, csrfToken, logoutStatus, logoutError } =
    useSelector((state) => state.auth);
  const { status, gmail, calendar, error } = useSelector((state) => state.connections);
  const [searchParams] = useSearchParams();
  const [connecting, setConnecting] = useState(null);
  const [disconnecting, setDisconnecting] = useState(null);
  const [consenting, setConsenting] = useState(null);
  const [consentChoice, setConsentChoice] = useState({ gmail: false, calendar: false });
  const [connectionError, setConnectionError] = useState(null);
  const [usage, setUsage] = useState(null);
  const [usageError, setUsageError] = useState(null);
  const busy = Boolean(connecting || disconnecting || consenting) || logoutStatus === 'loading';

  useEffect(() => { if (mode === 'live') dispatch(loadConnections()); }, [dispatch, mode]);

  useEffect(() => {
    if (!csrfToken) return undefined;
    let active = true;
    fetchUsage().then((result) => { if (active) setUsage(result); })
      .catch(() => { if (active) setUsageError('Could not load usage allowances.'); });
    return () => { active = false; };
  }, [csrfToken]);

  // Start one tool's OAuth flow only while the same Live session remains active.
  async function handleConnect(service) {
    if (busy) return;
    setConnecting(service);
    setConnectionError(null);
    try {
      const url = await beginGoogleConnection(service, csrfToken);
      const currentAuth = store.getState().auth;
      if (currentAuth.status !== 'authenticated' || currentAuth.csrfToken !== csrfToken ||
          currentAuth.logoutStatus === 'loading') {
        setConnecting(null);
        return;
      }
      window.location.assign(url);
    } catch (requestError) {
      if (store.getState().auth.csrfToken !== csrfToken) { setConnecting(null); return; }
      if (requestError.status === 401) dispatch(sessionExpired());
      else setConnectionError(requestError.message);
      setConnecting(null);
    }
  }

  // Remove only the chosen local connection, then refresh statuses.
  async function handleDisconnect(service) {
    if (busy) return;
    setDisconnecting(service);
    setConnectionError(null);
    try {
      await disconnectGoogleConnection(service, csrfToken);
      const currentAuth = store.getState().auth;
      if (currentAuth.status === 'authenticated' && currentAuth.csrfToken === csrfToken &&
          currentAuth.logoutStatus !== 'loading') await dispatch(loadConnections());
    } catch (requestError) {
      if (store.getState().auth.csrfToken !== csrfToken) return;
      if (requestError.status === 401) dispatch(sessionExpired());
      else setConnectionError(requestError.message);
    } finally {
      setDisconnecting(null);
    }
  }

  // Save explicit AI-processing consent for one connected Google tool.
  async function handleConsent(service, approved) {
    if (busy || (approved && !consentChoice[service])) return;
    setConsenting(service);
    setConnectionError(null);
    try {
      await setGoogleProcessingConsent(service, approved, csrfToken);
      const currentAuth = store.getState().auth;
      if (currentAuth.status === 'authenticated' && currentAuth.csrfToken === csrfToken &&
          currentAuth.logoutStatus !== 'loading') {
        setConsentChoice((choices) => ({ ...choices, [service]: false }));
        await dispatch(loadConnections());
      }
    } catch (requestError) {
      if (store.getState().auth.csrfToken !== csrfToken) return;
      if (requestError.status === 401) dispatch(sessionExpired());
      else setConnectionError(requestError.message);
    } finally {
      setConsenting(null);
    }
  }

  return <section className="space-y-7">
    <div><p className="eyebrow">Workspace settings</p>
      <h1 className="page-title">Account & integrations</h1>
      <p className="page-subtitle">Control connected tools, AI processing permission and daily usage in one place.</p>
    </div>
    <div className="grid gap-4 md:grid-cols-2">
      <div className="panel p-5">
        <div className="flex items-center gap-3"><span className="feature-card__icon mb-0"><Icon name="account" size={19} /></span>
          <div><p className="eyebrow">Current workspace</p><h2 className="section-heading mt-1">{mode === 'demo' ? 'Demo session' : 'Google sign-in'}</h2></div>
        </div>
        <p className="small-muted mt-4">{mode === 'demo'
          ? 'A private fictional workspace. Gmail and Calendar actions are simulated.'
          : 'Your Google identity signs you in. Gmail and Calendar access are connected separately.'}</p>
        {mode === 'live' && (userName || userEmail || userId) && (
          <div className="panel-soft mt-4 space-y-1.5 p-3 text-xs">
            {userName && <p><span className="muted">Name: </span><strong className="font-semibold text-[#f1f4f5]">{userName}</strong></p>}
            {userEmail && <p className="break-all"><span className="muted">Email: </span><strong className="font-semibold text-[#9de3e7]">{userEmail}</strong></p>}
            {userId && <p className="small-muted break-all">Account ID: {userId}</p>}
          </div>
        )}
      </div>
      <div className="panel p-5">
        <div className="flex items-center gap-3"><span className="feature-card__icon mb-0"><Icon name="workflow" size={19} /></span>
          <div><p className="eyebrow">Daily limits</p><h2 className="section-heading mt-1">Usage remaining</h2></div>
        </div>
        {usage ? <div className="mt-4 space-y-3 text-sm">
          <p className="flex justify-between"><span className="muted">Chat requests</span><strong>{usage.chat.remaining} / {usage.chat.limit}</strong></p>
          <div className="workspace-meter"><span style={{ width: `${100 * usage.chat.remaining / usage.chat.limit}%` }} /></div>
          <p className="flex justify-between"><span className="muted">PDF pages</span><strong>{usage.pdfPages.remaining} / {usage.pdfPages.limit}</strong></p>
          <div className="workspace-meter"><span style={{ width: `${100 * usage.pdfPages.remaining / usage.pdfPages.limit}%` }} /></div>
          <p className="small-muted">Used today: {usage.chat.used} chats · {usage.pdfPages.used} pages. Resets {new Date(usage.resetAt).toLocaleString()}.</p>
        </div> : <p className="small-muted mt-4">Loading usage…</p>}
        {usageError && <p role="alert" className="notice notice--error mt-3">{usageError}</p>}
      </div>
    </div>
    {mode === 'live' && <div id="integrations" className="space-y-4 scroll-mt-6">
      <div><p className="eyebrow">Connected tools</p><h2 className="section-heading mt-1">Integrations</h2>
        <p className="small-muted mt-1">Connecting a tool and allowing AI processing are separate choices.</p></div>
      {searchParams.get('connection') === 'failed' && <p role="alert" className="notice notice--error">Google connection was not completed. You can try again.</p>}
      {connectionError && <p role="alert" className="notice notice--error">{connectionError}</p>}
      {status === 'loading' && <p className="muted">Loading connection statuses…</p>}
      {status === 'error' && <p role="alert" className="notice notice--error">{error}{' '}
        <button className="underline" onClick={() => dispatch(loadConnections())}>Retry</button></p>}
      {status === 'ready' && <div className="grid gap-4 md:grid-cols-2">
        {[
          ['gmail', 'Gmail', 'Search messages and propose email for approval.', gmail],
          ['calendar', 'Google Calendar', 'Read availability and propose events for approval.', calendar],
        ].map(([service, label, description, connection]) => <article key={service} className="panel p-5">
          <div className="flex items-start justify-between gap-3">
            <span className="feature-card__icon mb-0"><Icon name={service} size={19} /></span>
            <StatusBadge status={connection?.status ?? 'disconnected'} />
          </div>
          <h3 className="section-heading mt-5">{label}</h3>
          <p className="small-muted mt-1">{description}</p>
          <div className="divider my-4" />
          {connection?.status !== 'connected' ? <button className="button button--primary"
            type="button" disabled={busy} onClick={() => handleConnect(service)}>
            {connecting === service ? 'Connecting…' : `Connect ${label}`}</button>
            : <>
              <p className="text-xs">AI processing: <span className={connection.processingConsent
                ? 'text-[#7ee5a2]' : 'text-[#f5ce7d]'}>
                {connection.processingConsent ? 'Allowed' : 'Not allowed'}</span></p>
              {!connection.processingConsent && <label className="panel-soft mt-3 flex items-start gap-2 p-3 text-xs leading-relaxed">
                <input type="checkbox" checked={consentChoice[service]} disabled={busy}
                  onChange={(event) => setConsentChoice((choices) => ({ ...choices,
                    [service]: event.target.checked }))} />
                I allow AgentDo to use my {label} data with an AI provider only when its privacy rules permit it.
              </label>}
              <div className="mt-4 flex flex-wrap gap-2">
                <button className="button button--primary" type="button"
                  disabled={busy || (!connection.processingConsent && !consentChoice[service])}
                  onClick={() => handleConsent(service, !connection.processingConsent)}>
                  {consenting === service ? 'Saving…' : connection.processingConsent
                    ? 'Stop AI processing' : 'Allow AI processing'}</button>
                <button className="button" type="button" disabled={busy}
                  onClick={() => handleDisconnect(service)}>
                  {disconnecting === service ? 'Disconnecting…' : 'Disconnect'}</button>
              </div>
            </>}
        </article>)}
      </div>}
      <p className="small-muted">Disconnect removes AgentDo's stored access to that tool. It does not revoke authorization in your Google Account.</p>
    </div>}
    <div className="divider pt-5"><button type="button" className="button button--danger"
      disabled={logoutStatus === 'loading'} onClick={() => dispatch(logoutSession())}>
      {logoutStatus === 'loading' ? 'Signing out…' : 'Sign out'}</button>
      {logoutError && <p role="alert" className="notice notice--error mt-3">{logoutError}</p>}
    </div>
  </section>;
}
