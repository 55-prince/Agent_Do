const cookieName = 'agentdo_session';

// Require Secure cookies in production and on HTTPS origins.
function secureCookie(requested = false) {
  return Boolean(requested ||
    process.env.NODE_ENV === 'production' ||
    process.env.APP_BASE_URL?.startsWith('https://'));
}

// Deliver the opaque session token only through an HttpOnly cookie.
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

// Remove the browser's session cookie after logout.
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

// Bind a login attempt to the browser that started it.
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

// Remove the login attempt's browser binding after its callback.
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

// Name a browser-binding cookie for one Google tool.
export function toolOAuthCookieName(service) {
  return `agentdo_${service}_oauth_browser`;
}

// Bind one tool authorization to the browser for ten minutes.
export function toolOAuthBrowserCookie(service, secret) {
  const parts = [
    `${toolOAuthCookieName(service)}=${encodeURIComponent(secret)}`,
    `Path=/auth/google/connections/${service}`,
    'HttpOnly',
    'SameSite=Lax',
    'Max-Age=600',
  ];

  if (secureCookie()) {
    parts.push('Secure');
  }

  return parts.join('; ');
}

// Remove the browser binding after Google returns.
export function expiredToolOAuthBrowserCookie(service) {
  const parts = [
    `${toolOAuthCookieName(service)}=`,
    `Path=/auth/google/connections/${service}`,
    'HttpOnly',
    'SameSite=Lax',
    'Max-Age=0',
  ];

  if (secureCookie()) {
    parts.push('Secure');
  }

  return parts.join('; ');
}

// Read one named cookie, rejecting duplicate or malformed values.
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
