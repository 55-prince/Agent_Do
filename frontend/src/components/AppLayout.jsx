import { NavLink, Outlet } from 'react-router';

const navLinkClass =
  'rounded-md px-3 py-2 text-sm font-medium hover:bg-slate-100 aria-[current=page]:bg-slate-200';

export default function AppLayout() {
  return (
    <div className="min-h-screen bg-slate-50 text-slate-950">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-4xl flex-wrap items-center justify-between gap-4 px-6 py-4">
          <span className="text-lg font-semibold">AgentDo</span>
          <nav aria-label="Main navigation" className="flex gap-1">
            <NavLink to="/" end className={navLinkClass}>Home</NavLink>
            <NavLink to="/status" className={navLinkClass}>System status</NavLink>
          </nav>
        </div>
      </header>
      <main className="mx-auto max-w-4xl px-6 py-10">
        <Outlet />
      </main>
    </div>
  );
}
