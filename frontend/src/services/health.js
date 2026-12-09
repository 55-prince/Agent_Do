export async function checkBackendHealth() {
  const response = await fetch('/healthz', {
    signal: AbortSignal.timeout(5000),
  });

  if (!response.ok) {
    return false;
  }

  const { status } = await response.json();
  return status === 'ok';
}
