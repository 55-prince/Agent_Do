import MailComposer from 'nodemailer/lib/mail-composer/index.js';
import type { CalendarPayload, EmailPayload } from '../../../../shared/contracts/index.js';
import type { Config } from '../../config.js';
import type { Session } from '../../auth/sessions.js';
import type { GoogleIdentity } from '../../auth/google.js';
import { scopes } from '../../auth/google.js';
import { HttpError } from '../../errors.js';

export class GoogleResponseError extends Error {
  constructor(public status: number, public retryAfter: number) { super(`Google returned status ${status}`); }
}

type GmailMessage = { id: string; threadId: string; snippet?: string; internalDate?: string; labelIds?: string[];
  payload?: { headers?: Array<{name:string;value:string}>; mimeType?:string; body?:{data?:string}; parts?:GmailMessage['payload'][] } };
type CalendarEvent = { id:string; summary?:string; description?:string; start?:{dateTime?:string;date?:string;timeZone?:string};
  end?:{dateTime?:string;date?:string;timeZone?:string}; attendees?:Array<{email:string}>; htmlLink?:string; status?:string };

function headers(message: GmailMessage) { return Object.fromEntries((message.payload?.headers ?? []).map(header=>[header.name.toLowerCase(),header.value])); }
function bodyPart(payload: GmailMessage['payload'], mime: string): string {
  if (payload?.mimeType===mime && payload.body?.data) return Buffer.from(payload.body.data,'base64url').toString('utf8');
  for (const part of payload?.parts ?? []) { const body=bodyPart(part,mime); if (body) return body; }
  return '';
}

function normalize(message: GmailMessage) {
  const header=headers(message);
  const text=bodyPart(message.payload,'text/plain') || bodyPart(message.payload,'text/html').replace(/<[^>]*>/g,' ') || message.snippet || '';
  return {id:message.id,threadId:message.threadId,sender:header.from,recipients:header.to,subject:header.subject,
    sentAt:message.internalDate ? new Date(Number(message.internalDate)).toISOString() : undefined,labels:message.labelIds,text:text.slice(0,2200)};
}

