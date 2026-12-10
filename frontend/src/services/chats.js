// Detect browser fetch or SSE transport drops distinct from explicit aborts.
function isConnectionError(error) {
  if (!error || error.name === 'AbortError') return false;
  return error instanceof TypeError ||
    /network error|failed to fetch|load failed|networkerror/i.test(error.message ?? '');
}

// Send one authenticated chat request and explain a failed HTTP response.
async function chatRequest(path, options = {}) {
  let response;
  try {
    response = await fetch(`/api/chats${path}`, { credentials: 'same-origin', ...options });
  } catch (error) {
    if (isConnectionError(error)) {
      throw new Error('Connection to the server was interrupted. Please try again.');
    }
    throw error;
  }
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    const error = new Error(body?.message ?? 'Chat request failed.');
    error.status = response.status;
    throw error;
  }
  return response;
}

// List conversations for the current session.
export async function fetchChats() {
  return (await (await chatRequest('')).json()).chats;
}

// Create a conversation tied to one agent.
export async function createChat(agentId, csrfToken) {
  const response = await chatRequest('', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-csrf-token': csrfToken },
    body: JSON.stringify({ agentId }),
  });
  return (await response.json()).chat;
}

// Load a chat's saved transcript.
export async function fetchChat(id, signal) {
  return (await (await chatRequest(`/${id}`, signal ? { signal } : {})).json());
}

// Rename an owned conversation.
export async function renameChatRequest(id, title, csrfToken) {
  const response = await chatRequest(`/${id}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json', 'x-csrf-token': csrfToken },
    body: JSON.stringify({ title }),
  });
  return (await response.json()).chat;
}

// Delete an owned conversation.
export async function deleteChatRequest(id, csrfToken) {
  await chatRequest(`/${id}`, {
    method: 'DELETE',
    headers: { 'x-csrf-token': csrfToken },
  });
  return true;
}

// Read one stream chunk while unblocking immediately if the caller aborts.
function readChunk(reader, signal) {
  if (signal.aborted) {
    return Promise.reject(new DOMException('Aborted', 'AbortError'));
  }
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(new DOMException('Aborted', 'AbortError'));
    signal.addEventListener('abort', onAbort, { once: true });
    reader.read().then(
      (chunk) => {
        signal.removeEventListener('abort', onAbort);
        resolve(chunk);
      },
      (error) => {
        signal.removeEventListener('abort', onAbort);
        reject(error);
      },
    );
  });
}

// Parse progressive server-sent events from a guarded POST request.
export async function* sendChatMessage(id, content, csrfToken, signal, idleTimeoutMs = 30_000) {
  const streamAbort = new AbortController();
  let timedOut = false;
  let idleTimer;

  const resetIdleTimer = () => {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      timedOut = true;
      streamAbort.abort();
    }, idleTimeoutMs);
  };

  const onParentAbort = () => streamAbort.abort();
  if (signal?.aborted) streamAbort.abort();
  else signal?.addEventListener('abort', onParentAbort, { once: true });

  resetIdleTimer();
  let reader;
  try {
    const response = await chatRequest(`/${id}/messages`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-csrf-token': csrfToken },
      body: JSON.stringify({ requestId: crypto.randomUUID(), content }),
      signal: streamAbort.signal,
    });
    resetIdleTimer();
    reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    while (true) {
      const { done, value } = await readChunk(reader, streamAbort.signal);
      resetIdleTimer();
      buffer += decoder.decode(value ?? new Uint8Array(), { stream: !done });
      let boundary = buffer.indexOf('\n\n');
      while (boundary !== -1) {
        const block = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        const line = block.split('\n').find((part) => part.startsWith('data: '));
        if (line) yield JSON.parse(line.slice(6));
        boundary = buffer.indexOf('\n\n');
      }
      if (done) return;
    }
  } catch (error) {
    if (timedOut) {
      throw new Error('The server stopped responding. Please try again.');
    }
    if (isConnectionError(error)) {
      throw new Error('Connection to the server was interrupted. Please try again.');
    }
    throw error;
  } finally {
    clearTimeout(idleTimer);
    signal?.removeEventListener('abort', onParentAbort);
    if (reader) {
      if (streamAbort.signal.aborted) {
        void reader.cancel().catch(() => {}).finally(() => {
          try { reader.releaseLock(); } catch { /* stream still cancelling */ }
        });
      } else {
        await reader.cancel().catch(() => {});
        reader.releaseLock();
      }
    }
  }
}
