import { createServer } from 'node:http';
import { SignJWT, jwtVerify } from 'jose';
import { McpServer, createMcpHandler } from '@modelcontextprotocol/server';
import { toNodeHandler } from '@modelcontextprotocol/node';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { z } from 'zod';
import { emailPayload, meetingProposal } from '../../../shared/contracts/index.js';
import type { Source } from '../../../shared/contracts/index.js';
import type { Config, DataClass } from '../config.js';
import type { Database } from '../db/database.js';
import type { Session } from '../auth/sessions.js';
import { sessionById } from '../auth/sessions.js';
import { connection, scopes } from '../auth/google.js';
import type { GoogleRest } from '../integrations/google/rest.js';
import type { Documents } from '../documents/documents.js';
import type { Approvals } from '../approvals/actions.js';
import { getAgent } from '../agents/agents.js';
import { HttpError } from '../errors.js';
import { demoCalendar, demoSearch, demoThread } from '../demo/tools.js';
import { fictionalInput } from '../ai/providers.js';

const claims = z.discriminatedUnion('purpose',[
  z.object({purpose:z.literal('agent'),sessionId:z.uuid(),workspace:z.uuid(),agent:z.uuid(),run:z.uuid(),dataClass:z.enum(['fictional','private'])}),
  z.object({purpose:z.literal('execution'),sessionId:z.uuid(),workspace:z.uuid(),agent:z.uuid(),action:z.uuid(),lease:z.uuid()}),
]);
type Claim=z.infer<typeof claims>;
export type ToolResult={ value:unknown; sources:Source[]; dataClass:DataClass; proposal?:boolean; error?:string };
const timeWindow=z.object({start:z.iso.datetime({offset:true}),end:z.iso.datetime({offset:true})}).strict();

function validateWindow(start:string,end:string) {
  if (Date.parse(end)<=Date.parse(start)||Date.parse(end)-Date.parse(start)>31*86400000) throw new HttpError(422,'Use a Calendar window of up to 31 days.');
}

