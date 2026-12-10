import { configureStore } from '@reduxjs/toolkit';
import authReducer from './slices/authSlice.js';
import agentsReducer from './slices/agentsSlice.js';
import connectionsReducer from './slices/connectionsSlice.js';
import chatsReducer from './slices/chatsSlice.js';
import documentsReducer from './slices/documentsSlice.js';

export const store = configureStore({
  reducer: {
    auth: authReducer,
    agents: agentsReducer,
    connections: connectionsReducer,
    chats: chatsReducer,
    documents: documentsReducer,
  },
});
