import { createAsyncThunk, createSlice } from '@reduxjs/toolkit';
import {
  createAgent,
  fetchAgents,
  updateAgent,
} from '../../services/agents.js';
import { loadSession, logoutSession, sessionExpired } from './authSlice.js';

// Load agents only for the session that started the request.
export const loadAgents = createAsyncThunk(
  'agents/load',
  async (_, { dispatch, getState, rejectWithValue }) => {
    const sessionKey = getState().auth.csrfToken;

    try {
      const agents = await fetchAgents();
      if (getState().auth.csrfToken !== sessionKey) {
        return rejectWithValue('Session changed.');
      }

      return agents;
    } catch (error) {
      if (error.status === 401 && getState().auth.csrfToken === sessionKey) {
        dispatch(sessionExpired());
      }
      throw error;
    }
  },
  {
    condition: (_, { getState }) => {
      const state = getState();
      return state.auth.status === 'authenticated' &&
        state.auth.logoutStatus !== 'loading' &&
        state.agents.loadStatus !== 'loading' &&
        state.agents.saveStatus !== 'loading';
    },
  },
);

// Save one agent and discard the result if its session changes mid-request.
export const saveAgent = createAsyncThunk(
  'agents/save',
  async ({ id, values }, { dispatch, getState, rejectWithValue }) => {
    const sessionKey = getState().auth.csrfToken;

    try {
      const agent = id
        ? await updateAgent(id, values, sessionKey)
        : await createAgent(values, sessionKey);

      if (getState().auth.csrfToken !== sessionKey) {
        return rejectWithValue('Session changed.');
      }

      return agent;
    } catch (error) {
      if (error.status === 401 && getState().auth.csrfToken === sessionKey) {
        dispatch(sessionExpired());
      }
      throw error;
    }
  },
  {
    condition: (_, { getState }) => {
      const state = getState();
      return state.auth.status === 'authenticated' &&
        state.auth.logoutStatus !== 'loading' &&
        state.agents.saveStatus !== 'loading';
    },
  },
);

const initialState = {
  items: [],
  loadStatus: 'idle',
  loadError: null,
  loadRequestId: null,
  saveStatus: 'idle',
  saveError: null,
  saveRequestId: null,
};

const agentsSlice = createSlice({
  name: 'agents',
  initialState,
  reducers: {
    // Remove an old save error before opening another form.
    clearSaveError(state) {
      state.saveError = null;
      state.saveStatus = 'idle';
    },
  },
  extraReducers(builder) {
    builder
      .addCase(loadAgents.pending, (state, action) => {
        state.loadStatus = 'loading';
        state.loadError = null;
        state.loadRequestId = action.meta.requestId;
      })
      .addCase(loadAgents.fulfilled, (state, action) => {
        if (state.loadRequestId !== action.meta.requestId) return;
        state.items = action.payload;
        state.loadStatus = 'ready';
        state.loadRequestId = null;
      })
      .addCase(loadAgents.rejected, (state, action) => {
        if (state.loadRequestId !== action.meta.requestId) return;
        state.loadStatus = 'error';
        state.loadError = action.error.message ?? 'Could not load agents.';
        state.loadRequestId = null;
      })
      .addCase(saveAgent.pending, (state, action) => {
        // A list requested before this save must not overwrite its result.
        state.loadRequestId = null;
        if (state.loadStatus === 'loading') {
          state.loadStatus = 'ready';
        }
        state.saveStatus = 'loading';
        state.saveError = null;
        state.saveRequestId = action.meta.requestId;
      })
      .addCase(saveAgent.fulfilled, (state, action) => {
        if (state.saveRequestId !== action.meta.requestId) return;

        const saved = action.payload;
        const index = state.items.findIndex((agent) => agent.id === saved.id);
        if (index === -1) {
          state.items.unshift(saved);
        } else {
          state.items[index] = saved;
        }

        state.loadStatus = 'ready';
        state.saveStatus = 'idle';
        state.saveRequestId = null;
      })
      .addCase(saveAgent.rejected, (state, action) => {
        if (state.saveRequestId !== action.meta.requestId) return;
        state.saveStatus = 'error';
        state.saveError = action.error.message ?? 'Could not save agent.';
        state.saveRequestId = null;
      })
      .addCase(logoutSession.pending, () => initialState)
      .addCase(loadSession.fulfilled, () => initialState)
      .addCase(loadSession.rejected, () => initialState)
      .addCase(sessionExpired, () => initialState);
  },
});

export const { clearSaveError } = agentsSlice.actions;
export default agentsSlice.reducer;
