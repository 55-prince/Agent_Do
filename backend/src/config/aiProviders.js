const freeModels = {
  gemini: 'gemini-3.5-flash-lite',
  groq: 'openai/gpt-oss-20b',
  openrouter: 'openrouter/free',
};
const reviewedModels = {
  gemini: new Set(['gemini-3.5-flash-lite', 'gemini-3.5-flash']),
  groq: new Set(['openai/gpt-oss-20b']),
  openrouter: new Set(['openrouter/free']),
};
const warnedModels = new Set();

const providerKeys = {
  gemini: 'GEMINI_API_KEY',
  groq: 'GROQ_API_KEY',
  openrouter: 'OPENROUTER_API_KEY',
};

const modelKeys = {
  gemini: 'GEMINI_CHAT_MODEL',
  groq: 'GROQ_CHAT_MODEL',
  openrouter: 'OPENROUTER_CHAT_MODEL',
};

const maxKeysPerProvider = 5;

// Collect primary and backup free API keys for one provider without duplicates.
export function configuredKeysForProvider(env, keyPrefix) {
  const candidates = [env[keyPrefix]];
  for (let slot = 2; slot <= maxKeysPerProvider; slot += 1) {
    candidates.push(env[`${keyPrefix}_${slot}`]);
  }
  const extraList = env[`${keyPrefix}S`];
  if (typeof extraList === 'string' && extraList.trim()) {
    candidates.push(...extraList.split(','));
  }
  const unique = [];
  const seen = new Set();
  for (const raw of candidates) {
    const key = typeof raw === 'string' ? raw.trim() : '';
    if (!key || seen.has(key)) continue;
    seen.add(key);
    unique.push(key);
  }
  return unique.slice(0, maxKeysPerProvider);
}

// Select only reviewed free models and configured primary/backup provider credentials.
export function configuredAiProviders(env = process.env) {
  if (env.AI_ALLOW_PAID_USAGE === 'true') {
    throw new Error('Paid AI usage is not approved.');
  }

  const order = [
    env.AI_PRIMARY_PROVIDER || 'gemini',
    ...(env.AI_FALLBACK_PROVIDERS || 'groq,openrouter').split(','),
  ].map((name) => name.trim());

  if (order.join(',') !== 'gemini,groq,openrouter') {
    throw new Error('AI provider order must be gemini,groq,openrouter.');
  }

  return order.flatMap((name) => {
    const keys = configuredKeysForProvider(env, providerKeys[name]);
    if (!keys.length) return [];

    const requestedModel = env[modelKeys[name]] || freeModels[name];
    const model = reviewedModels[name].has(requestedModel)
      ? requestedModel : freeModels[name];
    if (model !== requestedModel && !warnedModels.has(name)) {
      console.warn(`Unsupported ${name} model setting; using reviewed free default.`);
      warnedModels.add(name);
    }
    return keys.map((key, index) => ({
      name,
      model,
      key,
      keyIndex: index + 1,
      slotId: `${name}#${index + 1}`,
    }));
  });
}

// Bound retry and timeout settings before any provider request starts.
export function aiRequestLimits(env = process.env) {
  const retries = Number(env.AI_MAX_RETRIES ?? 2);
  const timeoutMs = Number(env.AI_REQUEST_TIMEOUT_MS ?? 30_000);
  const cooldownMs = Number(env.AI_PROVIDER_COOLDOWN_SECONDS ?? 60) * 1000;

  if (
    !Number.isInteger(retries) || retries < 0 || retries > 2 ||
    !Number.isInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 60_000 ||
    !Number.isInteger(cooldownMs) || cooldownMs < 1000 || cooldownMs > 600_000
  ) {
    throw new Error('AI retry, timeout, or cooldown configuration is invalid.');
  }

  return { retries, timeoutMs, cooldownMs };
}
