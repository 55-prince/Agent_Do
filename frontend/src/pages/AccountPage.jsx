import { useEffect, useState } from 'react';
import { useDispatch, useSelector, useStore } from 'react-redux';
import { useSearchParams } from 'react-router';
import {
  beginGoogleConnection,
  disconnectGoogleConnection,
  setGoogleProcessingConsent,
} from '../services/connections.js';
import { logoutSession, sessionExpired } from '../store/slices/authSlice.js';
import { loadConnections } from '../store/slices/connectionsSlice.js';

// Show the signed-in area and a guarded sign-out action.
export default function AccountPage() {
  const dispatch = useDispatch();
  const store = useStore();
  const { mode, csrfToken, logoutStatus, logoutError } =
    useSelector((state) => state.auth);
  const { status, gmail, calendar, error } = useSelector((state) => state.connections);
  const [searchParams] = useSearchParams();
  const [connecting, setConnecting] = useState(null);
  const [disconnecting, setDisconnecting] = useState(null);
  const [consenting, setConsenting] = useState(null);
  const [consentChoice, setConsentChoice] = useState({ gmail: false, calendar: false });
  const [connectionError, setConnectionError] = useState(null);
  const busy = Boolean(connecting || disconnecting || consenting) ||
    logoutStatus === 'loading';

  useEffect(() => {
    if (mode === 'live') {
      dispatch(loadConnections());
    }
  }, [dispatch, mode]);

  // Start one Google consent flow and leave the page only after it succeeds.
  async function handleConnect(service) {
    if (busy) return;

    setConnecting(service);
    setConnectionError(null);

    try {
      const url = await beginGoogleConnection(service, csrfToken);
      const currentAuth = store.getState().auth;

      // A pending logout or a replacement session must cancel this redirect.
      if (
        currentAuth.status !== 'authenticated' ||
        currentAuth.csrfToken !== csrfToken ||
        currentAuth.logoutStatus === 'loading'
      ) {
        setConnecting(null);
        return;
      }

      window.location.assign(url);
    } catch (requestError) {
      const currentAuth = store.getState().auth;
      if (currentAuth.csrfToken !== csrfToken) {
        setConnecting(null);
        return;
      }

      if (requestError.status === 401) {
        dispatch(sessionExpired());
      } else {
        setConnectionError(requestError.message);
      }
      setConnecting(null);
    }
  }

  // Disconnect one tool and refresh statuses only for the same session.
  async function handleDisconnect(service) {
    if (busy) return;

    setDisconnecting(service);
    setConnectionError(null);

    try {
      await disconnectGoogleConnection(service, csrfToken);
      const currentAuth = store.getState().auth;

      if (
        currentAuth.status === 'authenticated' &&
        currentAuth.csrfToken === csrfToken &&
        currentAuth.logoutStatus !== 'loading'
      ) {
        await dispatch(loadConnections());
      }
    } catch (requestError) {
      const currentAuth = store.getState().auth;
      if (currentAuth.csrfToken !== csrfToken) return;

      if (requestError.status === 401) {
        dispatch(sessionExpired());
      } else {
        setConnectionError(requestError.message);
      }
    } finally {
      setDisconnecting(null);
    }
  }

  // Apply an explicit processing choice only to the current Live session.
  async function handleConsent(service, approved) {
    if (busy || (approved && !consentChoice[service])) return;

    setConsenting(service);
    setConnectionError(null);

    try {
      await setGoogleProcessingConsent(service, approved, csrfToken);
      const currentAuth = store.getState().auth;

      if (
        currentAuth.status === 'authenticated' &&
        currentAuth.csrfToken === csrfToken &&
        currentAuth.logoutStatus !== 'loading'
      ) {
        setConsentChoice((choices) => ({ ...choices, [service]: false }));
        await dispatch(loadConnections());
      }
    } catch (requestError) {
      const currentAuth = store.getState().auth;
      if (currentAuth.csrfToken !== csrfToken) return;

      if (requestError.status === 401) {
        dispatch(sessionExpired());
      } else {
        setConnectionError(requestError.message);
      }
    } finally {
      setConsenting(null);
    }
  }

  return (
    <section className="space-y-4">
      <h1 className="text-2xl font-semibold">Your account</h1>
      <p>Signed in to AgentDo in {mode} mode.</p>
      {mode === 'live' && (
        <div className="space-y-3 rounded-md border border-slate-200 p-4">
          <h2 className="text-lg font-semibold">Google tool connections</h2>
          {searchParams.get('connection') === 'failed' && (
            <p role="alert" className="text-red-700">
              Google connection was not completed. You can try again.
            </p>
          )}
          {connectionError && (
            <p role="alert" className="text-red-700">{connectionError}</p>
          )}
          {status === 'loading' && <p>Loading connection statuses…</p>}
          {status === 'error' && (
            <div>
              <p role="alert" className="text-red-700">{error}</p>
              <button type="button" onClick={() => dispatch(loadConnections())}>
                Retry
              </button>
            </div>
          )}
          {status === 'ready' && (
            <dl className="space-y-4">
              {[
                ['gmail', 'Gmail', gmail],
                ['calendar', 'Google Calendar', calendar],
              ].map(([service, label, connection]) => (
                <div key={service}>
                  <dt className="font-medium">{label}</dt>
                  <dd>{connection?.status}</dd>
                  {connection?.status !== 'connected' && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleConnect(service)}
                    >
                      {connecting === service ? 'Connecting…' : `Connect ${label}`}
                    </button>
                  )}
                  {connection?.status === 'connected' && (
                    <div className="space-y-2">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleDisconnect(service)}
                      >
                        {disconnecting === service
                          ? 'Disconnecting…'
                          : `Disconnect ${label}`}
                      </button>
                      <p className="text-sm">
                        AI processing: {connection.processingConsent ? 'Allowed' : 'Not allowed'}
                      </p>
                      {!connection.processingConsent && (
                        <label className="block text-sm">
                          <input
                            type="checkbox"
                            checked={consentChoice[service]}
                            disabled={busy}
                            onChange={(event) => setConsentChoice((choices) => ({
                              ...choices,
                              [service]: event.target.checked,
                            }))}
                          />{' '}
                          I allow AgentDo to use my {label} data with an AI provider
                          only when its privacy rules permit that data.
                        </label>
                      )}
                      <button
                        type="button"
                        disabled={busy || (!connection.processingConsent && !consentChoice[service])}
                        onClick={() => handleConsent(service, !connection.processingConsent)}
                      >
                        {consenting === service
                          ? 'Saving…'
                          : connection.processingConsent
                            ? 'Stop AI processing'
                            : 'Allow AI processing'}
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </dl>
          )}
          <p className="text-sm text-slate-600">
            Disconnect removes AgentDo’s stored access to that tool. It does not revoke
            authorization in your Google Account.
          </p>
        </div>
      )}
      <button
        type="button"
        disabled={logoutStatus === 'loading'}
        onClick={() => dispatch(logoutSession())}
        className="rounded-md bg-slate-900 px-4 py-2 text-white disabled:opacity-50"
      >
        {logoutStatus === 'loading' ? 'Signing out…' : 'Sign out'}
      </button>
      {logoutError && <p role="alert" className="text-red-700">{logoutError}</p>}
    </section>
  );
}
