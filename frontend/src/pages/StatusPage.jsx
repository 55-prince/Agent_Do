import { useState } from 'react';
import { checkBackendHealth } from '../services/health.js';

const statusMessages = {
  idle: 'Backend status has not been checked.',
  checking: 'Checking backend…',
  available: 'Backend is reachable.',
  unavailable: 'Could not verify backend status.',
};

export default function StatusPage() {
  const [status, setStatus] = useState('idle');

  async function handleCheck() {
    setStatus('checking');

    try {
      const healthy = await checkBackendHealth();
      setStatus(healthy ? 'available' : 'unavailable');
    } catch {
      setStatus('unavailable');
    }
  }

  return (
    <section className="space-y-6">
      <div><p className="eyebrow">Diagnostics</p>
        <h1 className="page-title">System status</h1>
        <p className="page-subtitle">Check whether the AgentDo backend is responding.</p></div>
      <div className="panel max-w-xl p-6">
      <button
        type="button"
        onClick={handleCheck}
        disabled={status === 'checking'}
        className="button button--primary"
      >
        Check backend
      </button>
      <p role="status" className="small-muted mt-4">{statusMessages[status]}</p>
      </div>
    </section>
  );
}
