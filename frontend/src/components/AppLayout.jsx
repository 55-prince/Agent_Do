import { NavLink, Outlet } from 'react-router';
import { useDispatch, useSelector } from 'react-redux';
import { loadSession } from '../store/slices/authSlice.js';

const navLinkClass =
  'rounded-md px-3 py-2 text-sm font-medium hover:bg-slate-100 aria-[current=page]:bg-slate-200';

// Keep shared navigation and session feedback visible on every page.
export default function AppLayout() {
  const dispatch = useDispatch();
  const status = useSelector((state) => state.auth.status);

  return (
    <div className="min-h-screen bg-slate-50 text-slate-950">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-4xl flex-wrap items-center justify-between gap-4 px-6 py-4">
          <span className="text-lg font-semibold">AgentDo</span>
          <nav aria-label="Main navigation" className="flex gap-1">
            <NavLink to="/" end className={navLinkClass}>Home</NavLink>
            <NavLink to="/status" className={navLinkClass}>System status</NavLink>
            {status === 'authenticated' && (
              <>
                <NavLink to="/agents" className={navLinkClass}>Agents</NavLink>
                <NavLink to="/account" className={navLinkClass}>Account</NavLink>
              </>
            )}
          </nav>
        </div>
      </header>
      <main className="mx-auto max-w-4xl px-6 py-10">
        {status === 'error' && (
          <div role="alert" className="mb-6 rounded-md border border-red-200 bg-red-50 p-4 text-red-800">
            Could not check your session.{' '}
            <button type="button" className="underline" onClick={() => dispatch(loadSession())}>
              Retry
            </button>
          </div>
        )}
        <Outlet />
      </main>
    </div>
  );
}
