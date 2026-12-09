import { GoogleGenAI } from '@google/genai';
import { EventSourceParserStream } from 'eventsource-parser/stream';
import { z } from 'zod';
import type { Config, DataClass, ProviderName } from '../config.js';
import type { Database } from '../db/database.js';
import { HttpError } from '../errors.js';
import { reserve, settleTokens } from '../usage/usage.js';
import { randomUUID } from 'node:crypto';

export type ModelMessage = { role: 'user' | 'assistant'; text: string };
export type ToolSchema = { name: string; description?: string; inputSchema: Record<string, unknown> };
export type ModelCall = { name: string; args: unknown };
export type ModelInput = { system: string; messages: ModelMessage[]; tools?: ToolSchema[]; dataClass: DataClass;
  maxOutput: number; schema?: Record<string, unknown> };
export type ModelResult = { text: string; calls: ModelCall[]; tokens?: number };
export type UntrustedStream = { text: (fragment: string) => void; reset: () => void };

class ProviderError extends Error {
  constructor(public category: 'temporary' | 'quota' | 'safety' | 'configuration', public retryAfter = 0) { super(category); }
}

function responseError(status: number, retryHeader?: string | null) {
  const milliseconds = retryHeader ? (Number.isFinite(Number(retryHeader)) ? Number(retryHeader)*1000 : Date.parse(retryHeader) - Date.now()) : 0;
  if (status === 429) return new ProviderError('quota', Math.max(0, milliseconds || 0));
  if (status === 408 || status >= 500) return new ProviderError('temporary', Math.max(0, milliseconds || 0));
  if (status === 451) return new ProviderError('safety');
  return new ProviderError('configuration');
}

function classify(error: unknown) {
  if (error instanceof ProviderError) return error;
  if (error && typeof error === 'object' && 'status' in error && typeof error.status === 'number') {
    if ('message' in error && typeof error.message === 'string' && /content[_ ]policy|safety|prohibited content|moderation/i.test(error.message)) {
      return new ProviderError('safety');
    }
    return responseError(error.status);
  }
  return new ProviderError('temporary');
}

function roughTokens(value: string) { return Math.max(1, Buffer.byteLength(value, 'utf8')); }

type Policy = NonNullable<Config['ai']['policies']['gemini']>;
type AdapterRequest = (input: ModelInput, signal: AbortSignal, publish: (text: string) => void) => Promise<ModelResult>;

const openAiChunk = z.object({
  error: z.object({ code: z.union([z.string(),z.number()]).optional(), message: z.string().optional() }).optional(),
  usage: z.object({ total_tokens: z.number().int().nonnegative().optional() }).nullish(),
  choices: z.array(z.object({ finish_reason: z.string().nullish(), delta: z.object({ content: z.string().nullish(), refusal: z.string().nullish(),
    tool_calls: z.array(z.object({ index: z.number().int().nonnegative(), function: z.object({ name: z.string().optional(), arguments: z.string().optional() }).optional() })).optional(),
  }).optional() })).optional(),
});

