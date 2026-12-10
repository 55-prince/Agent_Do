import { configureStore } from '@reduxjs/toolkit';
import authReducer from './slices/authSlice.js';
import agentsReducer from './slices/agentsSlice.js';

export const store = configureStore({
  reducer: { auth: authReducer, agents: agentsReducer },
});
