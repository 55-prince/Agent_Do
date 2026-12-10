// Turn a user prompt into a concise conversation label for headers and the sidebar.
export function formatChatTitle(content, fallback = 'New conversation') {
  const normalized = String(content ?? '').replace(/\s+/g, ' ').trim();
  if (!normalized) return fallback;
  const capitalized = /^[a-z]/.test(normalized)
    ? normalized[0].toUpperCase() + normalized.slice(1)
    : normalized;
  if (capitalized.length <= 52) return capitalized;
  const slice = capitalized.slice(0, 52);
  const lastSpace = slice.lastIndexOf(' ');
  const cutoff = lastSpace >= 24 ? slice.slice(0, lastSpace) : slice;
  return `${cutoff.trimEnd()}…`;
}

// Attach each saved action to the turn that proposed it instead of pinning cards to the bottom.
export function buildTranscriptTimeline(messages, actions, activeChatId) {
  const chatActions = (actions ?? []).filter(
    (action) => !activeChatId || action.chatId === activeChatId,
  );
  const anchorByRunId = new Map();
  messages.forEach((message, index) => {
    if (message.runId) {
      anchorByRunId.set(message.runId, index);
    }
  });

  const leadingActions = [];
  const actionsAfterMessage = new Map();
  const trailingActions = [];

  for (const action of chatActions) {
    let targetIndex = action.runId && anchorByRunId.has(action.runId)
      ? anchorByRunId.get(action.runId)
      : null;

    if (targetIndex === null && action.createdAt && messages.length > 0) {
      const actionTime = Date.parse(action.createdAt);
      if (!Number.isNaN(actionTime)) {
        let matched = -1;
        for (let i = 0; i < messages.length; i += 1) {
          const msgTime = Date.parse(messages[i].createdAt ?? '');
          if (!Number.isNaN(msgTime) && msgTime <= actionTime) {
            matched = i;
          }
        }
        targetIndex = matched;
      }
    }

    if (targetIndex === null || targetIndex >= messages.length) {
      trailingActions.push(action);
    } else if (targetIndex < 0) {
      leadingActions.push(action);
    } else {
      const bucket = actionsAfterMessage.get(targetIndex) ?? [];
      bucket.push(action);
      actionsAfterMessage.set(targetIndex, bucket);
    }
  }

  return { leadingActions, actionsAfterMessage, trailingActions };
}
