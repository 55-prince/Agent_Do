const modelName = 'gemini-embedding-001';

// Require an explicit reviewed policy before private text reaches Gemini.
export function embeddingAllowed(dataClass, env = process.env) {
  if (dataClass === 'fictional') return true;
  if (dataClass !== 'private') return false;
  let policies;
  try {
    policies = JSON.parse(env.AI_PROVIDER_DATA_POLICIES_JSON || '{}');
  } catch {
    return false;
  }
  return policies.gemini?.verified === true &&
    policies.gemini?.allowPrivate === true &&
    policies.gemini?.model === modelName;
}

// Embed one bounded passage using the approved free Gemini model.
export async function embedText(text, taskType, dataClass, env = process.env) {
  if (env.AI_ALLOW_PAID_USAGE === 'true') {
    throw new Error('Paid AI usage is not approved.');
  }
  if (!embeddingAllowed(dataClass, env) || !env.GEMINI_API_KEY) return null;
  const model = env.GEMINI_EMBEDDING_MODEL || modelName;
  const dimensions = Number(env.GEMINI_EMBEDDING_DIMENSIONS ?? 768);
  if (model !== modelName || ![768, 1536, 3072].includes(dimensions)) {
    throw new Error('Gemini embedding configuration is not approved.');
  }
  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${model}:embedContent`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY },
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
