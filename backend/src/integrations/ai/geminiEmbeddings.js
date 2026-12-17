import { configuredKeysForProvider } from '../../config/aiProviders.js';

const defaultModel = 'gemini-embedding-001';
const reviewedModels = new Set(['gemini-embedding-001', 'gemini-embedding-2']);
const validDimensions = new Set([768, 1536, 3072]);

// Safely parse provider data policies without throwing on malformed JSON.
function readPolicies(env) {
  try {
    return JSON.parse(env.AI_PROVIDER_DATA_POLICIES_JSON || '{}');
  } catch {
    return {};
  }
}

// Resolve the active embedding model from env settings or the configured embedding policy.
function selectedModel(env, policies = readPolicies(env)) {
  return env.GEMINI_EMBEDDING_MODEL || policies.embedding?.model || defaultModel;
}

// Verify that an explicit policy approves private data for the active embedding model.
function policyPermitsPrivate(policy, model) {
  if (!policy || policy.verified !== true || policy.allowPrivate !== true) return false;
  if (policy.model !== model) return false;
  return !Array.isArray(policy.data) || policy.data.includes('private');
}

// Check whether at least one Gemini API key is configured for embeddings.
export function hasEmbeddingCredentials(env = process.env) {
  return configuredKeysForProvider(env, 'GEMINI_API_KEY').length > 0;
}

// Require an explicit reviewed policy before private text reaches Gemini.
export function embeddingAllowed(dataClass, env = process.env) {
  if (dataClass === 'fictional') return true;
  if (dataClass !== 'private') return false;
  const policies = readPolicies(env);
  const model = selectedModel(env, policies);
  if (!reviewedModels.has(model)) return false;
  // Prefer the dedicated embedding policy; keep legacy gemini-model policy support.
  const targetPolicy = policies.embedding ?? policies.gemini;
  return policyPermitsPrivate(targetPolicy, model);
}

// Call Gemini's free embedContent API for one key slot and validate output dimensions.
async function requestEmbedding(apiKey, model, dimensions, text, taskType) {
  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${model}:embedContent`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify({
        model: `models/${model}`,
        content: { parts: [{ text: text.slice(0, 6000) }] },
        taskType,
        outputDimensionality: dimensions,
      }),
      signal: AbortSignal.timeout(15000),
    },
  );
  if (!response.ok) throw new Error('Gemini embeddings are temporarily unavailable.');
  const values = (await response.json()).embedding?.values;
  if (!Array.isArray(values) || values.length !== dimensions ||
      values.some((value) => !Number.isFinite(value))) {
    throw new Error('Gemini returned an invalid embedding.');
  }
  return { values, model, dimensions };
}

// Embed one bounded passage using the approved free Gemini model and backup keys.
export async function embedText(text, taskType, dataClass, env = process.env) {
  if (env.AI_ALLOW_PAID_USAGE === 'true') {
    throw new Error('Paid AI usage is not approved.');
  }
  const keys = configuredKeysForProvider(env, 'GEMINI_API_KEY');
  if (!embeddingAllowed(dataClass, env) || !keys.length) return null;
  const model = selectedModel(env);
  const dimensions = Number(env.GEMINI_EMBEDDING_DIMENSIONS ?? 768);
  if (!reviewedModels.has(model) || !validDimensions.has(dimensions)) {
    throw new Error('Gemini embedding configuration is not approved.');
  }
  let lastError;
  for (const key of keys) {
    try {
      return await requestEmbedding(key, model, dimensions, text, taskType);
    } catch (error) {
      lastError = error;
      if (error.message === 'Gemini returned an invalid embedding.') throw error;
    }
  }
  throw lastError;
}
