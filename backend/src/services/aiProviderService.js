import { setTimeout as pause } from 'node:timers/promises';
import { aiRequestLimits, configuredAiProviders } from '../config/aiProviders.js';
import {
  generateProvider,
  ProviderError,
  streamProvider,
} from '../integrations/ai/providerRequests.js';

const cooldownUntil = new Map();

// Reject private and unknown content unless a specific provider policy was verified.
function providerEligible(provider, dataClass, env) {
  if (dataClass === 'fictional') return true;
  if (dataClass !== 'private') return false;

  // Free Gemini may train on prompts; the OpenRouter free router can change providers.
  if (provider.name !== 'groq') return false;

  let policies;
  try {
    policies = JSON.parse(env.AI_PROVIDER_DATA_POLICIES_JSON || '{}');
  } catch {
    return false;
  }

  return policies.groq?.verified === true &&
    policies.groq?.allowPrivate === true &&
    policies.groq?.model === provider.model;
}

// Choose eligible configured providers without silently broadening privacy access.
function eligibleProviders(input, env) {
  if (!['fictional', 'private', 'unknown'].includes(input.dataClass)) {
    throw new ProviderError('privacy', 'AI data classification is required.');
  }
  if (input.tools?.length && input.schema) {
    throw new ProviderError('unsupported', 'Tools and structured output require separate steps.');
  }
  if (input.maxOutput != null &&
    (!Number.isInteger(input.maxOutput) || input.maxOutput < 1)) {
    throw new ProviderError('invalid', 'AI output limit is invalid.');
  }

  const providers = configuredAiProviders(env)
    .filter((provider) => providerEligible(provider, input.dataClass, env))
    .filter((provider) => !input.providerLock || provider.name === input.providerLock);

  if (!providers.length) {
    throw new ProviderError('privacy', 'No configured AI provider is eligible for this data.');
  }
  return providers;
}

// Classify transport errors without recording request content or credentials.
function failureKind(error, userSignal) {
  if (userSignal?.aborted) return 'cancelled';
  if (error instanceof ProviderError) return error.kind;
  return 'temporary';
}

// Run one provider call with a bounded deadline and cancellation signal.
async function withDeadline(run, timeoutMs, userSignal) {
  const signal = AbortSignal.any([
    AbortSignal.timeout(timeoutMs),
    ...(userSignal ? [userSignal] : []),
  ]);
  return run(signal);
}

// Pause briefly between temporary failures, respecting cancellation.
async function retryDelay(attempt, signal) {
  await pause(200 * 2 ** attempt, undefined, { signal });
}

// Generate a validated complete response with bounded provider fallback.
export async function generateAi(input, env = process.env) {
  if (input.signal?.aborted) {
    throw new ProviderError('cancelled', 'AI request cancelled.');
  }
  const providers = eligibleProviders(input, env);
  const limits = aiRequestLimits(env);
  let lastFailure;

  for (const provider of providers) {
    if (cooldownUntil.get(provider.name) > Date.now()) continue;

    const attempts = input.externalActionStarted ? 1 : limits.retries + 1;
    for (let attempt = 0; attempt < attempts; attempt++) {
      try {
        return await withDeadline(
          (signal) => generateProvider(provider, input, signal),
          limits.timeoutMs,
          input.signal,
        );
      } catch (error) {
        const kind = failureKind(error, input.signal);
        console.warn('AI provider request failed.', {
          provider: provider.name, kind,
          reason: error instanceof ProviderError ? error.message : undefined,
        });
        if (kind === 'cancelled') throw new ProviderError('cancelled', 'AI request cancelled.');
        if (['safety', 'truncated', 'invalid', 'privacy', 'unsupported'].includes(kind)) {
          throw error;
        }

        lastFailure = error;
        if (kind === 'temporary' && attempt < attempts - 1) {
          try {
            await retryDelay(attempt, input.signal);
          } catch {
            throw new ProviderError('cancelled', 'AI request cancelled.');
          }
          continue;
        }
        cooldownUntil.set(provider.name, Date.now() + limits.cooldownMs);
        break;
      }
    }
    if (input.externalActionStarted) break;
  }

  throw new ProviderError('unavailable', lastFailure
    ? 'All eligible AI providers are unavailable.'
    : 'Eligible AI providers are cooling down.');
}

// Stream text, falling back only before the first visible text chunk.
export async function* streamAi(input, env = process.env) {
  if (input.signal?.aborted) {
    throw new ProviderError('cancelled', 'AI request cancelled.');
  }
  if (input.tools?.length || input.schema) {
    throw new ProviderError('unsupported', 'Streaming supports text requests only.');
  }

  const providers = eligibleProviders(input, env);
  const limits = aiRequestLimits(env);
  let lastFailure;

  for (const provider of providers) {
    if (cooldownUntil.get(provider.name) > Date.now()) continue;
    const attempts = input.externalActionStarted ? 1 : limits.retries + 1;

    for (let attempt = 0; attempt < attempts; attempt++) {
      let visible = false;
      const signal = AbortSignal.any([
        AbortSignal.timeout(limits.timeoutMs),
        ...(input.signal ? [input.signal] : []),
      ]);

      try {
        for await (const event of streamProvider(provider, input, signal)) {
          visible = true;
          yield event;
        }
        return;
      } catch (error) {
        const kind = failureKind(error, input.signal);
        if (kind === 'cancelled') throw new ProviderError('cancelled', 'AI request cancelled.');
        if (visible || input.externalActionStarted ||
          ['safety', 'truncated', 'invalid', 'privacy', 'unsupported'].includes(kind)) {
          throw error;
        }

        lastFailure = error;
        if (kind === 'temporary' && attempt < attempts - 1) {
          try {
            await retryDelay(attempt, input.signal);
          } catch {
            throw new ProviderError('cancelled', 'AI request cancelled.');
          }
          continue;
        }
        cooldownUntil.set(provider.name, Date.now() + limits.cooldownMs);
        break;
      }
    }
  }

  throw new ProviderError('unavailable', lastFailure
    ? 'All eligible AI providers are unavailable.'
    : 'Eligible AI providers are cooling down.');
}
