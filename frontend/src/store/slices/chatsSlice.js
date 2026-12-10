import { createAsyncThunk, createSlice } from '@reduxjs/toolkit';
import {
  createChat,
  deleteChatRequest,
  fetchChat,
  fetchChats,
  renameChatRequest,
  sendChatMessage,
} from '../../services/chats.js';
import { formatChatTitle } from '../../utils/chatUi.js';
import { loadSession, logoutSession, sessionExpired } from './authSlice.js';

// Keep sidebar conversation titles aligned with active chat updates.
function applyChatTitle(items, chat) {
  if (!chat?.id) return;
  const target = items.find((item) => item.id === chat.id);
  if (target && chat.title) {
    target.title = chat.title;
  }
}

let activeGeneration = null;

// Cancel the current browser request without depending on a mounted chat page.
export function stopActiveGeneration() {
  activeGeneration?.abort();
}

// Load only the chat list belonging to the current session.
export const loadChats = createAsyncThunk('chats/load', async (_, { getState, dispatch }) => {
  const key = getState().auth.csrfToken;
  try {
    const chats = await fetchChats();
    if (getState().auth.csrfToken !== key) throw new Error('Session changed.');
    return chats;
  } catch (error) {
    if (error.status === 401 && getState().auth.csrfToken === key) dispatch(sessionExpired());
    throw error;
  }
});

// Create a chat for the chosen agent and load its empty transcript.
export const startChat = createAsyncThunk('chats/start', async (agentId, { getState, dispatch }) => {
  const key = getState().auth.csrfToken;
  try {
    const chat = await createChat(agentId, key);
    if (getState().auth.csrfToken !== key) throw new Error('Session changed.');
    return chat;
  } catch (error) {
    if (error.status === 401 && getState().auth.csrfToken === key) dispatch(sessionExpired());
    throw error;
  }
}, { condition: (_, { getState }) => {
  const state = getState();
  return state.auth.status === 'authenticated' && state.auth.logoutStatus !== 'loading' &&
    state.chats.startRequestId === null && state.chats.sendStatus !== 'loading';
} });

// Open one chat without accepting a stale result from a different session.
export const openChat = createAsyncThunk('chats/open', async (id, { getState }) => {
  const key = getState().auth.csrfToken;
  const result = await fetchChat(id);
  if (getState().auth.csrfToken !== key) throw new Error('Session changed.');
  return result;
});

// Rename one conversation belonging to the active session.
export const renameChat = createAsyncThunk(
  'chats/rename',
  async ({ id, title }, { getState, dispatch }) => {
    const key = getState().auth.csrfToken;
    try {
      const chat = await renameChatRequest(id, title, key);
      if (getState().auth.csrfToken !== key) throw new Error('Session changed.');
      return chat;
    } catch (error) {
      if (error.status === 401 && getState().auth.csrfToken === key) dispatch(sessionExpired());
      throw error;
    }
  },
);

// Delete one conversation belonging to the active session.
export const removeChat = createAsyncThunk(
  'chats/remove',
  async (id, { getState, dispatch }) => {
    const key = getState().auth.csrfToken;
    try {
      await deleteChatRequest(id, key);
      if (getState().auth.csrfToken !== key) throw new Error('Session changed.');
      return id;
    } catch (error) {
      if (error.status === 401 && getState().auth.csrfToken === key) dispatch(sessionExpired());
      throw error;
    }
  },
);

// Stream a response and keep partial text separate from saved messages.
export const sendMessage = createAsyncThunk(
  'chats/send',
  async (content, { dispatch, getState, signal }) => {
    const state = getState();
    const key = state.auth.csrfToken;
    const id = state.chats.active?.id;
    const controller = new AbortController();
    activeGeneration = controller;
    let completed = false;
    try {
      for await (const event of sendChatMessage(id, content, key,
        AbortSignal.any([signal, controller.signal]))) {
        if (getState().auth.csrfToken !== key) return;
        if (event.type === 'text') dispatch(streamText(event.text));
        if (event.type === 'error') throw new Error(event.message);
        if (event.type === 'completed') completed = true;
      }
      if (!completed) throw new Error('The response was interrupted.');
      const result = await fetchChat(id);
      if (getState().auth.csrfToken !== key) return;
      return result;
    } catch (error) {
      if (error.status === 401 && getState().auth.csrfToken === key) dispatch(sessionExpired());
      if (controller.signal.aborted) {
        if (getState().auth.csrfToken === key) {
          // Refresh persisted turns in the background without delaying the Stop button.
          void fetchChat(id, AbortSignal.timeout(2500))
            .then((saved) => {
              if (getState().auth.csrfToken === key) {
                dispatch(syncMessages({ chatId: id, chat: saved.chat, messages: saved.messages }));
              }
            })
            .catch(() => {});
        }
        throw new Error('Generation stopped.');
      }
      if (getState().auth.csrfToken === key) {
        try {
          const saved = await fetchChat(id, AbortSignal.timeout(3000));
          if (getState().auth.csrfToken === key) {
            dispatch(syncMessages({ chatId: id, chat: saved.chat, messages: saved.messages }));
          }
        } catch {
          // The original send error remains the useful error for this action.
        }
      }
      throw error;
    } finally {
      if (activeGeneration === controller) activeGeneration = null;
    }
  },
  { condition: (_, { getState }) => {
    const state = getState();
    return state.auth.status === 'authenticated' &&
      state.auth.logoutStatus !== 'loading' &&
      state.chats.sendStatus !== 'loading' &&
      state.chats.openRequestId === null &&
      state.chats.startRequestId === null && Boolean(state.chats.active);
  } },
);

