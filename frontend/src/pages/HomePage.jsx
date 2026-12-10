import { useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { Link, useNavigate, useSearchParams } from 'react-router';
import BrandOrb from '../components/BrandOrb.jsx';
import Icon from '../components/Icon.jsx';
import { startDemoSession } from '../services/demo.js';
import { loadSession } from '../store/slices/authSlice.js';

const features = [
  { icon: 'gmail', title: 'Gmail Assistant', text: 'Find threads, summarize mail and propose replies.', to: '/chats?new=1' },
  { icon: 'calendar', title: 'Calendar Planner', text: 'Find free time and prepare meetings for approval.', to: '/chats?new=1' },
  { icon: 'documents', title: 'Document Intelligence', text: 'Get grounded answers from assigned files.', to: '/documents' },
  { icon: 'workflow', title: 'Smart Workflows', text: 'Bring tools together in one agent conversation.', to: '/agents' },
];

// Offer Google sign-in and a working fictional Demo from the same landing page.
const loginFailureMessages = {
  oauth_denied:
    'Google sign-in was cancelled or denied before completion. Start sign-in again with an approved test account.',
  attempt_invalid:
    'This sign-in attempt expired or did not match this browser. Start sign-in from the configured app URL and try again.',
  token_exchange:
    'Could not finish the Google sign-in handshake with Google servers. Please try signing in again.',
  identity_check:
    'Google identity verification did not pass. Please start sign-in again.',
  not_allowlisted:
    'This Google account is not allowed for Live Mode. Sign in with an approved test account or try Demo Mode.',
};

export default function HomePage() {
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const { status, mode, notice } = useSelector((state) => state.auth);
  const [searchParams] = useSearchParams();
  const loginFailed = searchParams.get('login') === 'failed';
  const loginReason = searchParams.get('reason') || 'login_failed';
  const loginFailureMessage =
    loginFailureMessages[loginReason] ??
    'Google sign-in did not complete or this email is not allowed for Live Mode. Start sign-in from the configured app URL with an approved test account.';
  const [demoBusy, setDemoBusy] = useState(false);
  const [demoError, setDemoError] = useState(null);
  const authenticated = status === 'authenticated';

  // Start an isolated Demo session, then load its browser session into Redux.
  async function openDemo() {
    if (demoBusy) return;
    setDemoBusy(true);
    setDemoError(null);
    try {
      const demo = await startDemoSession();
      const loaded = await dispatch(loadSession());
      if (!demo.sampleDocumentsReady) {
        setDemoError('Demo started, but sample documents are unavailable. Email and Calendar still work.');
      }
      if (loaded.payload?.mode === 'demo') navigate('/chats?new=1');
    } catch (error) {
      setDemoError(error.message);
    } finally {
      setDemoBusy(false);
    }
  }

  return <div className="landing">
    <div className="landing__hero">
      <div>
        <BrandOrb size="hero" />
        <p className="eyebrow">Your intelligent workspace</p>
        <h1 className="landing__headline">Your work,<br />intelligently automated.</h1>
        <p className="page-subtitle">One place for the documents, email and calendar that move your day forward. Build an agent with the tools it needs, then stay in control of every external action.</p>
        {notice && <p role="alert" className="notice notice--error mt-5">{notice}</p>}
        {!notice && loginFailed && (
          <p role="alert" className="notice notice--error mt-5">
            {loginFailureMessage}
            {loginReason === 'not_allowlisted' && (
              <>
                {' '}
                <a
                  href="/auth/google/login?select_account=1"
                  style={{ color: 'inherit', textDecoration: 'underline' }}
                >
                  Choose a different Google account
                </a>
              </>
            )}
          </p>
        )}
        {demoError && <p role="alert" className="notice notice--error mt-5">{demoError}</p>}
        <div className="mt-8 flex flex-wrap gap-3">
          {authenticated ? <Link className="button button--primary" to="/chats?new=1">
            Open workspace <Icon name="arrow" size={17} />
          </Link> : <>
            <button type="button" className="button button--primary" onClick={openDemo}
              disabled={demoBusy || status === 'loading'}>
              {demoBusy ? 'Preparing Demo…' : 'Try Demo Mode'} <Icon name="arrow" size={17} />
            </button>
            <a className="button" href="/auth/google/login">Sign in with Google</a>
          </>}
        </div>
        <p className="small-muted mt-4">{mode === 'demo'
          ? 'You are in Demo Mode. Emails and bookings are simulated.'
          : 'No Google account is required for Demo Mode.'}</p>
      </div>
      <div className="landing__preview" aria-label="AgentDo workspace preview">
        <div className="landing__preview-inner">
          <div className="flex items-center justify-between border-b border-[#34434c] pb-4">
            <div className="flex items-center gap-2"><BrandOrb size="avatar" />
              <span className="text-sm font-semibold">Work Assistant</span></div>
            <span className="mode-pill"><span className="mode-pill__dot" />Approval first</span>
          </div>
          <div className="mt-7 ml-auto max-w-[82%] rounded-2xl rounded-br-sm border border-[#3c4953] bg-[#2a333d] p-3 text-xs text-[#dce4e8]">
            Check the project brief, find Maya's email, and suggest a meeting time.
          </div>
          <div className="mt-6 flex gap-3"><BrandOrb size="avatar" />
            <div className="space-y-3 text-xs text-[#b9c8ce]">
              <p>I found the brief, matched the email thread and checked the calendar.</p>
              <div className="rounded-xl border border-[#42656c] bg-[#253943] p-3">
                <p className="mb-2 text-[10px] font-semibold uppercase tracking-widest text-[#85dce2]">Approval required</p>
                <p>Project review · 10:45 AM · 30 minutes</p>
                <span className="mt-3 inline-block rounded-lg bg-[#78dfe5] px-3 py-1.5 text-[10px] font-bold text-[#0b2d34]">Review booking</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
    <div className="feature-grid mt-6">
      {features.map((feature) => authenticated
        ? <Link className="feature-card" to={feature.to} key={feature.title}>
          <span className="feature-card__icon"><Icon name={feature.icon} size={19} /></span>
          <span className="feature-card__title">{feature.title}<Icon name="arrow" size={15} /></span>
          <span className="feature-card__desc">{feature.text}</span>
        </Link>
        : <button className="feature-card" onClick={openDemo} disabled={demoBusy}
          key={feature.title} type="button">
          <span className="feature-card__icon"><Icon name={feature.icon} size={19} /></span>
          <span className="feature-card__title">{feature.title}<Icon name="arrow" size={15} /></span>
          <span className="feature-card__desc">{feature.text}</span>
        </button>)}
    </div>
    <p className="small-muted mt-6">Demo prompts use fictional data. Sending email and booking events always require your approval.</p>
  </div>;
}
