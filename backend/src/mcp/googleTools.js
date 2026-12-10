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
        return { isError: true, content: [{ type: 'text', text: 'Tool permission changed.' }] };
      }
      const args = definition.parameters.parse(rawArguments);
      let result;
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
        let stage = 'credentials';
        try {
          const { client } = await prepareGoogleApiClient(db, {
            workspaceId: toolContext.workspaceId, mode: 'live', service: definition.service,
          });
          stage = 'google_request';
          if (name === 'gmail_search') result = await searchEmails(client, args);
          if (name === 'gmail_get_message') result = await getEmail(client, args);
          if (name === 'calendar_events') result = await getCalendarEvents(client, args);
          if (name === 'calendar_free_busy') result = await getCalendarAvailability(client, args);
        } catch (error) {
          console.error('Live Google MCP read failed.', {
            tool: name,
            stage,
            reason: error instanceof GoogleConnectionUnavailableError ? error.message : undefined,
            name: error.name,
            code: typeof error.code === 'string' && /^[A-Z_]{1,40}$/.test(error.code)
              ? error.code : undefined,
            status: Number.isInteger(error.response?.status) ? error.response.status : undefined,
          });
          throw error;
        }
      }
      return { content: [{ type: 'text', text: JSON.stringify(result) }] };
    });
  }
}
