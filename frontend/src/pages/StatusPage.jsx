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
    <section className="space-y-4">
      <h1 className="text-3xl font-semibold tracking-tight">System status</h1>
      <button
        type="button"
        onClick={handleCheck}
        disabled={status === 'checking'}
        className="rounded-md bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-700 disabled:opacity-50"
      >
        Check backend
      </button>
      <p role="status" className="text-slate-600">{statusMessages[status]}</p>
    </section>
  );
}
