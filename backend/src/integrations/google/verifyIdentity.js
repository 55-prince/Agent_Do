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

  // Map JWT verification errors to safe non-PII diagnostic codes.
  const classifyVerificationError = (error) => {
    const message = String(error?.message ?? '');
    if (message.startsWith('Failed to retrieve verification certificates')) {
      return 'CERTS_FETCH_FAILED';
    }
    if (message.startsWith('Token used too early')) {
      return 'TOKEN_TOO_EARLY';
    }
    if (message.startsWith('Token used too late')) {
      return 'TOKEN_EXPIRED';
    }
    if (message.startsWith('Invalid token signature')) {
      return 'SIGNATURE_INVALID';
    }
    if (message.startsWith('Invalid issuer')) {
      return 'ISSUER_MISMATCH';
    }
    if (message.startsWith('Wrong recipient')) {
      return 'AUDIENCE_MISMATCH';
    }
    return error?.code ?? error?.cause?.code ?? 'TOKEN_VERIFY_FAILED';
  };

  const verifyOnce = async () => {
    const ticket = await client.verifyIdToken({
      idToken,
      audience: clientId,
    });
    return ticket.getPayload();
  };

  try {
    try {
      claims = await verifyOnce();
    } catch (firstError) {
      const code = classifyVerificationError(firstError);
      if (code !== 'CERTS_FETCH_FAILED') {
        throw firstError;
      }
      // Retry once when Google's JWK certificate fetch hits a transient network error.
      await new Promise((resolve) => setTimeout(resolve, 150));
      claims = await verifyOnce();
    }
  } catch (error) {
    throw Object.assign(
      new Error('Google login identity verification failed.'),
      { code: classifyVerificationError(error) },
    );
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
    const reasonCode = !claims
      ? 'CLAIMS_MISSING'
      : !allowedIssuers.has(claims.iss)
        ? 'ISSUER_MISMATCH'
        : claims.aud !== clientId
          ? 'AUDIENCE_MISMATCH'
          : claims.nonce !== expectedNonce
            ? 'NONCE_MISMATCH'
            : claims.email_verified !== true
              ? 'EMAIL_UNVERIFIED'
              : 'CLAIMS_MISSING';
    throw Object.assign(
      new Error('Google login identity verification failed.'),
      { code: reasonCode },
    );
  }

  return {
    googleSub: claims.sub,
    email: claims.email,
    name: claims.name ?? '',
    emailVerified: true,
  };
}
