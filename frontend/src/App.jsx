import { Route, Routes } from 'react-router';
import AppLayout from './components/AppLayout.jsx';
import HomePage from './pages/HomePage.jsx';
import StatusPage from './pages/StatusPage.jsx';

export default function App() {
  return (
    <Routes>
      <Route element={<AppLayout />}>
        <Route index element={<HomePage />} />
        <Route path="status" element={<StatusPage />} />
      </Route>
    </Routes>
  );
}
