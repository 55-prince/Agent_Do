const publicMessage = 'An unexpected error occurred.';

// Send safe responses for known body errors and unexpected server failures.
export function handleError(_error, _request, response, next) {
  if (response.headersSent) {
    next(new Error(publicMessage));
    return;
  }

  if (_error?.type === 'entity.parse.failed') {
    response.status(400).json({ message: 'Malformed JSON body.' });
    return;
  }

  if (_error?.type === 'entity.too.large') {
    response.status(413).json({ message: 'Request body is too large.' });
    return;
  }

  console.error('Unhandled request error.');
  response.status(500).json({ message: publicMessage });
}
