const timeout = Number(process.env.GOOGLE_REQUEST_TIMEOUT_MS ?? 15000);

// Confirm that the retrieved event matches the exact approved meeting.
function matchesEvent(event, payload) {
  return event.summary === payload.title &&
    Date.parse(event.start?.dateTime) === Date.parse(payload.startsAt) &&
    Date.parse(event.end?.dateTime) === Date.parse(payload.endsAt) &&
    event.start?.timeZone === payload.timeZone &&
    event.end?.timeZone === payload.timeZone &&
    JSON.stringify((event.attendees ?? []).map(({ email }) => email).sort()) ===
      JSON.stringify([...payload.attendees].sort());
}

// Ask FreeBusy for the approved time range and reject missing or invalid results.
export async function isCalendarSlotFree(client, payload) {
  const response = await client.request({
    url: 'https://www.googleapis.com/calendar/v3/freeBusy', method: 'POST',
    data: { timeMin: payload.startsAt, timeMax: payload.endsAt,
      items: [{ id: 'primary' }] }, timeout,
  });
  const calendar = response.data.calendars?.primary;
  if (!calendar || !Array.isArray(calendar.busy) || calendar.errors?.length) {
    throw new Error('Calendar availability could not be confirmed.');
  }
  return calendar.busy.length === 0;
}

// Look up the previously assigned event ID after a timeout or interruption.
export async function findCalendarEvent(client, eventId, payload) {
  try {
    const response = await client.request({
      url: `https://www.googleapis.com/calendar/v3/calendars/primary/events/${eventId}`,
      timeout,
    });
    return matchesEvent(response.data, payload)
      ? { found: true, providerId: response.data.id }
      : { found: true, mismatch: true };
  } catch (error) {
    if (error.response?.status === 404) return { found: false };
    throw error;
  }
}

// Create an event with only its persisted ID and approved details.
export async function createCalendarEvent(client, eventId, payload) {
  const response = await client.request({
    url: 'https://www.googleapis.com/calendar/v3/calendars/primary/events',
    method: 'POST',
    params: { sendUpdates: 'all' },
    data: {
      id: eventId, summary: payload.title,
      start: { dateTime: payload.startsAt, timeZone: payload.timeZone },
      end: { dateTime: payload.endsAt, timeZone: payload.timeZone },
      attendees: payload.attendees.map((email) => ({ email })),
    }, timeout,
  });
  if (!matchesEvent(response.data, payload)) {
    throw new Error('Created event did not match the approved payload.');
  }
  return response.data.id;
}

// Build one plain-text RFC 2822 message using the persisted Message-ID.
export function buildEmail(sender, messageId, payload) {
  const subject = Buffer.from(payload.subject).toString('base64');
  const body = Buffer.from(payload.body).toString('base64').match(/.{1,76}/g)?.join('\r\n') ?? '';
  const mime = [
    `From: ${sender}`,
    `To: ${payload.to}`,
    `Subject: =?UTF-8?B?${subject}?=`,
    `Message-ID: ${messageId}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '', body,
  ].join('\r\n');
  return Buffer.from(mime).toString('base64url');
}

// Search Sent using the Message-ID saved before the send call.
export async function findSentEmail(client, messageId) {
  const response = await client.request({
    url: 'https://gmail.googleapis.com/gmail/v1/users/me/messages',
    params: { q: `in:sent rfc822msgid:${messageId.slice(1, -1)}`, maxResults: 2 },
    timeout,
  });
  return (response.data.messages ?? [])[0]?.id ?? null;
}

// Send the approved MIME message once.
export async function sendEmail(client, sender, messageId, payload) {
  const response = await client.request({
    url: 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send',
    method: 'POST', data: { raw: buildEmail(sender, messageId, payload) }, timeout,
  });
  return response.data.id;
}
