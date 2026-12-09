import type { Queryable } from '../db/database.js';

export async function demoSearch(db:Queryable,workspace:string,query:string) {
  const sent=/\bin:sent\b/i.test(query), unread=/\bis:unread\b/i.test(query);
  const words=(query.replace(/\b(?:in:\w+|is:\w+|from:|subject:)/gi,'').replaceAll('"','').trim().match(/[^\s]+/g)??[]).slice(0,8);
  const result=await db.query<{fictional:boolean}>(`SELECT id,thread_id AS "threadId",sender,recipients,subject,body AS text,sent_at AS "sentAt",labels,fictional
    FROM demo_emails e WHERE workspace_id=$1 AND (NOT $2::boolean OR 'SENT'=ANY(labels)) AND (NOT $3::boolean OR 'UNREAD'=ANY(labels))
    AND NOT EXISTS(SELECT 1 FROM unnest($4::text[]) word WHERE position(lower(word) IN lower(concat_ws(' ',e.subject,e.body,e.sender)))=0)
    ORDER BY sent_at DESC LIMIT 12`,[workspace,sent,unread,words]);
  return {value:result.rows,fictional:result.rows.every(row=>row.fictional)};
}

export async function demoThread(db:Queryable,workspace:string,id:string) {
  const result=await db.query<{fictional:boolean}>(`SELECT id,thread_id AS "threadId",sender,recipients,subject,body AS text,sent_at AS "sentAt",labels,fictional
    FROM demo_emails WHERE workspace_id=$1 AND thread_id=$2 ORDER BY sent_at LIMIT 12`,[workspace,id]);
  return {value:result.rows,fictional:result.rows.every(row=>row.fictional)};
}

export async function demoCalendar(db:Queryable,workspace:string,start:string,end:string,busy=false) {
  const result=await db.query<{fictional:boolean}>(`SELECT ${busy?'starts_at AS start,ends_at AS end':'id,title AS summary,description,starts_at AS start,ends_at AS end,time_zone AS "timeZone",attendees'},fictional
   FROM demo_events WHERE workspace_id=$1 AND starts_at<$3 AND ends_at>$2 ORDER BY starts_at LIMIT ${busy?100:25}`,[workspace,start,end]);
  return {value:result.rows,fictional:busy||result.rows.every(row=>row.fictional)};
}
