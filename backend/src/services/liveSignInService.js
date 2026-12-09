import { upsertGoogleUser } from '../repositories/usersRepository.js';
import { getOrCreateLiveWorkspace } from '../repositories/workspacesRepository.js';
import { issueSession } from './sessionService.js';

export class LiveAccountNotAllowedError extends Error {}

/** Call only with a server-verified Google identity, never browser claims. */
export async function establishLiveSession(
  pool,
  verifiedIdentity,
  lifetime,
  env = process.env,
) {
  const email = verifiedIdentity?.email?.toLowerCase();
  const allowedEmails = (env.LIVE_TEST_EMAIL_ALLOWLIST ?? '')
    .split(',')
    .map((address) => address.trim().toLowerCase())
    .filter(Boolean);

  if (
    verifiedIdentity?.emailVerified !== true ||
    !verifiedIdentity.googleSub ||
    !email ||
    !allowedEmails.includes(email)
  ) {
    throw new LiveAccountNotAllowedError('Google identity is not eligible for Live Mode.');
  }

  const client = await pool.connect();
  let discardConnection = false;

  try {
    await client.query('BEGIN');

    const user = await upsertGoogleUser(client, {
      googleSub: verifiedIdentity.googleSub,
      email,
      name: verifiedIdentity.name?.trim() || email,
    });
    const workspace = await getOrCreateLiveWorkspace(client, user.id);

    if (!workspace) {
      throw new Error('The Live workspace is unavailable.');
    }

    const session = await issueSession(client, workspace.id, lifetime);
    await client.query('COMMIT');

    return {
      user: { id: user.id, email: user.email, name: user.name },
      workspace: { id: workspace.id, mode: workspace.mode },
      session,
    };
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch {
      discardConnection = true;
    }

    throw error;
  } finally {
    client.release(discardConnection);
  }
}
