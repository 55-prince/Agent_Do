// Validate a bounded Calendar read window shared by Demo tools.
function checkWindow({ from, to }) {
  const start = Date.parse(from);
  const end = Date.parse(to);
  if (!Number.isFinite(start) || !Number.isFinite(end) ||
      end <= start || end - start > 14 * 86400000) {
    throw new Error('Choose a Calendar window of at most fourteen days.');
  }
}

// Search only the current Demo workspace's synthetic inbox and sent messages.
export async function searchDemoEmails(db, workspaceId, { query }) {
  const unreadOnly = /\bis:unread\b/i.test(query);
  const sentOnly = /\bin:sent\b/i.test(query);
  const terms = query.replace(/\b(from|subject):/gi, '').replace(/\b(?:is:unread|in:sent)\b/gi, '').split(/\s+/)
    .map((term) => term.replace(/[^\p{L}\p{N}@.-]/gu, ''))
    .filter((term) => term.length > 2).slice(0, 8);
  const result = await db.query(
    `SELECT id, thread_id AS "threadId", fictional
     FROM agentdo.demo_emails
     WHERE workspace_id = $1 AND (NOT $3::boolean OR 'UNREAD' = ANY(labels))
       AND (NOT $4::boolean OR 'SENT' = ANY(labels))
       AND ($2::text[] = '{}' OR EXISTS (
       SELECT 1 FROM unnest($2::text[]) term
       WHERE subject ILIKE '%' || term || '%'
          OR body ILIKE '%' || term || '%'
          OR sender ILIKE '%' || term || '%'
     )) ORDER BY sent_at DESC LIMIT 5`,
    [workspaceId, terms, unreadOnly, sentOnly],
  );
  return { messages: result.rows.map(({ id, threadId }) => ({ id, threadId })),
    dataClass: result.rows.every((row) => row.fictional) ? 'fictional' : 'private' };
}

// Read one bounded Demo email without crossing workspace boundaries.
export async function getDemoEmail(db, workspaceId, { id }) {
  const result = await db.query(
    `SELECT id, thread_id AS "threadId", sender, recipients, subject, body,
            sent_at AS "sentAt", fictional
     FROM agentdo.demo_emails
     WHERE workspace_id = $1 AND id::text = $2`,
    [workspaceId, id],
  );
  const email = result.rows[0];
  if (!email) return { message: 'Email not found.', dataClass: 'fictional' };
  return {
    id: email.id, threadId: email.threadId,
    headers: { from: email.sender, to: email.recipients.join(', '),
      subject: email.subject, date: email.sentAt.toISOString() },
    body: email.body.slice(0, 6000), truncated: email.body.length > 6000,
    dataClass: email.fictional ? 'fictional' : 'private',
  };
}

// List only Demo events in the requested time window.
export async function getDemoEvents(db, workspaceId, args) {
  checkWindow(args);
  const result = await db.query(
    `SELECT id, title, starts_at AS "startsAt", ends_at AS "endsAt",
            time_zone AS "timeZone", attendees, fictional
     FROM agentdo.demo_events
     WHERE workspace_id = $1 AND starts_at < $3 AND ends_at > $2
     ORDER BY starts_at LIMIT 30`,
    [workspaceId, args.from, args.to],
  );
  return { events: result.rows.map((event) => ({
    id: event.id, title: event.title,
    start: { dateTime: event.startsAt, timeZone: event.timeZone },
    end: { dateTime: event.endsAt, timeZone: event.timeZone },
    attendees: event.attendees,
  })), dataClass: result.rows.every((row) => row.fictional) ? 'fictional' : 'private' };
}

// Return busy intervals from the mutable Demo Calendar.
export async function getDemoAvailability(db, workspaceId, args) {
  checkWindow(args);
  const result = await db.query(
    `SELECT starts_at AS start, ends_at AS "end", fictional
     FROM agentdo.demo_events
     WHERE workspace_id = $1 AND starts_at < $3 AND ends_at > $2
     ORDER BY starts_at LIMIT 100`,
    [workspaceId, args.from, args.to],
  );
  return { busy: result.rows.map(({ start, end }) => ({ start, end })),
    dataClass: result.rows.every((row) => row.fictional) ? 'fictional' : 'private' };
}
