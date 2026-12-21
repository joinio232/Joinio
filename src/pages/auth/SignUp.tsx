import { useState, type ChangeEvent, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { useAuth } from '../../auth/AuthProvider';
import { Button } from '../../components/ui/Button';
import { FormError, TextField } from '../../components/ui/Field';
import { useToast } from '../../components/ui/Toast';
import { ApiError, errorMessage } from '../../lib/backend';
import { firstName } from '../../lib/format';
import { PASSWORD_MIN, safeNextPath } from '../../lib/validation';
import { PasswordToggle } from './PasswordToggle';

export default function SignUp() {
  const { signUp } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();
  const [params] = useSearchParams();
  const next = safeNextPath(params.get('next'));
  const nextQuery = params.get('next') ? `?next=${encodeURIComponent(next)}` : '';
  const hostingIntent = next === '/hosts/new';
  const bookingIntent = next.includes('book=');

  const [form, setForm] = useState({ fullName: '', email: '', password: '' });
  const [showPassword, setShowPassword] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const set = (key: keyof typeof form) => (e: ChangeEvent<HTMLInputElement>) => {
    setForm((f) => ({ ...f, [key]: e.target.value }));
    if (fieldErrors[key]) setFieldErrors(({ [key]: _, ...rest }) => rest);
  };

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setPending(true);
    setError(null);
    setFieldErrors({});
    try {
      const user = await signUp(form);
      toast.success(`Welcome to Joinio, ${firstName(user.fullName)}.`);
      navigate(next, { replace: true });
    } catch (err) {
      if (err instanceof ApiError && Object.keys(err.fieldErrors).length > 0) setFieldErrors(err.fieldErrors);
      else setError(errorMessage(err));
      setPending(false);
    }
  };

  return (
    <>
      <h1 className="text-4xl">Create your account</h1>
      <p className="mt-2 text-ink-2">
        {hostingIntent
          ? 'Start with your personal account. You’ll set up your host page straight after.'
          : bookingIntent
            ? 'Create a free personal account to finish booking your spot.'
            : 'One account for everything you join, and anything you host.'}
      </p>

      <form onSubmit={onSubmit} className="mt-8 flex flex-col gap-5" noValidate>
        <FormError message={error} />
        <TextField label="Full name" autoComplete="name" value={form.fullName} onChange={set('fullName')} error={fieldErrors.fullName} required />
        <TextField label="Email" type="email" autoComplete="email" value={form.email} onChange={set('email')} error={fieldErrors.email} required />
        <TextField
          label="Password"
          type={showPassword ? 'text' : 'password'}
          autoComplete="new-password"
          value={form.password}
          onChange={set('password')}
          error={fieldErrors.password}
          hint={`At least ${PASSWORD_MIN} characters.`}
          required
          after={<PasswordToggle shown={showPassword} onToggle={() => setShowPassword((s) => !s)} />}
        />
        <Button type="submit" size="lg" block loading={pending}>
          Create account
        </Button>
      </form>

      <p className="mt-6 text-center text-sm text-ink-2">
        Already have an account?{' '}
        <Link to={`/signin${nextQuery}`} className="font-semibold text-ink underline-offset-4 hover:underline">
          Sign in
        </Link>
      </p>
    </>
  );
}
