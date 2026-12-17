import {
  GoogleConnectionUnavailableError,
  prepareGoogleApiClient,
} from '../services/googleCredentialService.js';
import { createPendingAction } from '../repositories/actionsRepository.js';
import {
  getCalendarAvailability, getCalendarEvents, getEmail, searchEmails,
} from '../integrations/google/googleReadTools.js';
import { toolDefinitions } from './toolDefinitions.js';
import {
  getDemoAvailability, getDemoEmail, getDemoEvents, searchDemoEmails,
} from '../integrations/demo/demoReadTools.js';

// Check that a timestamp's offset matches its named time zone on that date.
function matchesTimeZone(value, timeZone) {
  const supplied = value.match(/(Z|[+-]\d{2}:\d{2})$/)?.[1];
  const shown = new Intl.DateTimeFormat('en-US', {
    timeZone, timeZoneName: 'shortOffset',
  }).formatToParts(new Date(value)).find((part) => part.type === 'timeZoneName')?.value;
  const zone = /^GMT(?:([+-])(\d{1,2})(?::(\d{2}))?)?$/.exec(shown ?? '');
  if (!zone || !supplied) return false;
  const expected = zone[1]
    ? (zone[1] === '-' ? -1 : 1) * (Number(zone[2]) * 60 + Number(zone[3] ?? 0))
    : 0;
  const actual = supplied === 'Z' ? 0 :
    (supplied[0] === '-' ? -1 : 1) *
      (Number(supplied.slice(1, 3)) * 60 + Number(supplied.slice(4, 6)));
  return actual === expected;
}

// Validate an event's duration and IANA time zone before storing its proposal.
function validateEvent(event) {
  const startsAt = Date.parse(event.startsAt);
  const endsAt = Date.parse(event.endsAt);
  if (endsAt <= startsAt || endsAt - startsAt > 8 * 3600000) {
    throw new Error('Event duration must be positive and at most eight hours.');
  }
  try {
    new Intl.DateTimeFormat('en', { timeZone: event.timeZone });
  } catch {
    throw new Error('Invalid event time zone.');
  }
  if (!matchesTimeZone(event.startsAt, event.timeZone) ||
      !matchesTimeZone(event.endsAt, event.timeZone)) {
    throw new Error('Event time offset does not match its time zone.');
  }
}

// Map Google or proposal errors into safe user-facing messages without PII.
function safeGoogleToolError(error, service) {
  if (error instanceof GoogleConnectionUnavailableError) {
    return service === 'calendar'
      ? `Google Calendar: ${error.message} Open Account & Usage to reconnect.`
      : `Gmail: ${error.message} Open Account & Usage to reconnect.`;
  }
  const knownMessages = [
    'Choose a positive Calendar window',
    'Event duration must be positive',
    'Invalid event time zone',
    'Event time offset does not match',
    'Action proposal is not permitted',
    'A different action was already proposed',
  ];
  if (knownMessages.some((prefix) => error?.message?.startsWith(prefix))) {
    return error.message;
  }
  const label = service === 'gmail' ? 'Gmail' : 'Google Calendar';
  const status = error?.response?.status;
  if (status === 401) return `${label} authorization expired (HTTP 401). Reconnect ${label} in Account & Usage.`;
  if (status === 403) return `${label} denied access (HTTP 403). Check permissions or reconnect in Account & Usage.`;
  if (status === 429) return `${label} rate-limited the request (HTTP 429). Please wait a moment and try again.`;
  if (Number.isInteger(status) && status >= 500) {
    return `${label} returned a temporary server error (HTTP ${status}). Please try again.`;
  }
  const code = typeof error?.code === 'string' && /^[A-Z0-9_]{1,40}$/.test(error.code)
    ? error.code : null;
  if (code) return `Could not reach ${label} (${code}). Please try again.`;
  return `Could not complete the ${label} tool request. Please try again.`;
}

// Register the same permitted tool names for Live and Demo providers.
export function registerGoogleTools(server, db, toolContext, getToolContext, current) {
  for (const [name, definition] of Object.entries(toolDefinitions)) {
    if (!definition.service) continue;
    if (!current[definition.permission] || !current[`${definition.service}_ready`]) continue;
    server.registerTool(name, {
      description: definition.description,
      inputSchema: definition.parameters,
    }, async (rawArguments) => {
      const latest = await getToolContext(db, toolContext);
      if (!latest || !latest[definition.permission] ||
          !latest[`${definition.service}_ready`]) {
        return { isError: true, content: [{ type: 'text', text: 'Tool permission changed. Check agent switches and AI processing consent.' }] };
      }
      const args = definition.parameters.parse(rawArguments);
      let result;
      let stage = 'execution';
      try {
        if (name.startsWith('gmail_propose') || name.startsWith('calendar_propose')) {
          if (name === 'calendar_propose_create') validateEvent(args);
          result = {
            actionId: await createPendingAction(db, { ...toolContext, mode: latest.mode },
              definition.service,
              name === 'gmail_propose_send' ? 'gmail.send' : 'calendar.create',
              definition.permission, args),
            status: 'pending_approval',
            dataClass: toolContext.dataClass,
          };
        } else if (latest.mode === 'demo') {
          if (name === 'gmail_search') result = await searchDemoEmails(db, toolContext.workspaceId, args);
          if (name === 'gmail_get_message') result = await getDemoEmail(db, toolContext.workspaceId, args);
          if (name === 'calendar_events') result = await getDemoEvents(db, toolContext.workspaceId, args);
          if (name === 'calendar_free_busy') result = await getDemoAvailability(db, toolContext.workspaceId, args);
        } else {
          stage = 'credentials';
          const { client } = await prepareGoogleApiClient(db, {
            workspaceId: toolContext.workspaceId, mode: 'live', service: definition.service,
          });
          stage = 'google_request';
          if (name === 'gmail_search') result = await searchEmails(client, args);
          if (name === 'gmail_get_message') result = await getEmail(client, args);
          if (name === 'calendar_events') result = await getCalendarEvents(client, args);
          if (name === 'calendar_free_busy') result = await getCalendarAvailability(client, args);
        }
        return { content: [{ type: 'text', text: JSON.stringify(result) }] };
      } catch (error) {
        if (latest.mode !== 'demo') {
          console.error('Live Google MCP read failed.', {
            tool: name,
            stage,
            reason: error instanceof GoogleConnectionUnavailableError ? error.message : undefined,
            name: error.name,
            code: typeof error.code === 'string' && /^[A-Z_]{1,40}$/.test(error.code)
              ? error.code : undefined,
            status: Number.isInteger(error.response?.status) ? error.response.status : undefined,
          });
        }
        return { isError: true, content: [{ type: 'text', text: safeGoogleToolError(error, definition.service) }] };
      }
    });
  }
}
