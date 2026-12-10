const toneByStatus = {
  pending: 'warning', executing: 'info', successful: 'success',
  failed: 'error', rejected: 'muted', unconfirmed: 'warning',
  completed: 'success', partial: 'warning', processing: 'info',
  connected: 'success', disconnected: 'muted',
};

// Show an existing backend status with one consistent visual language.
export default function StatusBadge({ status, label }) {
  return <span className={`status-badge status-badge--${toneByStatus[status] ?? 'muted'}`}>
    <span className="status-badge__dot" />{label ?? status ?? 'Unknown'}
  </span>;
}
