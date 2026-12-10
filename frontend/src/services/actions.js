// Load persisted cards for one chat.
export async function fetchActions(chatId) {
  const response = await fetch(`/api/actions/chats/${chatId}`, { credentials: 'same-origin' });
  if (!response.ok) throw new Error('Could not load approval cards.');
  return (await response.json()).actions;
}

// Send only an action ID and decision; the server owns the approved payload.
export async function decideAction(actionId, decision, csrfToken) {
  if (!['approve', 'reject', 'recover'].includes(decision)) {
    throw new Error('Invalid decision.');
  }
  const response = await fetch(`/api/actions/${actionId}/${decision}`, {
    method: 'POST', credentials: 'same-origin',
    headers: { 'x-csrf-token': csrfToken },
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.message ?? 'Decision failed.');
  return data.action;
}
