import { Agent as HttpsAgent } from 'node:https';
import { setTimeout as pause } from 'node:timers/promises';

const transientNetworkCodes = new Set([
  'ECONNRESET',
  'ECONNREFUSED',
  'ETIMEDOUT',
  'EAI_AGAIN',
  'ENOTFOUND',
  'EPIPE',
  'TimeoutError',
  'UND_ERR_CONNECT_TIMEOUT',
]);

// Disable idle keep-alive socket reuse and shorten broken IPv6 fallback delay.
export const googleHttpsAgent = new HttpsAgent({
  keepAlive: false,
  autoSelectFamily: true,
  autoSelectFamilyAttemptTimeout: 150,
});

// Return a bounded timeout for outbound Google HTTP calls.
export function googleRequestTimeoutMs(env = process.env) {
  const value = Number(env.GOOGLE_REQUEST_TIMEOUT_MS ?? 15000);
  return Number.isSafeInteger(value) && value >= 1000 && value <= 60_000
    ? value
    : 15000;
}

// Detect pre-response socket or DNS errors that are safe to retry once.
export function isTransientGoogleTransportError(error) {
  if (!error || error.response || error.status) return false;
  const code = error.code ?? error.cause?.code ?? null;
  return Boolean(code && transientNetworkCodes.has(code));
}

// Retry an idempotent or pre-response Google request once on cold transport errors.
export async function retryTransientGoogle(operation, delayMs = 150) {
  try {
    return await operation();
  } catch (error) {
    if (!isTransientGoogleTransportError(error)) throw error;
    await pause(delayMs);
    return operation();
  }
}
