import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { Request, Response } from 'express';
import type { Config } from '../config.js';
import { HttpError } from '../errors.js';

export const randomToken = () => randomBytes(32).toString('base64url');
export const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
export const hmac = (key: string, value: string) => createHmac('sha256', key).update(value).digest('hex');
export function equals(a: string, b: string) { return a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b)); }

export function seal(secret: string, value: string, context: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', Buffer.from(sha256(secret), 'hex'), iv);
  cipher.setAAD(Buffer.from(context));
  const data = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64url');
}

export function unseal(secret: string, value: string, context: string) {
  const bytes = Buffer.from(value, 'base64url');
  const decipher = createDecipheriv('aes-256-gcm', Buffer.from(sha256(secret), 'hex'), bytes.subarray(0, 12));
  decipher.setAAD(Buffer.from(context));
  decipher.setAuthTag(bytes.subarray(12, 28));
  return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString('utf8');
}

export const cookieName = (config: Config, name: string) => `${config.prod ? '__Host-' : ''}agentdo-${name}`;

export function cookie(request: Request, config: Config, name: string) {
  const key = `${cookieName(config, name)}=`;
  return request.headers.cookie?.split(';').map(value => value.trim()).find(value => value.startsWith(key))?.slice(key.length) || '';
}

export function setCookie(response: Response, config: Config, name: string, value: string, ttl: number) {
  response.cookie(cookieName(config, name), value, { httpOnly: true, secure: config.prod, sameSite: 'lax', path: '/', maxAge: ttl * 1000 });
}

export function guardOrigin(request: Request, config: Config) {
  if (request.get('origin') !== config.origin) throw new HttpError(403, 'Open AgentDo from its application URL before making changes.', 'origin');
}
