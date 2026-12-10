import { Link } from 'react-router';
import { useSelector } from 'react-redux';

// Show the product entry points without treating frontend state as authorization.
export default function HomePage() {
  const { status, notice } = useSelector((state) => state.auth);

  return (
    <section className="max-w-xl space-y-5">
      <h1 className="text-3xl font-semibold tracking-tight">
        Documents, email, and calendar in one place
      </h1>
      {notice && <p role="alert" className="text-red-700">{notice}</p>}
      {status === 'authenticated' ? (
        <Link to="/account" className="inline-block rounded-md border border-slate-300 px-4 py-2 text-sm font-medium">
          Open your account
        </Link>
      ) : (
        <a href="/auth/google/login" className="inline-block rounded-md border border-slate-300 px-4 py-2 text-sm font-medium">
          Connect Google Account
        </a>
      )}
      <Link
        to="/status"
        className="inline-block rounded-md bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-700"
      >
        Check system status
      </Link>
    </section>
  );
}
