const publicMessage = 'An unexpected error occurred.';

export function handleError(_error, _request, response, next) {
  console.error('Unhandled request error.');

  if (response.headersSent) {
    next(new Error(publicMessage));
    return;
  }

  response.status(500).json({ message: publicMessage });
}