function openAiAdapter(name: 'groq' | 'openrouter', config: Config, policy: Policy): AdapterRequest {
  const entry = config.ai[name];
  const endpoint = name === 'groq' ? 'https://api.groq.com/openai/v1/chat/completions' : 'https://openrouter.ai/api/v1/chat/completions';
  return async (input, signal, publish) => {
    const body: Record<string, unknown> = { model: entry.model, messages: [{ role: 'system', content: input.system },
      ...input.messages.map(({role,text}) => ({ role, content: text }))], stream: !(name === 'groq' && input.schema), max_completion_tokens: input.maxOutput };
    if (name === 'openrouter') {
      delete body.max_completion_tokens;
      body.max_tokens = input.maxOutput;
      body.stream_options = { include_usage: true };
      body.provider = { only: policy.upstream, allow_fallbacks: false, require_parameters: true,
        ...(input.dataClass === 'private' ? { data_collection: 'deny' } : {}),
        ...(policy.zeroRetention ? { zdr: true } : {}),
        max_price: { prompt: policy.tier === 'free' ? 0 : policy.maxInputPricePerMillion, completion: policy.tier === 'free' ? 0 : policy.maxOutputPricePerMillion },
      };
    }
    if (input.tools?.length) body.tools = input.tools.map(tool => ({ type:'function',function:{name:tool.name,description:tool.description,parameters:tool.inputSchema} }));
    if (input.schema) body.response_format = { type: 'json_schema', json_schema: { name: 'agentdo_result', strict: true, schema: input.schema } };
    const response = await fetch(endpoint, { method:'POST',headers:{authorization:`Bearer ${entry.key}`,'content-type':'application/json'},body:JSON.stringify(body),signal });
    if (!response.ok) {
      const detail = await response.json().catch(() => ({})) as { error?: { code?: unknown; message?: string } };
      if (/content[_ ]policy|safety|prohibited content|moderation/i.test(`${detail.error?.code ?? ''} ${detail.error?.message ?? ''}`)) throw new ProviderError('safety');
      throw responseError(response.status,response.headers.get('retry-after'));
    }
    if (body.stream === false) {
      const result = await response.json() as { choices?: Array<{ finish_reason?: string; message?: { content?: string; refusal?: string } }>; usage?: { total_tokens?: number } };
      const first = result.choices?.[0];
      if (first?.message?.refusal || first?.finish_reason === 'content_filter') throw new ProviderError('safety');
      const text = first?.message?.content || '';
      if (!text) throw new ProviderError('temporary');
      publish(text);
      return { text,calls:[],tokens:result.usage?.total_tokens };
    }
    if (!response.body) throw new ProviderError('temporary');
    const fragments = new Map<number,{ name: string; args: string }>();
    let text = '', finished = false;
    let tokens: number | undefined;
    const stream = response.body.pipeThrough(new TextDecoderStream()).pipeThrough(new EventSourceParserStream());
    for await (const event of stream) {
      if (event.data === '[DONE]') break;
      const result = openAiChunk.parse(JSON.parse(event.data));
      if (result.error) {
        if (/content[_ ]policy|safety|moderation/i.test(`${result.error.code} ${result.error.message}`)) throw new ProviderError('safety');
        throw typeof result.error.code === 'number' ? responseError(result.error.code) : new ProviderError('temporary');
      }
      tokens = result.usage?.total_tokens ?? tokens;
      for (const choice of result.choices ?? []) {
        if (choice.finish_reason === 'content_filter' || choice.delta?.refusal) throw new ProviderError('safety');
        if (choice.finish_reason === 'length' || choice.finish_reason === 'error') throw new ProviderError('temporary');
        if (choice.finish_reason) finished = true;
        if (choice.delta?.content) { text += choice.delta.content; publish(choice.delta.content); }
        for (const part of choice.delta?.tool_calls ?? []) {
          const call = fragments.get(part.index) ?? { name:'',args:'' };
          call.name += part.function?.name ?? '';
          call.args += part.function?.arguments ?? '';
          fragments.set(part.index,call);
        }
      }
    }
    if (!finished || (!text && !fragments.size)) throw new ProviderError('temporary');
    return { text, calls:[...fragments.values()].map(call => ({ name:call.name,args:JSON.parse(call.args || '{}') as unknown })),tokens };
  };
}

function geminiAdapter(config: Config): AdapterRequest {
  const client = new GoogleGenAI({ apiKey: config.ai.gemini.key });
  return async (input,signal,publish) => {
    const stream = await client.models.generateContentStream({ model:config.ai.gemini.model,
      contents:input.messages.map(message => ({ role:message.role === 'assistant' ? 'model' : 'user',parts:[{text:message.text}] })),
      config:{ systemInstruction: input.system, abortSignal: signal, maxOutputTokens:input.maxOutput,
        ...(input.tools?.length ? { tools:[{functionDeclarations:input.tools.map(tool => ({ name:tool.name, description:tool.description, parametersJsonSchema: tool.inputSchema }))}] } : {}),
        ...(input.schema ? { responseMimeType:'application/json',responseJsonSchema:input.schema } : {}) },
    });
    const calls: ModelCall[] = [];
    let text='',finished=false;
    let tokens: number | undefined;
    for await (const chunk of stream) {
      if (chunk.promptFeedback?.blockReason) throw new ProviderError('safety');
      for (const candidate of chunk.candidates ?? []) {
        if (candidate.finishReason && candidate.finishReason !== 'FINISH_REASON_UNSPECIFIED') {
          if (['SAFETY','BLOCKLIST','PROHIBITED_CONTENT','SPII','RECITATION','IMAGE_SAFETY'].includes(candidate.finishReason)) throw new ProviderError('safety');
          if (candidate.finishReason !== 'STOP') throw new ProviderError('temporary');
          finished=true;
        }
        for (const part of candidate.content?.parts ?? []) {
          if (part.text && !part.thought) { text+=part.text; publish(part.text); }
          if (part.functionCall?.name) calls.push({name:part.functionCall.name,args:part.functionCall.args ?? {}});
        }
      }
      tokens=chunk.usageMetadata?.totalTokenCount ?? tokens;
    }
    if (!finished || (!text && !calls.length)) throw new ProviderError('temporary');
    return {text,calls,tokens};
  };
}

export function providerEligible(config: Config, name: ProviderName | 'embedding', dataClass: DataClass, input?: Pick<ModelInput,'tools'|'schema'>) {
  const entry = config.ai[name];
  const policy = config.ai.policies[name];
  if (!entry.key || !entry.model || !policy || policy.model !== entry.model || !policy.data.includes(dataClass)) return undefined;
  if (name === 'openrouter' && (!policy.upstream?.length || (policy.tier === 'free' && !entry.model.endsWith(':free')))) return undefined;
  if (input?.tools?.length && !policy.tools || input?.schema && !policy.structured) return undefined;
  if (policy.tier === 'paid' && (!config.ai.paid || !config.ai.cost || policy.maxInputPricePerMillion == null || policy.maxOutputPricePerMillion == null)) return undefined;
  return policy;
}

