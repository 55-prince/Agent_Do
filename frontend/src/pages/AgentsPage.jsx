import { useEffect, useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import AgentForm from '../components/AgentForm.jsx';
import {
  clearSaveError,
  loadAgents,
  saveAgent,
} from '../store/slices/agentsSlice.js';

// Show the current workspace's agents and one creation or editing form.
export default function AgentsPage() {
  const dispatch = useDispatch();
  const { items, loadStatus, loadError, saveStatus, saveError } =
    useSelector((state) => state.agents);
  const [formAgent, setFormAgent] = useState(undefined);
  const [notice, setNotice] = useState(null);
  const saving = saveStatus === 'loading';

  useEffect(() => {
    dispatch(loadAgents());
  }, [dispatch]);

  // Open a form with fresh feedback for the selected agent or a new one.
  function openForm(agent) {
    dispatch(clearSaveError());
    setNotice(null);
    setFormAgent(agent);
  }

  // Keep the form open if the backend rejects the save.
  async function handleSave(values) {
    const editing = Boolean(formAgent?.id);
    const action = await dispatch(saveAgent({
      id: formAgent?.id,
      values,
    }));

    if (saveAgent.fulfilled.match(action)) {
      setFormAgent(undefined);
      setNotice(editing ? 'Agent updated.' : 'Agent created.');
    }
  }

  return (
    <section className="space-y-6">
      <div className="flex items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold">Your agents</h1>
        <button
          type="button"
          disabled={saving || loadStatus !== 'ready'}
          onClick={() => openForm(null)}
          className="rounded bg-slate-900 px-4 py-2 text-white disabled:opacity-50"
        >
          Create agent
        </button>
      </div>

      {(loadStatus === 'idle' || loadStatus === 'loading') && <p>Loading agents…</p>}
      {loadStatus === 'error' && (
        <p role="alert">
          {loadError}{' '}
          <button
            type="button"
            disabled={saving}
            onClick={() => dispatch(loadAgents())}
            className="underline disabled:opacity-50"
          >
            Retry
          </button>
        </p>
      )}
      {notice && <p role="status" className="text-green-700">{notice}</p>}
      {loadStatus === 'ready' && items.length === 0 && (
        <p>No agents yet. Create one to choose its tools.</p>
      )}

      {loadStatus === 'ready' && (
        <ul className="space-y-3">
          {items.map((agent) => (
            <li key={agent.id} className="flex items-center justify-between rounded border border-slate-200 bg-white p-4">
              <span className="font-medium">{agent.name}</span>
              <button
                type="button"
                disabled={saving}
                onClick={() => openForm(agent)}
                className="underline disabled:opacity-50"
              >
                Edit
              </button>
            </li>
          ))}
        </ul>
      )}

      {formAgent !== undefined && (
        <AgentForm
          key={formAgent?.id ?? 'new'}
          agent={formAgent}
          error={saveError}
          saving={saving}
          onSave={handleSave}
          onCancel={() => setFormAgent(undefined)}
        />
      )}
    </section>
  );
}
