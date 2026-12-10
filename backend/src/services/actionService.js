import { prepareGoogleApiClient } from './googleCredentialService.js';
import {
  claimAction, completeDemoAction, finishAction, listChatActions, markActionDispatched,
  rejectAction, reserveCalendarRetry,
} from '../repositories/actionsRepository.js';
import {
  createCalendarEvent, findCalendarEvent, findSentEmail, isCalendarSlotFree,
  sendEmail,
} from '../integrations/google/googleWriteTools.js';

// Return persisted action cards for one authenticated chat.
export async function getChatActions(db, auth, chatId) {
  return listChatActions(db, auth.workspaceId, chatId);
}

// Reject one pending action without contacting Google.
export async function rejectPendingAction(db, auth, actionId) {
  return rejectAction(db, auth.workspaceId, actionId);
}

// Reconcile an uncertain Calendar result using its persisted event ID.
async function resolveCalendar(db, action, client) {
  const found = await findCalendarEvent(client, action.lookup_id, action.payload)
    .catch(() => null);
  if (found?.found && !found.mismatch) {
    return finishAction(db, action, 'successful', { providerId: found.providerId },
      'Event confirmed by lookup.');
  }
  if (!found || found.mismatch || !action.canRetry) {
    return finishAction(db, action, 'unconfirmed', {},
      'Calendar outcome is uncertain. Check Calendar before proposing another booking.');
  }

  try {
    if (!await isCalendarSlotFree(client, action.payload)) {
      return finishAction(db, action, 'unconfirmed', {},
        'Availability changed after an uncertain booking.');
    }
    if (!await reserveCalendarRetry(db, action)) {
      return finishAction(db, action, 'unconfirmed', {}, 'Calendar retry was not safe.');
    }
    const providerId = await createCalendarEvent(client, action.lookup_id, action.payload);
    return finishAction(db, action, 'successful', { providerId },
      'Event confirmed after same-ID retry.');
  } catch {
    const checked = await findCalendarEvent(client, action.lookup_id, action.payload)
      .catch(() => null);
    return checked?.found && !checked.mismatch
      ? finishAction(db, action, 'successful', { providerId: checked.providerId },
        'Event confirmed by lookup.')
      : finishAction(db, action, 'unconfirmed', {},
        'Calendar outcome is uncertain. Check Calendar before proposing another booking.');
  }
}

// Reconcile Gmail by Message-ID and never resend an uncertain email.
async function resolveEmail(db, action, client) {
  const providerId = await findSentEmail(client, action.lookup_id).catch(() => null);
  return providerId
    ? finishAction(db, action, 'successful', { providerId }, 'Email confirmed in Sent.')
    : finishAction(db, action, 'unconfirmed', {},
      'Check Sent. Any new send requires a new proposal and approval.');
}

// Book the exact approved event after checking the slot again.
async function executeCalendar(db, action, client) {
  try {
    if (!await isCalendarSlotFree(client, action.payload)) {
      return finishAction(db, action, 'failed', {}, 'Calendar slot is no longer free.');
    }
  } catch {
    return finishAction(db, action, 'failed', {},
      'Calendar availability could not be confirmed.');
  }
  if (!await markActionDispatched(db, action)) {
    return finishAction(db, action, 'failed', {}, 'Permission changed before dispatch.');
  }
  try {
    const providerId = await createCalendarEvent(client, action.lookup_id, action.payload);
    return finishAction(db, action, 'successful', { providerId }, 'Event confirmed.');
  } catch (error) {
    if (error.response?.status >= 400 && error.response?.status < 500 &&
        ![408, 409, 429].includes(error.response.status)) {
      return finishAction(db, action, 'failed', {}, 'Google rejected the event.');
    }
    return resolveCalendar(db, action, client);
  }
}

// Send the exact approved email once after verifying the sender.
async function executeEmail(db, action, client) {
  let sender;
  try {
    const response = await client.request({
      url: 'https://gmail.googleapis.com/gmail/v1/users/me/profile',
      timeout: Number(process.env.GOOGLE_REQUEST_TIMEOUT_MS ?? 15000),
    });
    sender = response.data.emailAddress;
    if (!sender || /[\r\n]/.test(sender)) throw new Error('Invalid sender.');
  } catch {
    return finishAction(db, action, 'failed', {}, 'Sender could not be verified.');
  }
  if (!await markActionDispatched(db, action)) {
    return finishAction(db, action, 'failed', {}, 'Permission changed before dispatch.');
  }
  try {
    const providerId = await sendEmail(client, sender, action.lookup_id, action.payload);
    return finishAction(db, action, 'successful', { providerId }, 'Email sent.');
  } catch (error) {
    if (error.response?.status >= 400 && error.response?.status < 500 &&
        ![408, 409, 429].includes(error.response.status)) {
      return finishAction(db, action, 'failed', {}, 'Google rejected the email.');
    }
    return resolveEmail(db, action, client);
  }
}

// Execute a newly approved action or reconcile a stale approved action.
export async function approvePendingAction(db, auth, actionId, recoverOnly = false) {
  if (!['live', 'demo'].includes(auth.mode)) throw new Error('Session required.');
  const action = await claimAction(db, auth, actionId, recoverOnly);
  if (!action || !action.claimed) return action;
  if (auth.mode === 'demo') return completeDemoAction(db, action);
  if (!action.lookup_id) {
    return finishAction(db, action, 'unconfirmed', {}, 'Provider lookup ID is unavailable.');
  }

  const service = action.type === 'gmail.send' ? 'gmail' : 'calendar';
  let client;
  try {
    ({ client } = await prepareGoogleApiClient(db, {
      workspaceId: auth.workspaceId, mode: 'live', service,
    }));
  } catch {
    return finishAction(db, action,
      action.dispatch_at ? 'unconfirmed' : 'failed', {},
      action.dispatch_at ? 'Google connection unavailable; outcome is uncertain.'
        : 'Google connection unavailable before dispatch.');
  }

  if (action.recovering) {
    if (!action.dispatch_at) {
      return finishAction(db, action, 'failed', {}, 'Execution stopped before dispatch.');
    }
    return service === 'gmail'
      ? resolveEmail(db, action, client)
      : resolveCalendar(db, action, client);
  }
  return service === 'gmail'
    ? executeEmail(db, action, client)
    : executeCalendar(db, action, client);
}
