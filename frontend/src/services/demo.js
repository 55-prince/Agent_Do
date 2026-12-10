// Start an anonymous Demo session through the same HttpOnly session boundary.
export async function startDemoSession() {
  const response = await fetch('/api/demo/start', {
    method: 'POST', credentials: 'same-origin',
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.message || 'Could not start Demo Mode.');
  return data;
}

// Replace the current Demo workspace data and rotate its browser session.
export async function resetDemoSession(csrfToken) {
  const response = await fetch('/api/demo/reset', {
    method: 'POST', credentials: 'same-origin',
    headers: { 'x-csrf-token': csrfToken },
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.message || 'Could not reset Demo Mode.');
  return data;
}

// Load sample prompts authored for the seeded fictional dataset.
export async function getDemoPrompts() {
  const response = await fetch('/api/demo/prompts', { credentials: 'same-origin' });
  if (!response.ok) return [];
  const data = await response.json();
  return data.prompts ?? [];
}
