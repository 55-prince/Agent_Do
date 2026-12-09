const cookieName = 'agentdo_session';

function secureCookie(requested = false) {
  return Boolean(requested ||
    process.env.NODE_ENV === 'production' ||
    process.env.APP_BASE_URL?.startsWith('https://'));
}

export function sessionCookie(token, expiresAt, secure = false) {
  const parts = [
    `${cookieName}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Expires=${expiresAt.toUTCString()}`,
  ];

  if (secureCookie(secure)) {
    parts.push('Secure');
  }

  return parts.join('; ');
}

export function expiredSessionCookie(secure = false) {
  const parts = [
    `${cookieName}=`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    'Max-Age=0',
  ];

  if (secureCookie(secure)) {
    parts.push('Secure');
  }

  return parts.join('; ');
}

export function oauthBrowserCookie(secret) {
  const parts = [
    `agentdo_oauth_browser=${encodeURIComponent(secret)}`,
    'Path=/auth/google/login',
    'HttpOnly',
    'SameSite=Lax',
    'Max-Age=600',
  ];

  if (secureCookie()) {
    parts.push('Secure');
  }

  return parts.join('; ');
}

export function expiredOAuthBrowserCookie() {
  const parts = [
    'agentdo_oauth_browser=',
    'Path=/auth/google/login',
    'HttpOnly',
    'SameSite=Lax',
    'Max-Age=0',
  ];

  if (secureCookie()) {
    parts.push('Secure');
  }

  return parts.join('; ');
}

export function cookieValue(header, name) {
  const prefix = `${name}=`;
  const matches = (header ?? '')
    .split(';')
    .map((part) => part.trim())
    .filter((part) => part.startsWith(prefix));

  if (matches.length !== 1) {
    return null;
  }

  try {
    return decodeURIComponent(matches[0].slice(prefix.length));
  } catch {
    return null;
  }
}
