import { z } from 'zod';

export const permissions = z.object({ gmailRead: z.boolean(), gmailSend: z.boolean(), calendarRead: z.boolean(), calendarCreate: z.boolean(), documentSearch: z.boolean() });
export type Permissions = z.infer<typeof permissions>;
export const agentConfig = z.object({ name: z.string().trim().min(1).max(80), instructions: z.string().max(3000), permissions, documentIds: z.array(z.uuid()).max(150) });
export type AgentConfig = z.infer<typeof agentConfig>;
export const actionStatus = z.enum(['pending','executing','successful','failed','rejected','unconfirmed']);
export type ActionStatus = z.infer<typeof actionStatus>;
export const emailPayload = z.object({ to: z.array(z.email()).min(1).max(10), subject: z.string().trim().min(1).max(250).regex(/^[^\r\n]+$/), body: z.string().trim().min(1).max(6000), threadId: z.string().regex(/^[\w-]{1,100}$/).optional() }).strict();
export const calendarPayload = z.object({ title: z.string().trim().min(1).max(200), description: z.string().max(4000).optional(),
  start: z.iso.datetime({ offset: true }), end: z.iso.datetime({ offset: true }), timeZone: z.string().max(100),
  attendees: z.array(z.email()).max(10).optional(), notifyGuests: z.boolean().optional(),
}).strict();
export const meetingProposal = calendarPayload.extend({ followUp: z.object({ to: z.array(z.email()).min(1).max(10), instructions: z.string().max(500) }).strict().optional() });
export type EmailPayload = z.infer<typeof emailPayload>;
export type CalendarPayload = z.infer<typeof calendarPayload>;
export type ActionType = 'gmail.send' | 'calendar.create';
export const citationSchema = z.object({ id: z.string(), documentId: z.uuid(), documentName: z.string(), page: z.number().nullable(), heading: z.string().nullable(), lowConfidence: z.boolean() });
export type Citation = z.infer<typeof citationSchema>;
export const sourceSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('document'), id: z.uuid() }),
  z.object({ kind: z.literal('google'), service: z.enum(['gmail','calendar']), version: z.number() }),
]);
export type Source = z.infer<typeof sourceSchema>;
export const workspaceInput = z.object({ timeZone: z.string().min(1).max(100).refine(value => {
  try { new Intl.DateTimeFormat('en', { timeZone: value }); return true; } catch { return false; }
}) });
export const chatInput = z.object({ message: z.string().trim().min(1).max(6000), requestId: z.uuid(), fictional: z.boolean().optional() });
