import { createAsyncThunk, createSlice } from '@reduxjs/toolkit';
import {
  deleteDocument, fetchDocuments, retryDocument, uploadDocument,
} from '../../services/documents.js';
import { loadSession, logoutSession, sessionExpired } from './authSlice.js';

// Load documents only for the session that started the request.
export const loadDocuments = createAsyncThunk('documents/load', async (_, { getState, dispatch }) => {
  const key = getState().auth.csrfToken;
  try {
    const documents = await fetchDocuments();
    if (getState().auth.csrfToken !== key) throw new Error('Session changed.');
    return documents;
  } catch (error) {
    if (error.status === 401 && getState().auth.csrfToken === key) dispatch(sessionExpired());
    throw error;
  }
});

// Upload, retry or delete one document and refresh the workspace library.
export const changeDocument = createAsyncThunk('documents/change',
  async ({ action, file, id }, { getState, dispatch }) => {
    const key = getState().auth.csrfToken;
    try {
      if (action === 'upload') await uploadDocument(file, key);
      if (action === 'retry') await retryDocument(id, key);
      if (action === 'delete') await deleteDocument(id, key);
      const documents = await fetchDocuments();
      if (getState().auth.csrfToken !== key) throw new Error('Session changed.');
      return documents;
    } catch (error) {
      if (error.status === 401 && getState().auth.csrfToken === key) dispatch(sessionExpired());
      throw error;
    }
  }, { condition: (_, { getState }) => getState().documents.saveStatus !== 'loading' });

const initialState = {
  items: [], status: 'idle', error: null, saveStatus: 'idle', saveError: null,
  loadRequestId: null, saveRequestId: null,
};

const slice = createSlice({
  name: 'documents', initialState, reducers: {},
  extraReducers(builder) {
    builder
      .addCase(loadDocuments.pending, (state, action) => {
        state.status = 'loading';
        state.loadRequestId = action.meta.requestId;
        state.error = null;
      })
      .addCase(loadDocuments.fulfilled, (state, action) => {
        if (state.loadRequestId !== action.meta.requestId) return;
        state.items = action.payload;
        state.status = 'ready';
        state.loadRequestId = null;
      })
      .addCase(loadDocuments.rejected, (state, action) => {
        if (state.loadRequestId !== action.meta.requestId) return;
        state.status = 'error';
        state.error = action.error.message;
        state.loadRequestId = null;
      })
      .addCase(changeDocument.pending, (state, action) => {
        state.saveStatus = 'loading';
        state.saveError = null;
        state.saveRequestId = action.meta.requestId;
        state.loadRequestId = null;
      })
      .addCase(changeDocument.fulfilled, (state, action) => {
        if (state.saveRequestId !== action.meta.requestId) return;
        state.items = action.payload;
        state.status = 'ready';
        state.saveStatus = 'idle';
        state.saveRequestId = null;
      })
      .addCase(changeDocument.rejected, (state, action) => {
        if (state.saveRequestId !== action.meta.requestId) return;
        state.saveStatus = 'error';
        state.saveError = action.error.message;
        state.saveRequestId = null;
      })
      .addCase(logoutSession.pending, () => initialState)
      .addCase(loadSession.fulfilled, () => initialState)
      .addCase(loadSession.rejected, () => initialState)
      .addCase(sessionExpired, () => initialState);
  },
});

export default slice.reducer;
