import Icon from './Icon.jsx';
import StatusBadge from './StatusBadge.jsx';

// Show the saved payload exactly as approved and never execute on render.
export default function ApprovalCard({ action, busy, mode, onDecision }) {
  const email = action.type === 'gmail.send';
  const pending = action.status === 'pending';
  const payload = action.payload;
  const dateFormat = !email && new Intl.DateTimeFormat('en', {
    timeZone: payload.timeZone, dateStyle: 'full', timeStyle: 'short',
  });

  return <article className="panel overflow-hidden border-[#42606a]">
    <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#35444d] bg-[#26323a] px-4 py-3">
      <div className="flex items-center gap-3">
        <span className="feature-card__icon mb-0"><Icon name={email ? 'gmail' : 'calendar'} size={18} /></span>
        <div><p className="eyebrow">Human approval required</p>
          <h3 className="section-heading mt-1">{email ? 'Email proposal' : 'Calendar booking'}</h3></div>
      </div>
      <StatusBadge status={action.status} />
    </div>
    <div className="space-y-2.5 p-4 text-sm">
      {action.outcome && (
        <p
          role={action.status === 'failed' ? 'alert' : 'status'}
          className={`notice ${
            action.status === 'failed'
              ? 'notice--error'
              : action.status === 'unconfirmed'
                ? 'notice--warning'
                : ''
          }`}
        >
          {action.outcome}
        </p>
      )}
      {mode === 'demo' && <p className="notice">Demo action · this {email ? 'email' : 'booking'} is simulated.</p>}
      {email ? <>
        <p><span className="muted">To</span><br /><strong className="font-medium break-all">{payload.to}</strong></p>
        <p><span className="muted">Subject</span><br /><strong className="font-medium">{payload.subject}</strong></p>
        <div><p className="muted mb-2">Complete message</p>
          <div className="panel-soft max-h-72 overflow-auto whitespace-pre-wrap break-words p-4 text-[#e6ecef]">{payload.body}</div></div>
      </> : <>
        <p><span className="muted">Event</span><br /><strong className="font-medium">{payload.title}</strong></p>
        <div className="grid gap-3 sm:grid-cols-2">
          <p><span className="muted">Starts</span><br />{dateFormat.format(new Date(payload.startsAt))}</p>
          <p><span className="muted">Ends</span><br />{dateFormat.format(new Date(payload.endsAt))}</p>
        </div>
        <p><span className="muted">Time zone</span><br />{payload.timeZone}</p>
        <p><span className="muted">Attendees</span><br />{payload.attendees.join(', ') || 'None'}</p>
        {payload.attendees.length > 0 && <p className="small-muted">Google Calendar will notify the listed attendees in Live Mode.</p>}
        {action.followUp && <p className="notice">A confirmation email will be proposed only after this booking succeeds. It needs separate approval.</p>}
      </>}
      {action.status === 'unconfirmed' && <p role="alert" className="notice notice--warning">
        Check {email ? 'Sent mail' : 'Google Calendar'} before creating a new proposal.
      </p>}
      {pending && <div className="flex flex-wrap gap-2 border-t border-[#39434c] pt-3">
        <button className="button button--primary" type="button" disabled={busy}
          onClick={() => onDecision(action.id, 'approve')}><Icon name="check" size={16} />Approve</button>
        <button className="button" type="button" disabled={busy}
          onClick={() => onDecision(action.id, 'reject')}>Reject</button>
      </div>}
    </div>
  </article>;
}