export async function mcpService(db:Database,config:Config,google:GoogleRest,docs:Documents,actions:Approvals) {
  const secret=new TextEncoder().encode(config.secrets.mcp);
  async function serverFor(claim:Claim,session:Session) {
    const agent=await getAgent(db,session.workspaceId,claim.agent);
    const server=new McpServer({name:'agentdo-tools',version:'0.1.0'});
    const result=(value:unknown,sources:Source[]=[],dataClass:DataClass='fictional',proposal=false)=>({value,sources,dataClass,proposal});
    function tool<T extends z.ZodType>(name:string,description:string,schema:T,handler:(args:z.infer<T>)=>Promise<ToolResult>) {
      server.registerTool(name,{description,inputSchema:schema},async (input)=>{
        try {
          const value=await handler(schema.parse(input));
          return {content:[{type:'text' as const,text:JSON.stringify(value)}],structuredContent:value};
        } catch (error) {
          const value:ToolResult={value:null,sources:[],dataClass:'fictional',error:error instanceof HttpError?error.message:'The tool could not complete the request.'};
          return {content:[{type:'text' as const,text:JSON.stringify(value)}],structuredContent:value,isError:true};
        }
      });
    }
    if (claim.purpose==='execution') {
      tool('execute_approved_action','Execute only the database-bound approved action.',z.object({actionId:z.uuid()}).strict(),async ({actionId})=>{
        if (claim.action!==actionId) throw new HttpError(403,'The execution token is for a different action.');
        await actions.execute(session,actionId,claim.lease);
        return result({processed:true});
      });
      return server;
    }
    const run=await db.query(`SELECT r.id FROM chat_runs r JOIN chats c ON c.workspace_id=r.workspace_id AND c.id=r.chat_id
      WHERE r.workspace_id=$1 AND r.id=$2 AND c.agent_id=$3 AND r.state='running'`,[session.workspaceId,claim.run,agent.id]);
    if (!run.rowCount) throw new HttpError(403,'The agent run is not active.');
    const gmail=session.mode==='live'?await connection(db,session.workspaceId,'gmail'):undefined;
    const calendar=session.mode==='live'?await connection(db,session.workspaceId,'calendar'):undefined;
    function allowed(service:'gmail'|'calendar',required:string[]) {
      if (session.mode==='demo') return true;
      const grant=service==='gmail'?gmail:calendar;
      return grant?.status==='connected'&&required.every(scope=>grant.scopes.includes(scope));
    }
    if (agent.permissions.gmailRead&&allowed('gmail',[scopes.gmailRead])) {
      tool('gmail_search','Find recent email. Use short Gmail terms; in:sent and is:unread are supported.',z.object({query:z.string().trim().min(1).max(300)}).strict(),async ({query})=>{
        if (session.mode==='demo') {const found=await demoSearch(db,session.workspaceId,query);return result(found.value,[],found.fictional?'fictional':'private');}
        const found=await google.gmailSearch(session,query);
        return result(found.value,[{kind:'google',service:'gmail',version:found.version}],'private');
      });
      tool('gmail_thread','Read messages in a thread identified by Gmail search.',z.object({threadId:z.string().regex(/^[\w-]{1,100}$/)}).strict(),async ({threadId})=>{
        if (session.mode==='demo') {const found=await demoThread(db,session.workspaceId,threadId);return result(found.value,[],found.fictional?'fictional':'private');}
        const found=await google.gmailThread(session,threadId);
        return result(found.value,[{kind:'google',service:'gmail',version:found.version}],'private');
      });
    }
    if (agent.permissions.calendarRead&&allowed('calendar',[scopes.calendarRead])) {
      tool('calendar_events','List upcoming calendar events in an absolute ISO date and time range.',timeWindow,async ({start,end})=>{
        validateWindow(start,end);
        if (session.mode==='demo') {const found=await demoCalendar(db,session.workspaceId,start,end);return result(found.value,[],found.fictional?'fictional':'private');}
        const found=await google.calendarList(session,start,end);
        return result(found.value,[{kind:'google',service:'calendar',version:found.version}],'private');
      });
    }
    if (agent.permissions.calendarRead&&allowed('calendar',[scopes.calendarBusy])) {
      tool('calendar_availability','Check busy slots; intervals not covered by a busy slot are available at check time.',timeWindow,async ({start,end})=>{
        validateWindow(start,end);
        if (session.mode==='demo') {const found=await demoCalendar(db,session.workspaceId,start,end,true);return result(found.value);}
        const found=await google.calendarBusy(session,start,end);
        return result(found.value,[{kind:'google',service:'calendar',version:found.version}],'private');
      });
    }
    if (agent.permissions.documentSearch) {
      tool('document_search','Search assigned documents using concise keywords. Reference returned citation IDs as [doc:ID].',z.object({query:z.string().trim().min(1).max(400)}).strict(),async ({query})=>{
        const found=await docs.search(session,agent.id,query,claim.dataClass==='fictional'?fictionalInput(true,query):'private');
        return result(found,[...new Set(found.results.map(row=>row.documentId))].map(id=>({kind:'document',id})),found.results.every(row=>row.fictional)?'fictional':'private');
      });
    }
    if (agent.permissions.gmailSend&&allowed('gmail',[scopes.gmailSend])) {
      tool('propose_email','Create an approval card for one new email. Call only when requested to send. Drafts do not send.',emailPayload,async (args)=>
        result(await actions.propose(session,agent.id,claim.run,'gmail.send',args),[],claim.dataClass,true));
    }
    if (agent.permissions.calendarCreate&&allowed('calendar',[scopes.calendarCreate,scopes.calendarBusy])) {
      tool('propose_event','Create one booking approval. Supply followUp recipients and instructions only when asked to email confirmed details after booking. The follow-up draft is generated after booking succeeds.',meetingProposal,async (args)=>
        result(await actions.propose(session,agent.id,claim.run,'calendar.create',args),[],claim.dataClass,true));
    }
    return server;
  }

  const listener=createServer(async (request,response)=>{
    if (new URL(request.url||'/', 'http://127.0.0.1').pathname!=='/mcp') {response.writeHead(404).end();return;}
    try {
      const bearer=request.headers.authorization?.match(/^Bearer ([\w.-]+)$/)?.[1];
      if (!bearer) {response.writeHead(401).end();return;}
      const verified=await jwtVerify(bearer,secret,{audience:'agentdo-mcp',issuer:'agentdo',algorithms:['HS256']});
      const claim=claims.parse(verified.payload);
      const session=await sessionById(db,claim.workspace,claim.sessionId);
      if (!session) {response.writeHead(403).end();return;}
      const handler=createMcpHandler(()=>serverFor(claim,session));
      await toNodeHandler(handler)(request,response);
    } catch {
      if (!response.headersSent) response.writeHead(403).end();
      else response.end();
    }
  });
  await new Promise<void>((resolve,reject)=>{listener.once('error',reject);listener.listen(config.mcpPort,'127.0.0.1',()=>{listener.off('error',reject);resolve();});});
  const address=listener.address();
  if (!address || typeof address==='string') throw new Error('Could not start private MCP');
  const endpoint=new URL(`http://127.0.0.1:${address.port}/mcp`);

  async function withClient<T>(claim:Claim,perform:(client:Client)=>Promise<T>) {
    const bearer=await new SignJWT(claim).setProtectedHeader({alg:'HS256'}).setAudience('agentdo-mcp').setIssuer('agentdo').setIssuedAt().setExpirationTime(`${config.mcpTtl}s`).sign(secret);
    const transport=new StreamableHTTPClientTransport(endpoint,{requestInit:{headers:{authorization:`Bearer ${bearer}`},signal:AbortSignal.timeout(150000)}});
    const client=new Client({name:'agentdo',version:'0.1.0'});
    try { await client.connect(transport); return await perform(client); }
    finally { await client.close(); }
  }
  const agentClaim=(session:Session,agent:string,run:string,dataClass:DataClass):Claim=>({purpose:'agent',workspace:session.workspaceId,sessionId:session.id,agent,run,dataClass});
  async function call(claim:Claim,name:string,args:Record<string,unknown>) {
    return withClient(claim,async client=>{
      const output=await client.callTool({name,arguments:args},undefined,{timeout:135000});
      if (!output.structuredContent) return {value:null,sources:[],dataClass:'fictional',error:'The requested tool is unavailable.'} as ToolResult;
      return output.structuredContent as ToolResult;
    });
  }
  return {endpoint,agentClaim,call,list:(claim:Claim)=>withClient(claim,async client=>(await client.listTools()).tools),
    execute:(session:Session,agent:string,action:string,lease:string)=>call({purpose:'execution',workspace:session.workspaceId,sessionId:session.id,agent,action,lease},'execute_approved_action',{actionId:action}),
    close:()=>new Promise<void>(resolve=>listener.close(()=>resolve()))};
}

export type MCP=Awaited<ReturnType<typeof mcpService>>;
