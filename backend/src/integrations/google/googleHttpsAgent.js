import { Agent as HttpsAgent } from 'node:https';

// Disable idle keep-alive socket reuse and shorten broken IPv6 fallback delay.
export const googleHttpsAgent = new HttpsAgent({
  keepAlive: false,
  autoSelectFamily: true,
  autoSelectFamilyAttemptTimeout: 150,
});
