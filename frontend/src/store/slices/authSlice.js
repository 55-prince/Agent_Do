import { createAsyncThunk, createSlice } from '@reduxjs/toolkit';
import {
  fetchCurrentSession,
  requestLogout,
} from '../../services/session.js';

// Load public session details without exposing the session cookie to JavaScript.
export const loadSession = createAsyncThunk(
  'auth/loadSession',
  fetchCurrentSession,
  {
    condition: (_, { getState }) =>
      ['idle', 'error', 'anonymous'].includes(getState().auth.status),
  },
);

// Send one logout request using the CSRF value from the current session.
export const logoutSession = createAsyncThunk(
  'auth/logoutSession',
  async (_, { getState }) => {
    await requestLogout(getState().auth.csrfToken);
  },
  {
    condition: (_, { getState }) => {
      const auth = getState().auth;
      return auth.status === 'authenticated' && auth.logoutStatus !== 'loading';
    },
  },
);

const initialState = {
  status: 'idle',
  userId: null,
  userName: null,
  userEmail: null,
  mode: null,
  csrfToken: null,
  logoutStatus: 'idle',
  logoutError: null,
  notice: null,
};

const authSlice = createSlice({
  name: 'auth',
  initialState,
  reducers: {
    // Clear private UI state when a protected API reports an expired session.
    sessionExpired: () => ({
      ...initialState,
      status: 'anonymous',
      notice: 'Your session expired. Sign in again.',
    }),
  },
  extraReducers(builder) {
    builder
      .addCase(loadSession.pending, (state) => {
        state.status = 'loading';
      })
      .addCase(loadSession.fulfilled, (state, action) => {
        const session = action.payload;
        state.status = session ? 'authenticated' : 'anonymous';
        state.userId = session?.userId ?? null;
        state.userName = session?.userName ?? null;
        state.userEmail = session?.userEmail ?? null;
        state.mode = session?.mode ?? null;
        state.csrfToken = session?.csrfToken ?? null;
        state.notice = null;
      })
      .addCase(loadSession.rejected, (state) => {
        state.status = 'error';
      })
      .addCase(logoutSession.pending, (state) => {
        state.logoutStatus = 'loading';
        state.logoutError = null;
      })
      .addCase(logoutSession.fulfilled, () => ({
        ...initialState,
        status: 'anonymous',
      }))
      .addCase(logoutSession.rejected, (state) => {
        state.logoutStatus = 'error';
        state.logoutError = 'Could not sign out. Please try again.';
      });
  },
});

export const { sessionExpired } = authSlice.actions;
export default authSlice.reducer;
