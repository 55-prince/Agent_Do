// Ask the backend which account owns the browser's HttpOnly session cookie.
export async function fetchCurrentSession() {
  const response = await fetch('/api/session', {
    credentials: 'same-origin',
  });

  if (response.status === 401) {
    return null;
  }

  if (!response.ok) {
    throw new Error('Could not load the current session.');
  }

  return response.json();
}

// Revoke the current session using its separate CSRF token.
export async function requestLogout(csrfToken) {
  const response = await fetch('/api/session/logout', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'x-csrf-token': csrfToken },
  });

  if (!response.ok) {
    throw new Error('Could not sign out.');
  }
}
