import { setTimeout as pause } from 'node:timers/promises';
import { aiRequestLimits, configuredAiProviders } from '../config/aiProviders.js';
import {
  generateProvider,
  ProviderError,
  streamProvider,
} from '../integrations/ai/providerRequests.js';

const cooldownUntil = new Map();

// Identify a specific provider + key slot for per-key cooldown tracking.
function slotKey(provider) {
  return provider.slotId ?? provider.name;
}

// Check if another eligible backup key or provider is currently ready to try.
function hasAlternateSlot(providers, currentIndex, now = Date.now()) {
  for (let index = currentIndex + 1; index < providers.length; index += 1) {
    if (!(cooldownUntil.get(slotKey(providers[index])) > now)) {
      return true;
    }
  }
  return false;
}

// Find the next ready slot belonging to a different provider when formatting fails.
function nextDifferentProviderIndex(providers, currentIndex, now = Date.now()) {
  const currentName = providers[currentIndex]?.name;
  for (let index = currentIndex + 1; index < providers.length; index += 1) {
    if (providers[index].name !== currentName &&
      !(cooldownUntil.get(slotKey(providers[index])) > now)) {
      return index;
    }
  }
  return -1;
}

// Build a safe, informative message when all eligible provider slots fail.
function unavailableMessage(lastFailure) {
  if (!lastFailure) return 'Eligible AI providers are cooling down.';
  if (lastFailure.status === 429) {
    return 'All eligible AI providers are unavailable due to rate limits (HTTP 429). Wait a moment and try again.';
  }
  if (lastFailure.name === 'TimeoutError') {
    return 'All eligible AI providers timed out or are unavailable. Please try again.';
  }
  return 'All eligible AI providers are unavailable.';
}

// Reset module-level provider slot cooldowns (used by automated tests).
export function resetProviderCooldowns() {
  cooldownUntil.clear();
}

// Record a safe failure warning without exposing keys or prompt content.
function logProviderFailure(provider, kind, error) {
  console.warn('AI provider request failed.', {
    provider: provider.name,
    slot: slotKey(provider),
    kind,
    status: error?.status ?? null,
    reason: error instanceof ProviderError ? error.message : undefined,
  });
}

// Decide whether to retry the same slot or fail over immediately to a backup slot.
function shouldRetrySameSlot({ error, kind, attempt, attempts, hasBackup }) {
  if (kind !== 'temporary' || attempt >= attempts - 1) return false;
  // Switch directly to a healthy backup key/provider when rate-limited (HTTP 429).
  if (error?.status === 429 && hasBackup) return false;
  return true;
}

// Reject private and unknown content unless a specific provider policy was verified.
function providerEligible(provider, dataClass, env) {
  if (dataClass === 'fictional') return true;
  if (dataClass !== 'private') return false;

  let policies;
  try {
    policies = JSON.parse(env.AI_PROVIDER_DATA_POLICIES_JSON || '{}');
  } catch {
    return false;
  }

  const policy = policies[provider.name];
  return policy?.verified === true &&
    policy?.allowPrivate === true &&
    policy?.model === provider.model;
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

// Distinguish explicit user cancellation from step-deadline timeouts.
function abortErrorForSignal(signal) {
  if (signal?.reason?.name === 'TimeoutError') {
    return new ProviderError(
      'timeout',
      'Request timed out waiting for AI providers or multi-step tools. Please try again.',
    );
  }
  return new ProviderError('cancelled', 'AI request cancelled.');
}

// Classify transport errors without recording request content or credentials.
function failureKind(error, userSignal) {
  if (userSignal?.aborted) {
    return userSignal.reason?.name === 'TimeoutError' ? 'timeout' : 'cancelled';
  }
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

// Generate a validated complete response with bounded multi-key and provider fallback.
export async function generateAi(input, env = process.env) {
  if (input.signal?.aborted) {
    throw abortErrorForSignal(input.signal);
  }
  const providers = eligibleProviders(input, env);
  const limits = aiRequestLimits(env);
  let lastFailure;

  for (let index = 0; index < providers.length; index += 1) {
    const provider = providers[index];
    const slot = slotKey(provider);
    if (cooldownUntil.get(slot) > Date.now()) continue;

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
        logProviderFailure(provider, kind, error);
        if (kind === 'cancelled' || kind === 'timeout') throw abortErrorForSignal(input.signal);
        if (['safety', 'truncated', 'privacy', 'unsupported'].includes(kind)) {
          throw error;
        }
        if (kind === 'invalid') {
          const nextIndex = input.externalActionStarted
            ? -1
            : nextDifferentProviderIndex(providers, index);
          if (nextIndex === -1) throw error;
          lastFailure = error;
          index = nextIndex - 1;
          break;
        }

        lastFailure = error;
        const hasBackup = hasAlternateSlot(providers, index);
        if (shouldRetrySameSlot({ error, kind, attempt, attempts, hasBackup })) {
          try {
            await retryDelay(attempt, input.signal);
          } catch {
            throw abortErrorForSignal(input.signal);
          }
          continue;
        }
        cooldownUntil.set(slot, Date.now() + limits.cooldownMs);
        break;
      }
    }
    if (input.externalActionStarted) break;
  }

  throw new ProviderError('unavailable', unavailableMessage(lastFailure));
}

// Stream text, falling back across keys/providers only before visible text arrives.
export async function* streamAi(input, env = process.env) {
  if (input.signal?.aborted) {
    throw abortErrorForSignal(input.signal);
  }
  if (input.tools?.length || input.schema) {
    throw new ProviderError('unsupported', 'Streaming supports text requests only.');
  }

  const providers = eligibleProviders(input, env);
  const limits = aiRequestLimits(env);
  let lastFailure;

  for (let index = 0; index < providers.length; index += 1) {
    const provider = providers[index];
    const slot = slotKey(provider);
    if (cooldownUntil.get(slot) > Date.now()) continue;
    const attempts = input.externalActionStarted ? 1 : limits.retries + 1;

    for (let attempt = 0; attempt < attempts; attempt++) {
      let visible = false;
      const signal = AbortSignal.any([
        AbortSignal.timeout(limits.timeoutMs),
        ...(input.signal ? [input.signal] : []),
      ]);

      try {
        for await (const event of streamProvider(provider, input, signal)) {
          if (event.type === 'text' && event.text) visible = true;
          yield event;
        }
        if (!visible) {
          throw new ProviderError('invalid', 'AI provider returned an empty response.');
        }
        return;
      } catch (error) {
        const kind = failureKind(error, input.signal);
        logProviderFailure(provider, kind, error);
        if (kind === 'cancelled' || kind === 'timeout') throw abortErrorForSignal(input.signal);
        if (visible || input.externalActionStarted ||
          ['safety', 'truncated', 'privacy', 'unsupported'].includes(kind)) {
          throw error;
        }
        if (kind === 'invalid') {
          const nextIndex = nextDifferentProviderIndex(providers, index);
          if (nextIndex === -1) throw error;
          lastFailure = error;
          index = nextIndex - 1;
          break;
        }

        lastFailure = error;
        const hasBackup = hasAlternateSlot(providers, index);
        if (shouldRetrySameSlot({ error, kind, attempt, attempts, hasBackup })) {
          try {
            await retryDelay(attempt, input.signal);
          } catch {
            throw abortErrorForSignal(input.signal);
          }
          continue;
        }
        cooldownUntil.set(slot, Date.now() + limits.cooldownMs);
        break;
      }
    }
  }

  throw new ProviderError('unavailable', unavailableMessage(lastFailure));
}
