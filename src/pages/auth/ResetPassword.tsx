import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { useAuth } from '../../auth/AuthProvider';
import { Button, ButtonLink } from '../../components/ui/Button';
import { FormError, TextField } from '../../components/ui/Field';
import { useToast } from '../../components/ui/Toast';
import { api, errorMessage, isApiError } from '../../lib/backend';
import { PASSWORD_MIN } from '../../lib/validation';
import { PasswordToggle } from './PasswordToggle';

export default function ResetPassword() {
  const [params] = useSearchParams();
  const token = params.get('token');
  const navigate = useNavigate();
  const toast = useToast();
  const { refresh } = useAuth();

  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [show, setShow] = useState(false);
  const [fieldError, setFieldError] = useState<{ password?: string; confirm?: string }>({});
  const [error, setError] = useState<string | null>(null);
  const [expired, setExpired] = useState(false);
  const [pending, setPending] = useState(false);

  if (!token || expired) {
    return (
      <>
        <h1 className="text-4xl">This link has expired</h1>
        <p className="mt-3 text-ink-2">Password reset links work once, for one hour. Request a fresh one and use the newest email.</p>
        <ButtonLink to="/forgot-password" size="lg" className="mt-8">
          Request a new link
        </ButtonLink>
      </>
    );
  }

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const errs: typeof fieldError = {};
    if (password.length < PASSWORD_MIN) errs.password = `Use at least ${PASSWORD_MIN} characters.`;
    if (confirm !== password) errs.confirm = 'The passwords don’t match.';
    setFieldError(errs);
    if (Object.keys(errs).length) return;
    setPending(true);
    setError(null);
    try {
      await api.resetPassword(token, password);
      refresh();
      toast.success('Password updated. You’re signed in.');
      navigate('/home', { replace: true });
    } catch (err) {
      if (isApiError(err, 'expired')) setExpired(true);
      else setError(errorMessage(err));
      setPending(false);
    }
  };

  return (
    <>
      <h1 className="text-4xl">Choose a new password</h1>
      <p className="mt-2 text-ink-2">You’ll be signed in once it’s saved.</p>
      <form onSubmit={onSubmit} className="mt-8 flex flex-col gap-5" noValidate>
        <FormError message={error} />
        <TextField
          label="New password"
          type={show ? 'text' : 'password'}
          autoComplete="new-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          error={fieldError.password}
          hint={`At least ${PASSWORD_MIN} characters.`}
          after={<PasswordToggle shown={show} onToggle={() => setShow((s) => !s)} />}
        />
        <TextField
          label="Confirm new password"
          type={show ? 'text' : 'password'}
          autoComplete="new-password"
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          error={fieldError.confirm}
        />
        <Button type="submit" size="lg" block loading={pending}>
          Save password
        </Button>
      </form>
      <p className="mt-6 text-center text-sm text-ink-2">
        <Link to="/signin" className="font-medium underline-offset-4 hover:underline">
          Back to sign in
        </Link>
      </p>
    </>
  );
}
