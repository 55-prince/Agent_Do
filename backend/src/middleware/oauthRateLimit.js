import { createHmac } from 'node:crypto';
import { reserveOAuthStart } from '../repositories/usageRepository.js';

// Bound OAuth starts across processes before creating one-time state records.
export function limitOAuthStarts(getDatabase) {
  return async (request, response, next) => {
    const secret = process.env.OAUTH_STATE_SECRET;
    const limit = Number(process.env.OAUTH_STARTS_PER_DAY ?? 25);
    if (!secret || Buffer.byteLength(secret) < 32 ||
        !Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
      throw new Error('OAuth start limit is not configured.');
    }
    const identity = request.auth?.sessionId ?? request.ip;
    const subject = `oauth:${createHmac('sha256', secret)
      .update(identity).digest('hex')}`;
    if (!await reserveOAuthStart(getDatabase(), subject, limit)) {
      response.status(429).json({ message: 'Too many connection attempts. Try again tomorrow.' });
      return;
    }
    next();
  };
}
