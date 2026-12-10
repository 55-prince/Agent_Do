// Load quota totals from the active HttpOnly-cookie session.
export async function fetchUsage() {
  const response = await fetch('/api/session/usage', { credentials: 'same-origin' });
  if (!response.ok) throw new Error('Could not load usage allowances.');
  return response.json();
}
