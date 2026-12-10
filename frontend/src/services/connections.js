// Load connection status without receiving Google access or refresh tokens.
export async function fetchConnectionStatuses() {
  const response = await fetch('/api/google/connections', {
    credentials: 'same-origin',
  });
  const data = await response.json().catch(() => null);

  if (!response.ok) {
    const error = new Error(
      response.status === 401
        ? 'Your session expired. Sign in again.'
        : data?.message ?? 'Could not load Google connections.',
    );
    error.status = response.status;
    throw error;
  }

  if (!data?.connections) {
    throw new Error('The server returned an unreadable response.');
  }

  return data.connections;
}

// Ask Express to start consent for one Google tool.
export async function beginGoogleConnection(service, csrfToken) {
  if (service !== 'gmail' && service !== 'calendar') {
    throw new Error('Unknown Google service.');
  }

  const response = await fetch(`/auth/google/connections/${service}/start`, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'x-csrf-token': csrfToken },
  });
  const data = await response.json().catch(() => null);

  if (!response.ok) {
    const error = new Error(
      response.status === 401
        ? 'Your session expired. Sign in again.'
        : data?.message ?? 'Could not start Google connection.',
    );
    error.status = response.status;
    throw error;
  }

  if (!data?.url) {
    throw new Error('The server returned an unreadable response.');
  }

  return data.url;
}

// Disconnect one Google tool using the current session's CSRF token.
export async function disconnectGoogleConnection(service, csrfToken) {
  if (service !== 'gmail' && service !== 'calendar') {
    throw new Error('Unknown Google service.');
  }

  const response = await fetch(`/api/google/connections/${service}`, {
    method: 'DELETE',
    credentials: 'same-origin',
    headers: { 'x-csrf-token': csrfToken },
  });
  const data = await response.json().catch(() => null);

  if (!response.ok) {
    const error = new Error(
      response.status === 401
        ? 'Your session expired. Sign in again.'
        : data?.message ?? 'Could not disconnect Google.',
    );
    error.status = response.status;
    throw error;
  }

  return data.connection;
}

// Save or withdraw explicit processing consent for one connected Google tool.
export async function setGoogleProcessingConsent(service, approved, csrfToken) {
  if (service !== 'gmail' && service !== 'calendar') {
    throw new Error('Unknown Google service.');
  }

  const response = await fetch(`/api/google/connections/${service}/consent`, {
    method: 'PUT',
    credentials: 'same-origin',
    headers: {
      'content-type': 'application/json',
      'x-csrf-token': csrfToken,
    },
    body: JSON.stringify({ approved }),
  });
  const data = await response.json().catch(() => null);

  if (!response.ok) {
    const error = new Error(
      response.status === 401
        ? 'Your session expired. Sign in again.'
        : data?.message ?? 'Could not change processing consent.',
    );
    error.status = response.status;
    throw error;
  }

  return data.connection;
}
