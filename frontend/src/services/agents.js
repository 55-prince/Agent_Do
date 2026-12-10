// Send an agent request and turn server failures into readable UI errors.
async function agentRequest(path, options = {}) {
  const response = await fetch(`/api/agents${path}`, {
    credentials: 'same-origin',
    ...options,
  });
  const data = await response.json().catch(() => null);

  if (!response.ok) {
    const message = response.status === 401
      ? 'Your session expired. Sign in again.'
      : data?.message ?? 'Could not complete the agent request.';
    const error = new Error(message);
    error.status = response.status;
    throw error;
  }

  if (!data) {
    throw new Error('The server returned an unreadable response.');
  }

  return data;
}

// Load agents visible to the signed-in workspace.
export async function fetchAgents() {
  const data = await agentRequest('');
  return data.agents;
}

// Create an agent with the selected permissions.
export async function createAgent(values, csrfToken) {
  const data = await agentRequest('', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-csrf-token': csrfToken,
    },
    body: JSON.stringify(values),
  });

  return data.agent;
}

// Replace an existing agent's settings.
export async function updateAgent(id, values, csrfToken) {
  const data = await agentRequest(`/${id}`, {
    method: 'PUT',
    headers: {
      'content-type': 'application/json',
      'x-csrf-token': csrfToken,
    },
    body: JSON.stringify(values),
  });

  return data.agent;
}
