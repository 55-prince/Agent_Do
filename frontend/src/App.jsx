import { useEffect } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { Navigate, Route, Routes } from 'react-router';
import AppLayout from './components/AppLayout.jsx';
import AccountPage from './pages/AccountPage.jsx';
import AgentsPage from './pages/AgentsPage.jsx';
import HomePage from './pages/HomePage.jsx';
import StatusPage from './pages/StatusPage.jsx';
import { loadSession } from './store/slices/authSlice.js';

// Keep account content hidden until the backend confirms the session.
function RequireAuth({ children }) {
  const status = useSelector((state) => state.auth.status);

  if (status === 'idle' || status === 'loading') {
    return <p>Checking your session…</p>;
  }

  if (status === 'error') {
    return <p role="alert">Could not check your session. Retry from the banner above.</p>;
  }

  return status === 'authenticated'
    ? children
    : <Navigate to="/" replace />;
}

// Load the server session once and render the public and protected routes.
export default function App() {
  const dispatch = useDispatch();

  useEffect(() => {
    dispatch(loadSession());
  }, [dispatch]);

  return (
    <Routes>
      <Route element={<AppLayout />}>
        <Route index element={<HomePage />} />
        <Route path="status" element={<StatusPage />} />
        <Route
          path="account"
          element={<RequireAuth><AccountPage /></RequireAuth>}
        />
        <Route
          path="agents"
          element={<RequireAuth><AgentsPage /></RequireAuth>}
        />
      </Route>
    </Routes>
  );
}
