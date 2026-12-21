import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { useAuth } from '../../auth/AuthProvider';
import { UserAvatar } from '../../components/ui/Avatar';
import { Button } from '../../components/ui/Button';
import { FormError, TextField } from '../../components/ui/Field';
import { useToast } from '../../components/ui/Toast';
import { DEMO_MODE, errorMessage } from '../../lib/backend';
import { DEMO_ACCOUNTS, DEMO_PASSWORD } from '../../lib/backend/seed';
import { firstName } from '../../lib/format';
import { safeNextPath } from '../../lib/validation';
import { PasswordToggle } from './PasswordToggle';

export default function SignIn() {
  const { signIn } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();
  const [params] = useSearchParams();
  const next = safeNextPath(params.get('next'));
  const nextQuery = params.get('next') ? `?next=${encodeURIComponent(next)}` : '';
  const bookingIntent = next.includes('book=');

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<string | null>(null);

  const attempt = async (creds: { email: string; password: string }, key: string) => {
    setPending(key);
    setError(null);
    try {
      const user = await signIn(creds);
      toast.success(`Welcome back, ${firstName(user.fullName)}.`);
      navigate(next, { replace: true });
    } catch (err) {
      setError(errorMessage(err));
      setPending(null);
    }
  };

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!email.trim() || !password) {
      setError('Enter your email and password.');
      return;
    }
    attempt({ email, password }, 'form');
  };

  return (
    <>
      <h1 className="text-4xl">Welcome back</h1>
      <p className="mt-2 text-ink-2">
        {bookingIntent ? 'Sign in to finish booking your spot.' : 'Sign in to your personal account and the hosts you work with.'}
      </p>

      <form onSubmit={onSubmit} className="mt-8 flex flex-col gap-5" noValidate>
        <FormError message={error} />
        <TextField label="Email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
        <TextField
          label="Password"
          type={showPassword ? 'text' : 'password'}
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
          trailing={
            <Link to="/forgot-password" className="text-[13px] font-medium text-ink-2 underline-offset-4 hover:text-ink hover:underline">
              Forgot password?
            </Link>
          }
          after={<PasswordToggle shown={showPassword} onToggle={() => setShowPassword((s) => !s)} />}
        />
        <Button type="submit" size="lg" block loading={pending === 'form'} disabled={pending !== null}>
          Sign in
        </Button>
      </form>

      <p className="mt-6 text-center text-sm text-ink-2">
        New to Joinio?{' '}
        <Link to={`/signup${nextQuery}`} className="font-semibold text-ink underline-offset-4 hover:underline">
          Create an account
        </Link>
      </p>

      {DEMO_MODE && (
        <section className="mt-10 rounded-2xl border border-dashed border-line-strong p-4" aria-labelledby="demo-accounts">
          <h2 id="demo-accounts" className="font-sans text-sm font-semibold tracking-normal">
            Demo accounts
          </h2>
          <p className="mt-0.5 text-[13px] text-ink-3">
            Sample data for review. Password for all: <code className="rounded bg-paper-2 px-1 py-0.5 text-ink-2">{DEMO_PASSWORD}</code>
          </p>
          <ul className="mt-3 flex flex-col gap-1">
            {DEMO_ACCOUNTS.map((account) => (
              <li key={account.email}>
                <button
                  type="button"
                  onClick={() => attempt({ email: account.email, password: DEMO_PASSWORD }, account.email)}
                  disabled={pending !== null}
                  className="flex w-full items-center gap-3 rounded-xl px-2 py-2 text-left transition-colors hover:bg-surface disabled:opacity-60"
                >
                  <UserAvatar name={account.fullName} avatarUrl={null} size="sm" />
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium">{pending === account.email ? 'Signing in…' : account.fullName}</span>
                    <span className="block truncate text-xs text-ink-3">{account.summary}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
