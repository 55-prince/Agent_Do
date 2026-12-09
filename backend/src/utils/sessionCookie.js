const cookieName = 'agentdo_session';

export function sessionCookie(token, expiresAt, secure = false) {
  const parts = [
    `${cookieName}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Expires=${expiresAt.toUTCString()}`,
  ];

  if (process.env.NODE_ENV === 'production' || secure) {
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

  if (process.env.NODE_ENV === 'production' || secure) {
    parts.push('Secure');
  }

  return parts.join('; ');
}
