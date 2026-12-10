import { createAsyncThunk, createSlice } from '@reduxjs/toolkit';
import { fetchConnectionStatuses } from '../../services/connections.js';
import { loadSession, logoutSession, sessionExpired } from './authSlice.js';

// Load statuses only for the Live session that started the request.
export const loadConnections = createAsyncThunk(
  'connections/load',
  async (_, { dispatch, getState, rejectWithValue }) => {
    const sessionKey = getState().auth.csrfToken;

    try {
      const connections = await fetchConnectionStatuses();
      if (getState().auth.csrfToken !== sessionKey) {
        return rejectWithValue('Session changed.');
      }

      return connections;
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
        state.auth.mode === 'live' &&
        state.auth.logoutStatus !== 'loading' &&
        state.connections.status !== 'loading';
    },
  },
);

const initialState = {
  status: 'idle',
  gmail: null,
  calendar: null,
  error: null,
  requestId: null,
};

const connectionsSlice = createSlice({
  name: 'connections',
  initialState,
  reducers: {},
  extraReducers(builder) {
    builder
      .addCase(loadConnections.pending, (state, action) => {
        state.status = 'loading';
        state.error = null;
        state.requestId = action.meta.requestId;
      })
      .addCase(loadConnections.fulfilled, (state, action) => {
        if (state.requestId !== action.meta.requestId) return;
        state.gmail = action.payload.gmail;
        state.calendar = action.payload.calendar;
        state.status = 'ready';
        state.requestId = null;
      })
      .addCase(loadConnections.rejected, (state, action) => {
        if (state.requestId !== action.meta.requestId) return;
        state.status = 'error';
        state.error = action.error.message ?? 'Could not load connections.';
        state.requestId = null;
      })
      .addCase(logoutSession.pending, () => initialState)
      .addCase(loadSession.fulfilled, () => initialState)
      .addCase(loadSession.rejected, () => initialState)
      .addCase(sessionExpired, () => initialState);
  },
});

export default connectionsSlice.reducer;
