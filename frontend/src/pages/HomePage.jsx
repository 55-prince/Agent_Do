import { Link } from 'react-router';

export default function HomePage() {
  return (
    <section className="max-w-xl space-y-5">
      <h1 className="text-3xl font-semibold tracking-tight">
        Documents, email, and calendar in one place
      </h1>
      <Link
        to="/status"
        className="inline-block rounded-md bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-700"
      >
        Check system status
      </Link>
    </section>
  );
}
