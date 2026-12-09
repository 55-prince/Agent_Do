import { useDispatch, useSelector } from 'react-redux';
import { logoutSession } from '../store/slices/authSlice.js';

// Show the signed-in area and a guarded sign-out action.
export default function AccountPage() {
  const dispatch = useDispatch();
  const { mode, logoutStatus, logoutError } = useSelector((state) => state.auth);

  return (
    <section className="space-y-4">
      <h1 className="text-2xl font-semibold">Your account</h1>
      <p>Signed in to AgentDo in {mode} mode.</p>
      <button
        type="button"
        disabled={logoutStatus === 'loading'}
        onClick={() => dispatch(logoutSession())}
        className="rounded-md bg-slate-900 px-4 py-2 text-white disabled:opacity-50"
      >
        {logoutStatus === 'loading' ? 'Signing out…' : 'Sign out'}
      </button>
      {logoutError && <p role="alert" className="text-red-700">{logoutError}</p>}
    </section>
  );
}
