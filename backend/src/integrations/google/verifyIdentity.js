import { OAuth2Client } from 'google-auth-library';

const allowedIssuers = new Set([
  'accounts.google.com',
  'https://accounts.google.com',
]);

export async function verifyGoogleLoginIdToken(
  idToken,
  expectedNonce,
  env = process.env,
) {
  const clientId = env.GOOGLE_LOGIN_CLIENT_ID;
  if (!clientId || !idToken || !expectedNonce) {
    throw new Error('Google login verification is not configured.');
  }

  const client = new OAuth2Client(clientId);
  let claims;

  try {
    const ticket = await client.verifyIdToken({
      idToken,
      audience: clientId,
    });
    claims = ticket.getPayload();
  } catch {
    throw new Error('Google login identity verification failed.');
  }

  // The callback supplies the nonce from the consumed one-time OAuth attempt.
  if (
    !claims ||
    !allowedIssuers.has(claims.iss) ||
    claims.aud !== clientId ||
    claims.nonce !== expectedNonce ||
    claims.email_verified !== true ||
    !claims.sub ||
    !claims.email
  ) {
    throw new Error('Google login identity verification failed.');
  }

  return {
    googleSub: claims.sub,
    email: claims.email,
    name: claims.name ?? '',
    emailVerified: true,
  };
}
