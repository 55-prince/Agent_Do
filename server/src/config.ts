import { randomBytes } from 'node:crypto';
import { z } from 'zod';

export const providerNames = z.enum(['gemini', 'groq', 'openrouter']);
export type ProviderName = z.infer<typeof providerNames>;
export type Mode = 'live' | 'demo';
export type DataClass = 'fictional' | 'private';

const providerPolicy = z.object({
  model: z.string().min(1),
  tier: z.enum(['free', 'paid']),
  data: z.array(z.enum(['fictional', 'private'])).min(1),
  tools: z.boolean().default(true),
  structured: z.boolean().default(true),
  upstream: z.array(z.string().min(1)).optional(),
  zeroRetention: z.boolean().default(false),
  maxInputPricePerMillion: z.number().nonnegative().optional(),
  maxOutputPricePerMillion: z.number().nonnegative().optional(),
});

const policySchema = z.object({
  gemini: providerPolicy.optional(), groq: providerPolicy.optional(), openrouter: providerPolicy.optional(),
  embedding: providerPolicy.optional(),
});

export function loadConfig(env: NodeJS.ProcessEnv = process.env) {
  const prod = env.NODE_ENV === 'production';
  function integer(key: string, fallback: number, min = 1) {
    const value = env[key] ? Number(env[key]) : fallback;
    if (!Number.isSafeInteger(value) || value < min) throw new Error(`Invalid ${key}`);
    return value;
  }
  function flag(key: string, fallback = false) {
    const value = env[key];
    if (!value) return fallback;
    if (!['true', 'false'].includes(value)) throw new Error(`Invalid ${key}`);
    return value === 'true';
  }
  function secret(key: string) {
    if (!env[key] && !prod) return randomBytes(32).toString('base64url');
    if ((env[key]?.length ?? 0) < 32) throw new Error(`${key} must contain at least 32 characters`);
    return env[key]!;
  }
  const port = integer('PORT', 3000, 0);
  const baseUrl = new URL(env.APP_BASE_URL || `http://localhost:${port}`);
  if ((prod && baseUrl.protocol !== 'https:') || baseUrl.pathname !== '/' || baseUrl.username || baseUrl.password || baseUrl.search || baseUrl.hash) {
    throw new Error('APP_BASE_URL must be the public origin with HTTPS in production');
  }
  const databaseUrl = env.DATABASE_URL || '';
  if (prod && !databaseUrl) throw new Error('DATABASE_URL is required in production');
  const limits = (prefix: 'LIVE' | 'DEMO', defaultChat: number, pages: number, bytes: number, rpm: number) => ({
    chat: integer(`${prefix}_CHAT_DAILY_LIMIT`, defaultChat), pages: integer(`${prefix}_PDF_DAILY_PAGE_LIMIT`, pages),
    bytes: integer(`${prefix}_PDF_MAX_BYTES`, bytes), rpm: integer(`${prefix}_REQUESTS_PER_MINUTE`, rpm),
  });
  const client = (prefix: string) => ({ id: env[`${prefix}_CLIENT_ID`] || '', secret: env[`${prefix}_CLIENT_SECRET`] || '' });
  const dataPolicies = policySchema.parse(JSON.parse(env.AI_PROVIDER_DATA_POLICIES_JSON || '{}'));
  return {
    prod, port, origin: baseUrl.origin, mcpPort: integer('MCP_PORT', 3001, 0), trustProxy: integer('TRUST_PROXY', 0, 0),
    databaseUrl, databaseSsl: flag('DATABASE_SSL', true), supabaseUrl: env.SUPABASE_URL || '', supabaseKey: env.SUPABASE_SECRET_KEY || '',
    bucket: env.SUPABASE_DOCUMENT_BUCKET || 'agentdo-documents',
    secrets: { oauth: secret('OAUTH_STATE_SECRET'), token: secret('OAUTH_TOKEN_ENCRYPTION_KEY'), mcp: secret('MCP_SIGNING_SECRET'), demo: secret('DEMO_ABUSE_HMAC_KEY') },
    sessionTtl: integer('SESSION_TTL_SECONDS', 604800), demoTtl: integer('DEMO_SESSION_TTL_SECONDS', 86400), mcpTtl: integer('MCP_TOKEN_TTL_SECONDS', 60),
    google: { login: client('GOOGLE_LOGIN'), gmail: client('GOOGLE_GMAIL'), calendar: client('GOOGLE_CALENDAR'),
      allow: new Set((env.LIVE_TEST_EMAIL_ALLOWLIST || '').split(',').map(value => value.trim().toLowerCase()).filter(Boolean)),
      retention: integer('GOOGLE_CONTENT_RETENTION_SECONDS', 86400), timeout: integer('GOOGLE_REQUEST_TIMEOUT_MS', 15000) },
    ai: { order: [...new Set([providerNames.parse(env.AI_PRIMARY_PROVIDER || 'gemini'), ...(env.AI_FALLBACK_PROVIDERS ?? 'groq,openrouter').split(',').map(p => p.trim()).filter(Boolean).map(p => providerNames.parse(p))])],
      gemini: { key: env.GEMINI_API_KEY || '', model: env.GEMINI_CHAT_MODEL || '' },
      groq: { key: env.GROQ_API_KEY || '', model: env.GROQ_CHAT_MODEL || '' },
      openrouter: { key: env.OPENROUTER_API_KEY || '', model: env.OPENROUTER_CHAT_MODEL || '' },
      embedding: { key: env.GEMINI_API_KEY || '', model: env.GEMINI_EMBEDDING_MODEL || '', dimensions: integer('GEMINI_EMBEDDING_DIMENSIONS', 768) },
      policies: dataPolicies, retries: integer('AI_MAX_RETRIES', 2, 0), timeout: integer('AI_REQUEST_TIMEOUT_MS', 30000),
      cooldown: integer('AI_PROVIDER_COOLDOWN_SECONDS', 60), deadline: integer('AI_STEP_DEADLINE_MS', 75000),
      requests: integer('AI_GLOBAL_DAILY_REQUEST_LIMIT', 1000), tokens: integer('AI_GLOBAL_DAILY_TOKEN_LIMIT', 8000000),
      cost: integer('AI_GLOBAL_DAILY_COST_LIMIT', 0, 0), paid: flag('AI_ALLOW_PAID_USAGE'),
    },
    docs: { ocr: flag('OCR_ENABLED', true), language: env.OCR_LANGUAGE || 'eng', ocrTimeout: integer('OCR_PAGE_TIMEOUT_MS', 12000),
      markdownBytes: integer('MARKDOWN_MAX_BYTES', 1048576) },
    memory: { turns: integer('CHAT_RECENT_TURNS', 10), context: integer('CHAT_CONTEXT_TOKEN_LIMIT', 6000), summary: integer('CHAT_SUMMARY_TOKEN_LIMIT', 500) },
    limits: { live: limits('LIVE', 50, 100, 20971520, 10), demo: limits('DEMO', 25, 50, 10485760, 5),
      toolCalls: integer('MAX_TOOL_CALLS_PER_REQUEST', 10), iterations: integer('MAX_AGENT_ITERATIONS', 5), demoCreations: integer('DEMO_CREATIONS_PER_DAY', 12) },
  };
}

export type Config = ReturnType<typeof loadConfig>;
