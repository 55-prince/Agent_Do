import { useState } from 'react';

const permissions = [
  ['gmailRead', 'Read Gmail'],
  ['gmailSend', 'Propose emails for approval'],
  ['calendarRead', 'Read Google Calendar'],
  ['calendarCreate', 'Propose events for approval'],
  ['documentSearch', 'Search assigned documents'],
];

// Keep unfinished agent settings in local component state.
export default function AgentForm({ agent, error, onCancel, onSave, saving }) {
  const [values, setValues] = useState({
    name: agent?.name ?? '',
    instructions: agent?.instructions ?? '',
    gmailRead: agent?.gmailRead ?? false,
    gmailSend: agent?.gmailSend ?? false,
    calendarRead: agent?.calendarRead ?? false,
    calendarCreate: agent?.calendarCreate ?? false,
    documentSearch: agent?.documentSearch ?? false,
  });

  // Update the form field changed by the user.
  function handleChange(event) {
    const { name, type, value, checked } = event.target;
    setValues((current) => ({
      ...current,
      [name]: type === 'checkbox' ? checked : value,
    }));
  }

  // Submit the complete configuration once the current save has finished.
  function handleSubmit(event) {
    event.preventDefault();
    if (!saving) {
      onSave(values);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-5 rounded-lg border border-slate-200 bg-white p-5">
      <h2 className="text-xl font-semibold">
        {agent ? 'Edit agent' : 'Create agent'}
      </h2>

      <fieldset disabled={saving} className="space-y-5 disabled:opacity-60">
        <label className="block space-y-1">
          <span>Name</span>
          <input
            name="name"
            value={values.name}
            onChange={handleChange}
            maxLength={80}
            required
            className="w-full rounded border border-slate-300 p-2"
          />
        </label>

        <label className="block space-y-1">
          <span>Instructions</span>
          <textarea
            name="instructions"
            value={values.instructions}
            onChange={handleChange}
            maxLength={8000}
            rows={5}
            className="w-full rounded border border-slate-300 p-2"
          />
        </label>

        <fieldset className="space-y-2">
          <legend className="font-medium">Tool permissions</legend>
          {permissions.map(([name, label]) => (
            <label key={name} className="flex items-center gap-2">
              <input
                type="checkbox"
                name={name}
                checked={values[name]}
                onChange={handleChange}
              />
              {label}
            </label>
          ))}
        </fieldset>

        <p className="text-sm text-slate-600">
          Sending email and creating events always require your approval.
          Document search only uses documents you explicitly assign to this agent.
        </p>

        {error && <p role="alert" className="text-red-700">{error}</p>}

        <div className="flex gap-3">
          <button type="submit" className="rounded bg-slate-900 px-4 py-2 text-white">
            {saving ? 'Saving…' : 'Save agent'}
          </button>
          <button type="button" onClick={onCancel} className="px-4 py-2">
            Cancel
          </button>
        </div>
      </fieldset>
    </form>
  );
}