const initialState = {
  items: [],
  active: null,
  messages: [],
  partial: '',
  status: 'idle',
  error: null,
  sendStatus: 'idle',
  sendError: null,
  listRequestId: null,
  startRequestId: null,
  openRequestId: null,
  sendRequestId: null,
};

const slice = createSlice({
  name: 'chats',
  initialState,
  reducers: {
    // Show persisted user messages even when generation fails or is cancelled.
    syncMessages(state, action) {
      if (state.active?.id === action.payload.chatId) {
        state.messages = action.payload.messages;
        if (action.payload.chat) {
          state.active = action.payload.chat;
          applyChatTitle(state.items, action.payload.chat);
        }
      }
    },
    // Append visible text only while one send request is active.
    streamText(state, action) {
      if (state.sendStatus === 'loading') state.partial += action.payload;
    },
  },
  extraReducers(builder) {
    builder
      .addCase(loadChats.pending, (state, action) => {
        state.status = 'loading';
        state.error = null;
        state.listRequestId = action.meta.requestId;
      })
      .addCase(loadChats.fulfilled, (state, action) => {
        if (state.listRequestId !== action.meta.requestId) return;
        state.items = action.payload;
        state.status = 'ready';
        state.listRequestId = null;
      })
      .addCase(loadChats.rejected, (state, action) => {
        if (state.listRequestId !== action.meta.requestId) return;
        state.status = 'error';
        state.error = action.error.message;
        state.listRequestId = null;
      })
      .addCase(startChat.pending, (state, action) => {
        state.startRequestId = action.meta.requestId;
        state.error = null;
      })
      .addCase(startChat.fulfilled, (state, action) => {
        if (state.startRequestId !== action.meta.requestId) return;
        state.startRequestId = null;
        state.items.unshift(action.payload);
        state.active = action.payload;
        state.messages = [];
        state.partial = '';
        state.sendError = null;
      })
      .addCase(startChat.rejected, (state, action) => {
        if (state.startRequestId !== action.meta.requestId) return;
        state.error = action.error.message;
        state.startRequestId = null;
      })
      .addCase(openChat.pending, (state, action) => {
        state.openRequestId = action.meta.requestId;
      })
      .addCase(openChat.fulfilled, (state, action) => {
        if (state.openRequestId !== action.meta.requestId) return;
        state.active = action.payload.chat;
        state.messages = action.payload.messages;
        state.partial = '';
        state.openRequestId = null;
        state.sendError = null;
      })
      .addCase(openChat.rejected, (state, action) => {
        if (state.openRequestId !== action.meta.requestId) return;
        state.error = action.error.message;
        state.openRequestId = null;
      })
      .addCase(renameChat.fulfilled, (state, action) => {
        const updated = action.payload;
        if (!updated?.id) return;
        applyChatTitle(state.items, updated);
        if (state.active?.id === updated.id) {
          state.active.title = updated.title;
        }
      })
      .addCase(removeChat.fulfilled, (state, action) => {
        const removedId = action.payload;
        state.items = state.items.filter((item) => item.id !== removedId);
        if (state.active?.id === removedId) {
          state.active = null;
          state.messages = [];
          state.partial = '';
          state.sendError = null;
        }
      })
      .addCase(sendMessage.pending, (state, action) => {
        state.sendStatus = 'loading';
        state.sendError = null;
        state.partial = '';
        state.sendRequestId = action.meta.requestId;
        if (state.active) {
          if (state.messages.length === 0) {
            const nextTitle = formatChatTitle(action.meta.arg, state.active.title);
            state.active.title = nextTitle;
            applyChatTitle(state.items, state.active);
          }
          state.messages.push({
            id: `optimistic-${action.meta.requestId}`,
            role: 'user',
            content: action.meta.arg,
            citations: [],
            pending: true,
          });
        }
      })
      .addCase(sendMessage.fulfilled, (state, action) => {
        if (state.sendRequestId !== action.meta.requestId) return;
        if (action.payload) {
          state.messages = action.payload.messages;
          if (action.payload.chat) {
            state.active = action.payload.chat;
            applyChatTitle(state.items, action.payload.chat);
          }
        }
        state.partial = '';
        state.sendStatus = 'idle';
        state.sendRequestId = null;
      })
      .addCase(sendMessage.rejected, (state, action) => {
        if (state.sendRequestId !== action.meta.requestId) return;
        state.messages = state.messages.filter(
          (message) => message.id !== `optimistic-${action.meta.requestId}`,
        );
        state.partial = '';
        const stopped = action.meta.aborted || action.error.message === 'Generation stopped.';
        state.sendStatus = stopped ? 'idle' : 'error';
        state.sendError = stopped ? 'Generation stopped.' : action.error.message;
        state.sendRequestId = null;
      })
      .addCase(logoutSession.pending, () => initialState)
      .addCase(loadSession.fulfilled, () => initialState)
      .addCase(loadSession.rejected, () => initialState)
      .addCase(sessionExpired, () => initialState);
  },
});

export const { streamText, syncMessages } = slice.actions;
export default slice.reducer;