export function aiProviders(db: Database, config: Config, overrides: Partial<Record<ProviderName,AdapterRequest>> = {}) {
  const cooldowns = new Map<ProviderName,number>();
  async function charge(policy: Policy, input: number, output: number) {
    const key = `ai:${randomUUID()}`;
    await db.transaction(async tx => reserve(tx,key,[
      { subject:'global',metric:'ai_requests',limit:config.ai.requests,count:1 },
      { subject:'global',metric:'ai_tokens',limit:config.ai.tokens,count:input+output },
      ...(policy.tier === 'paid' ? [{ subject:'global',metric:'ai_microdollars',limit:config.ai.cost,
        count:Math.ceil(input*policy.maxInputPricePerMillion!+output*policy.maxOutputPricePerMillion!) }] : []),
    ]));
    return key;
  }

  async function generate(input: ModelInput, stream?: UntrustedStream, only?: ProviderName): Promise<ModelResult & { provider: ProviderName }> {
    const deadline=Date.now()+config.ai.deadline;
    const order=only ? [only] : config.ai.order;
    let eligible=false;
    for (const provider of order) {
      const policy = providerEligible(config,provider,input.dataClass,input);
      if (!policy) continue;
      eligible=true;
      if ((cooldowns.get(provider) ?? 0) > Date.now()) continue;
      const chat = overrides[provider] ?? (provider === 'gemini' ? geminiAdapter(config) : openAiAdapter(provider,config,policy));
      for (let retry=0; retry<=config.ai.retries && Date.now()<deadline; retry++) {
        const operation = await charge(policy,roughTokens(JSON.stringify(input)),input.maxOutput);
        const start=Date.now();
        let streamed=false;
        try {
          const result = await chat(input,AbortSignal.timeout(Math.max(1,Math.min(config.ai.timeout,deadline-Date.now()))),fragment => {
            streamed=true; stream?.text(fragment);
          });
          if (result.tokens != null) await settleTokens(db,operation,result.tokens);
          console.info(JSON.stringify({event:'ai_response',provider,model:config.ai[provider].model,latencyMs:Date.now()-start,tokens:result.tokens}));
          return {...result,provider};
        } catch (error) {
          if (error instanceof HttpError) throw error;
          if (streamed) stream?.reset();
          const failure=classify(error);
          console.warn(JSON.stringify({event:'ai_failure',provider,model:config.ai[provider].model,category:failure.category,latencyMs:Date.now()-start}));
          if (failure.category === 'safety') throw new HttpError(422,'The model declined this request under its safety rules.','ai_safety');
          if (failure.category === 'configuration') break;
          if (failure.category === 'quota' || retry === config.ai.retries || Date.now()-start > config.ai.timeout*0.85) {
            const until=Date.now()+Math.max(config.ai.cooldown*1000,failure.retryAfter);
            cooldowns.set(provider,until);
            console.info(JSON.stringify({event:'ai_fallback',provider,cooldownUntil:new Date(until).toISOString()}));
            break;
          }
          const wait=Math.max(failure.retryAfter,200*2**retry+Math.random()*100);
          if (wait >= deadline-Date.now()) break;
          await new Promise(resolve => setTimeout(resolve,wait));
        }
      }
    }
    throw new HttpError(503,eligible ? 'The configured AI providers are temporarily unavailable. Try again shortly.' : 'No AI provider is configured for this content and operation. Demo reviewers can use fictional material with an eligible provider.',eligible?'ai_unavailable':'ai_ineligible');
  }

  async function embed(text: string, dataClass: DataClass, task: 'RETRIEVAL_DOCUMENT' | 'RETRIEVAL_QUERY') {
    const policy=providerEligible(config,'embedding',dataClass);
    if (!policy) return null;
    try {
      const key=await charge(policy,roughTokens(text),0);
      const client=new GoogleGenAI({apiKey:config.ai.embedding.key});
      const model=config.ai.embedding.model;
      const contents=model === 'gemini-embedding-2' ? `${task === 'RETRIEVAL_QUERY' ? 'task: search result | query: ' : 'title: AgentDo document | text: '}${text}` : text;
      const result=await client.models.embedContent({model,contents,config:{outputDimensionality:config.ai.embedding.dimensions,
        ...(model === 'gemini-embedding-2' ? {} : {taskType:task}),abortSignal:AbortSignal.timeout(config.ai.timeout)}});
      const values=result.embeddings?.[0]?.values;
      const usage=result.embeddings?.[0]?.statistics?.tokenCount;
      if (usage != null) await settleTokens(db,key,usage);
      return values?.length === config.ai.embedding.dimensions && values.every(Number.isFinite) ? values : null;
    } catch { return null; }
  }
  return { generate,embed };
}

export type AI = ReturnType<typeof aiProviders>;

export function fictionalInput(attested: boolean | undefined, value: string): DataClass {
  if (!attested || /\b(?:confidential|social security|bank account|password|API[_ -]?key)\b|\b\d{3}-\d{2}-\d{4}\b|(?:\d[ -]?){13,19}/i.test(value)) return 'private';
  const email = value.match(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi) ?? [];
  return email.every(address => address.toLowerCase().endsWith('.example')) ? 'fictional' : 'private';
}
