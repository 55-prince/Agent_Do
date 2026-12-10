// Convert a document API failure into a readable frontend error.
async function documentRequest(path, options = {}) {
  const response = await fetch(`/api/documents${path}`, {
    credentials: 'same-origin', ...options,
  });
  if (!response.ok) {
    const data = await response.json().catch(() => null);
    const error = new Error(data?.message ?? 'Document request failed.');
    error.status = response.status;
    throw error;
  }
  return response;
}

// Load this workspace's private document library.
export async function fetchDocuments() {
  return (await (await documentRequest('')).json()).documents;
}

// Upload one original file through the protected backend.
export async function uploadDocument(file, csrfToken) {
  const kind = file.name.toLowerCase().endsWith('.pdf') ? 'pdf' : 'markdown';
  const response = await documentRequest(`?kind=${kind}`, {
    method: 'POST',
    headers: {
      'content-type': kind === 'pdf' ? 'application/pdf' : 'text/markdown',
      'x-document-name': encodeURIComponent(file.name),
      'x-csrf-token': csrfToken,
    },
    body: file,
  });
  return (await response.json()).id;
}

// Retry indexing an already uploaded private document.
export async function retryDocument(id, csrfToken) {
  await documentRequest(`/${id}/retry`, {
    method: 'POST', headers: { 'x-csrf-token': csrfToken },
  });
}

// Delete one original and its indexed content.
export async function deleteDocument(id, csrfToken) {
  await documentRequest(`/${id}`, {
    method: 'DELETE', headers: { 'x-csrf-token': csrfToken },
  });
}
