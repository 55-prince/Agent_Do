import { googleRequestTimeoutMs, retryTransientGoogle } from './googleHttpsAgent.js';

const timeout = googleRequestTimeoutMs();

// Decode a plain-text Gmail part without retaining attachments or HTML.
function plainText(part) {
  if (part.mimeType === 'text/plain' && part.body?.data) {
    return Buffer.from(part.body.data.slice(0, 12000), 'base64url').toString('utf8');
  }
  return (part.parts ?? []).map(plainText).join('\n').slice(0, 6001);
}

// Validate a short, positive Calendar search window.
function checkWindow(from, to) {
  const start = Date.parse(from);
  const end = Date.parse(to);
  if (!Number.isFinite(start) || !Number.isFinite(end) ||
      end <= start || end - start > 14 * 86400000) {
    throw new Error('Choose a positive Calendar window of at most 14 days.');
  }
}

// Search a bounded set of Gmail messages.
export async function searchEmails(client, { query }) {
  const response = await retryTransientGoogle(() => client.request({
    url: 'https://gmail.googleapis.com/gmail/v1/users/me/messages',
    params: { q: query, maxResults: 5 }, timeout,
  }));
  return (response.data.messages ?? []).slice(0, 5).map(({ id, threadId }) => ({ id, threadId }));
}

// Read one message and return only selected metadata and bounded plain text.
export async function getEmail(client, { id }) {
  const response = await retryTransientGoogle(() => client.request({
    url: `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(id)}`,
    params: { format: 'full' }, timeout,
  }));
  const message = response.data;
  const headers = Object.fromEntries((message.payload?.headers ?? [])
    .filter(({ name }) => ['from', 'to', 'subject', 'date'].includes(name.toLowerCase()))
    .map(({ name, value }) => [name.toLowerCase(), value.slice(0, 300)]));
  const body = plainText(message.payload ?? {});
  return {
    id: message.id, threadId: message.threadId, headers,
    body: body.slice(0, 6000),
    truncated: body.length > 6000 || (message.sizeEstimate ?? 0) > 9000,
  };
}

// Read a bounded Calendar event list.
export async function getCalendarEvents(client, { from, to }) {
  checkWindow(from, to);
  const response = await retryTransientGoogle(() => client.request({
    url: 'https://www.googleapis.com/calendar/v3/calendars/primary/events',
    params: { timeMin: from, timeMax: to, singleEvents: true,
      orderBy: 'startTime', maxResults: 30 }, timeout,
  }));
  return (response.data.items ?? []).slice(0, 30).map((event) => ({
    id: event.id, title: (event.summary ?? '').slice(0, 200),
    start: event.start, end: event.end, status: event.status,
  }));
}

// Ask Google's FreeBusy endpoint for unavailable intervals.
export async function getCalendarAvailability(client, { from, to }) {
  checkWindow(from, to);
  const response = await retryTransientGoogle(() => client.request({
    url: 'https://www.googleapis.com/calendar/v3/freeBusy',
    method: 'POST', data: { timeMin: from, timeMax: to, items: [{ id: 'primary' }] },
    timeout,
  }));
  return (response.data.calendars?.primary?.busy ?? []).slice(0, 100);
}