function canonicalEmailList(addresses: string[]) { return [...addresses].map(value=>value.trim().toLowerCase()).sort().join(','); }
function headerEmails(header: string | undefined) { return header?.match(/[\w.!#$%&'*+/=?^`{|}~-]+@[\w.-]+\.[a-z]{2,}/gi) ?? []; }
const normalizedBody = (value: string) => value.replaceAll('\r\n','\n').trim();

export function calendarMatches(event: CalendarEvent, payload: CalendarPayload, id: string) {
  return event.id===id && event.status!=='cancelled' && event.summary===payload.title && (event.description??'')===(payload.description??'')
    && new Date(event.start?.dateTime ?? '').valueOf()===new Date(payload.start).valueOf()
    && new Date(event.end?.dateTime ?? '').valueOf()===new Date(payload.end).valueOf()
    && (!event.start?.timeZone || event.start.timeZone===payload.timeZone)
    && canonicalEmailList((event.attendees??[]).map(a=>a.email))===canonicalEmailList(payload.attendees??[]);
}

export function googleRest(config: Config, identity: GoogleIdentity, request: typeof fetch = fetch) {
  const inbox='https://gmail.googleapis.com/gmail/v1/users/me';
  const calendar='https://www.googleapis.com/calendar/v3';
  async function call<T>(token: string,url: string,body?:unknown) {
    const response=await request(url,{method:body===undefined?'GET':'POST',headers:{Authorization:`Bearer ${token}`,
      ...(body===undefined?{}:{'Content-Type':'application/json'})},signal:AbortSignal.timeout(config.google.timeout),redirect:'error',
      ...(body===undefined?{}:{body:JSON.stringify(body)})});
    if (!response.ok) {
      const delay=response.headers.get('retry-after');
      const retryAfter=delay && Number.isFinite(Number(delay)) ? Number(delay)*1000 : 0;
      await response.body?.cancel();
      throw new GoogleResponseError(response.status,retryAfter);
    }
    return response.json() as Promise<T>;
  }
  async function gmailSearch(session:Session,query:string) {
    const grant=await identity.access(session,'gmail',[scopes.gmailRead]);
    const list=await call<{messages?: Array<{id:string}>}>(grant.token,`${inbox}/messages?${new URLSearchParams({q:query,maxResults:'8'})}`);
    const messages=await Promise.all((list.messages??[]).map(row=>call<GmailMessage>(grant.token,`${inbox}/messages/${encodeURIComponent(row.id)}?format=full`)));
    return {value:messages.map(normalize),version:grant.grantVersion};
  }
  async function gmailThread(session:Session,id:string) {
    const grant=await identity.access(session,'gmail',[scopes.gmailRead]);
    const thread=await call<{messages?:GmailMessage[]}>(grant.token,`${inbox}/threads/${encodeURIComponent(id)}?format=full`);
    return {value:(thread.messages??[]).slice(-10).map(normalize),version:grant.grantVersion};
  }
  async function prepareSend(session:Session,payload:EmailPayload,messageId:string,grantVersion:number) {
    const grant=await identity.access(session,'gmail',[scopes.gmailSend],{expectedGrant:grantVersion});
    if (payload.threadId) throw new HttpError(422,'Live email sends support a new message. Leave the thread ID blank to send it.');
    const raw=await new MailComposer({from:session.email??undefined,to:payload.to,subject:payload.subject,text:payload.body,messageId:`<${messageId}>`}).compile().build();
    return () => call<{id:string;threadId:string}>(grant.token,`${inbox}/messages/send`,{raw:raw.toString('base64url')});
  }
  async function findSent(session:Session,payload:EmailPayload,messageId:string,grantVersion:number) {
    const grant=await identity.access(session,'gmail',[scopes.gmailRead],{expectedGrant:grantVersion});
    const params=new URLSearchParams({q:`rfc822msgid:<${messageId}>`,labelIds:'SENT',maxResults:'5'});
    const found=await call<{messages?:Array<{id:string}>}>(grant.token,`${inbox}/messages?${params}`);
    for (const item of found.messages??[]) {
      const message=await call<GmailMessage>(grant.token,`${inbox}/messages/${encodeURIComponent(item.id)}?format=full`);
      const header=headers(message);
      if (message.labelIds?.includes('SENT') && header['message-id']?.replace(/[<>]/g,'')===messageId && header.subject===payload.subject
        && canonicalEmailList(headerEmails(header.to))===canonicalEmailList(payload.to)
        && normalizedBody(bodyPart(message.payload,'text/plain'))===normalizedBody(payload.body)) return message.id;
    }
    return null;
  }
  async function calendarList(session:Session,start:string,end:string) {
    const grant=await identity.access(session,'calendar',[scopes.calendarRead]);
    const params=new URLSearchParams({timeMin:start,timeMax:end,singleEvents:'true',orderBy:'startTime',maxResults:'20'});
    const result=await call<{items?:CalendarEvent[]}>(grant.token,`${calendar}/calendars/primary/events?${params}`);
    return {value:(result.items??[]).map(({id,summary,description,start,end,htmlLink})=>({id,summary,description:description?.slice(0,1000),start,end,htmlLink})),version:grant.grantVersion};
  }
  async function calendarBusy(session:Session,start:string,end:string,grantVersion?:number) {
    const grant=await identity.access(session,'calendar',[scopes.calendarBusy],{expectedGrant:grantVersion});
    const result=await call<{calendars:Record<string,{busy:Array<{start:string;end:string}>;errors?:unknown[]}>}>(grant.token,`${calendar}/freeBusy`,
      {timeMin:start,timeMax:end,timeZone:session.timeZone,items:[{id:'primary'}]});
    const schedules=Object.values(result.calendars);
    if (!schedules.length || schedules.some(entry=>entry.errors?.length)) throw new HttpError(502,'Google Calendar availability could not be checked.');
    return {value:schedules.flatMap(entry=>entry.busy),version:grant.grantVersion};
  }
  async function prepareEvent(session:Session,payload:CalendarPayload,eventId:string,grantVersion:number) {
    const grant=await identity.access(session,'calendar',[scopes.calendarCreate,scopes.calendarBusy],{expectedGrant:grantVersion});
    return () => call<CalendarEvent>(grant.token,`${calendar}/calendars/primary/events?sendUpdates=${payload.notifyGuests?'all':'none'}`,
      { id:eventId,summary:payload.title,description:payload.description,start:{dateTime:payload.start,timeZone:payload.timeZone},
        end:{dateTime:payload.end,timeZone:payload.timeZone},attendees:payload.attendees?.map(email=>({email})) });
  }
  async function findEvent(session:Session,payload:CalendarPayload,eventId:string,grantVersion:number) {
    const grant=await identity.access(session,'calendar',[scopes.calendarCreate],{expectedGrant:grantVersion});
    try { const event=await call<CalendarEvent>(grant.token,`${calendar}/calendars/primary/events/${encodeURIComponent(eventId)}`);
      return {state:calendarMatches(event,payload,eventId)?'match':'mismatch',event} as const;
    } catch (error) { if (error instanceof GoogleResponseError && error.status===404) return {state:'missing' as const}; throw error; }
  }
  return {gmailSearch,gmailThread,prepareSend,findSent,calendarList,calendarBusy,prepareEvent,findEvent};
}
export type GoogleRest = ReturnType<typeof googleRest>;
