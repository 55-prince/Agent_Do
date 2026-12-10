import { lazy, Suspense, useEffect } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { Navigate, Route, Routes } from 'react-router';
import AppLayout from './components/AppLayout.jsx';
import { loadSession } from './store/slices/authSlice.js';

const AccountPage = lazy(() => import('./pages/AccountPage.jsx'));
const ChatsPage = lazy(() => import('./pages/ChatsPage.jsx'));
const AgentsPage = lazy(() => import('./pages/AgentsPage.jsx'));
const DocumentsPage = lazy(() => import('./pages/DocumentsPage.jsx'));
const HomePage = lazy(() => import('./pages/HomePage.jsx'));
const StatusPage = lazy(() => import('./pages/StatusPage.jsx'));

// Keep account content hidden until the backend confirms the session.
function RequireAuth({ children }) {
  const status = useSelector((state) => state.auth.status);

  if (status === 'idle' || status === 'loading') {
    return <p className="muted">Checking your session…</p>;
  }

  if (status === 'error') {
    return <p role="alert" className="notice notice--error">Could not check your session. Retry from the banner above.</p>;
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
    <Suspense fallback={<div className="app-shell p-8 text-[#a1a8b3]">Loading workspace…</div>}>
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
        <Route path="chats" element={<RequireAuth><ChatsPage /></RequireAuth>} />
        <Route path="documents" element={<RequireAuth><DocumentsPage /></RequireAuth>} />
      </Route>
    </Routes>
    </Suspense>
  );
}
