import { OAuth2Client } from 'google-auth-library';
import { googleHttpsAgent, googleRequestTimeoutMs } from './googleHttpsAgent.js';

const toolSettings = {
  gmail: {
    clientIdKey: 'GOOGLE_GMAIL_CLIENT_ID',
    clientSecretKey: 'GOOGLE_GMAIL_CLIENT_SECRET',
    apiScopes: [
      'https://www.googleapis.com/auth/gmail.readonly',
      'https://www.googleapis.com/auth/gmail.send',
    ],
  },
  calendar: {
    clientIdKey: 'GOOGLE_CALENDAR_CLIENT_ID',
    clientSecretKey: 'GOOGLE_CALENDAR_CLIENT_SECRET',
    apiScopes: [
      'https://www.googleapis.com/auth/calendar.events',
      'https://www.googleapis.com/auth/calendar.freebusy',
    ],
  },
};

// Build an OAuth client and scope list for exactly one Google tool.
export function toolOAuthClient(service, env = process.env) {
  if (!Object.hasOwn(toolSettings, service)) {
    throw new Error('Unknown Google service.');
  }

  const settings = toolSettings[service];
  const clientId = env[settings.clientIdKey];
  const clientSecret = env[settings.clientSecretKey];
  const stateSecret = env.OAUTH_STATE_SECRET;
  const tokenSecret = env.OAUTH_TOKEN_ENCRYPTION_KEY;

  if (
    !env.APP_BASE_URL ||
    !clientId ||
    !clientSecret ||
    !stateSecret ||
    !tokenSecret ||
    Buffer.byteLength(stateSecret) < 32 ||
    Buffer.byteLength(tokenSecret) < 32
  ) {
    throw new Error('Google connection configuration is incomplete.');
  }

  const baseUrl = new URL(env.APP_BASE_URL);
  const localHosts = ['localhost', '127.0.0.1', '[::1]'];

  if (
    baseUrl.protocol !== 'https:' &&
    (env.NODE_ENV === 'production' || !localHosts.includes(baseUrl.hostname))
  ) {
    throw new Error('Google connections require HTTPS outside local development.');
  }

  const redirectUri = new URL(
    `/auth/google/connections/${service}/callback`,
    baseUrl,
  ).toString();

  return {
    client: new OAuth2Client({
      clientId,
      clientSecret,
      redirectUri,
      transporterOptions: {
        agent: googleHttpsAgent,
        timeout: googleRequestTimeoutMs(env),
      },
    }),
    clientId,
    redirectUri,
    apiScopes: settings.apiScopes,
    scopes: ['openid', ...settings.apiScopes],
  };
}
