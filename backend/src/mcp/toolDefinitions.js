import { z } from 'zod';

const dateTime = z.iso.datetime({ offset: true });
const email = z.email();

export const toolDefinitions = {
  gmail_search: {
    description: 'Search Gmail for up to five message IDs and short snippets.',
    permission: 'gmail_read', service: 'gmail',
    parameters: z.object({ query: z.string().trim().min(1).max(200) }),
  },
  gmail_get_message: {
    description: 'Read one Gmail message, including bounded plain-text content.',
    permission: 'gmail_read', service: 'gmail',
    parameters: z.object({ id: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/) }),
  },
  calendar_events: {
    description: 'Read Calendar events within a bounded time window.',
    permission: 'calendar_read', service: 'calendar',
    parameters: z.object({ from: dateTime, to: dateTime }),
  },
  calendar_free_busy: {
    description: 'Check busy intervals on the primary Calendar.',
    permission: 'calendar_read', service: 'calendar',
    parameters: z.object({ from: dateTime, to: dateTime }),
  },
  gmail_propose_send: {
    description: 'Save a standalone email proposal for approval. For booking confirmations, use calendar_propose_create with confirmationEmail instead. This does not send email.',
    permission: 'gmail_send', service: 'gmail',
    parameters: z.object({
      to: email, subject: z.string().trim().min(1).max(200),
      body: z.string().trim().min(1).max(10000),
    }),
  },
  calendar_propose_create: {
    description: 'Save an event proposal for approval. This does not create an event.',
    permission: 'calendar_create', service: 'calendar',
    parameters: z.object({
      title: z.string().trim().min(1).max(200),
      startsAt: dateTime, endsAt: dateTime,
      timeZone: z.string().trim().min(1).max(100),
      attendees: z.array(email).max(10).default([]),
      confirmationEmail: z.object({
        to: email,
        subject: z.string().trim().min(1).max(200),
      }).optional(),
    }),
  },
  document_search: {
    description: 'Search only documents assigned to this agent; cite returned page or section markers.',
    permission: 'document_search',
    parameters: z.object({ query: z.string().trim().min(1).max(200) }),
  },
};
