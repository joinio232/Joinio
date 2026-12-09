import { ArrowLeft, MailCheck } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { Button } from '../../components/ui/Button';
import { FormError, TextField } from '../../components/ui/Field';
import { api, DEMO_MODE, errorMessage } from '../../lib/backend';

export default function ForgotPassword() {
  const [email, setEmail] = useState('');
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setPending(true);
    setError(null);
    try {
      await api.requestPasswordReset(email);
      setSentTo(email.trim());
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setPending(false);
    }
  };

  if (sentTo) {
    return (
      <div role="status">
        <div className="mb-6 grid size-14 place-items-center rounded-2xl bg-success-soft text-success">
          <MailCheck className="size-6" aria-hidden="true" />
        </div>
        <h1 className="text-4xl">Check your email</h1>
        <p className="mt-3 text-ink-2">
          If there’s a Joinio account for <strong className="font-semibold text-ink">{sentTo}</strong>, we’ve sent a link to reset the
          password. It works for one hour.
        </p>
        {DEMO_MODE && <p className="mt-3 text-sm text-ink-3">In this demo, the email appears in the Demo inbox at the bottom left.</p>}
        <Link to="/signin" className="mt-8 inline-flex items-center gap-1.5 text-sm font-semibold text-ink underline-offset-4 hover:underline">
          <ArrowLeft className="size-4" aria-hidden="true" />
          Back to sign in
        </Link>
      </div>
    );
  }

  return (
    <>
      <h1 className="text-4xl">Reset your password</h1>
      <p className="mt-2 text-ink-2">Enter the email you use for Joinio and we’ll send you a reset link.</p>
      <form onSubmit={onSubmit} className="mt-8 flex flex-col gap-5" noValidate>
        <FormError message={error} />
        <TextField label="Email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
        <Button type="submit" size="lg" block loading={pending}>
          Send reset link
        </Button>
      </form>
      <Link to="/signin" className="mt-6 inline-flex items-center gap-1.5 text-sm font-medium text-ink-2 underline-offset-4 hover:text-ink hover:underline">
        <ArrowLeft className="size-4" aria-hidden="true" />
        Back to sign in
      </Link>
    </>
  );
}
