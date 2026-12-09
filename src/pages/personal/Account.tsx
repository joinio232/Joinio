import { useMutation, useQuery } from '@tanstack/react-query';
import { ShieldCheck } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import { useAuth } from '../../auth/AuthProvider';
import { ImagePicker } from '../../components/ImagePicker';
import { ErrorState } from '../../components/StateViews';
import { UserAvatar } from '../../components/ui/Avatar';
import { Button } from '../../components/ui/Button';
import { Card, CardHeader, Page } from '../../components/ui/Card';
import { FormError, TextField } from '../../components/ui/Field';
import { Skeleton } from '../../components/ui/Spinner';
import { useToast } from '../../components/ui/Toast';
import { api, ApiError, errorMessage } from '../../lib/backend';
import { formatMonthYear } from '../../lib/format';
import { useRefreshAll } from '../../lib/queries';
import { PASSWORD_MIN } from '../../lib/validation';

function ProfileCard() {
  const { refresh } = useAuth();
  const toast = useToast();
  const refreshAll = useRefreshAll();
  const query = useQuery({ queryKey: ['my-profile'], queryFn: () => api.getMyProfile() });
  const [fullName, setFullName] = useState('');
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    if (query.data) {
      setFullName(query.data.fullName);
      setAvatarUrl(query.data.avatarUrl);
    }
  }, [query.data]);

  const save = useMutation({
    mutationFn: () => api.updateMyProfile({ fullName, avatarUrl }),
    onSuccess: () => {
      refresh();
      refreshAll();
      setFieldErrors({});
      toast.success('Profile saved.');
    },
    onError: (err) => {
      if (err instanceof ApiError) setFieldErrors(err.fieldErrors);
    },
  });

  if (query.isPending) return <Skeleton className="h-80 !rounded-card" />;
  if (query.isError) return <ErrorState error={query.error} onRetry={() => query.refetch()} />;

  const dirty = fullName !== query.data.fullName || avatarUrl !== query.data.avatarUrl;

  return (
    <Card>
      <CardHeader title="Your profile" description={`Joinio member since ${formatMonthYear(query.data.memberSince)}.`} />
      <form
        className="flex flex-col gap-6 p-5 sm:p-6"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
        noValidate
      >
        {/* The photo picker has no field error slot, so a rejected photo is reported here rather than silently. */}
        <FormError
          message={save.isError ? (fieldErrors.avatarUrl ?? (Object.keys(fieldErrors).length === 0 ? errorMessage(save.error) : null)) : null}
        />
        <ImagePicker label="Profile photo" value={avatarUrl} onChange={setAvatarUrl}>
          <UserAvatar name={fullName || query.data.fullName} avatarUrl={avatarUrl} size="lg" />
        </ImagePicker>
        <div className="grid gap-5 sm:grid-cols-2">
          <TextField label="Full name" autoComplete="name" value={fullName} onChange={(e) => setFullName(e.target.value)} error={fieldErrors.fullName} />
          <TextField label="Email" value={query.data.email} disabled hint="Changing your email isn’t available yet." />
        </div>
        <div className="flex justify-end">
          <Button type="submit" loading={save.isPending} disabled={!dirty}>
            Save profile
          </Button>
        </div>
      </form>
    </Card>
  );
}

function PasswordCard() {
  const toast = useToast();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const change = useMutation({
    mutationFn: () => api.changePassword(current, next),
    onSuccess: () => {
      setCurrent('');
      setNext('');
      setErrors({});
      toast.success('Password changed.');
    },
    onError: (err) => {
      if (err instanceof ApiError) setErrors(err.fieldErrors);
    },
  });

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (next.length < PASSWORD_MIN) {
      setErrors({ newPassword: `Use at least ${PASSWORD_MIN} characters.` });
      return;
    }
    change.mutate();
  };

  return (
    <Card>
      <CardHeader title="Password" />
      <form className="flex flex-col gap-5 p-5 sm:p-6" onSubmit={onSubmit} noValidate>
        <FormError message={change.isError && Object.keys(errors).length === 0 ? errorMessage(change.error) : null} />
        <div className="grid gap-5 sm:grid-cols-2">
          <TextField label="Current password" type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} error={errors.currentPassword} />
          <TextField
            label="New password"
            type="password"
            autoComplete="new-password"
            value={next}
            onChange={(e) => setNext(e.target.value)}
            error={errors.newPassword}
            hint={`At least ${PASSWORD_MIN} characters.`}
          />
        </div>
        <div className="flex justify-end">
          <Button type="submit" variant="secondary" loading={change.isPending} disabled={!current || !next}>
            Change password
          </Button>
        </div>
      </form>
    </Card>
  );
}

export default function Account() {
  const { signOut } = useAuth();
  const navigate = useNavigate();
  const [signingOut, setSigningOut] = useState(false);

  return (
    <Page narrow>
      <p className="eyebrow">Personal</p>
      <h1 className="mt-2 text-4xl sm:text-5xl">Account settings</h1>
      <div className="mt-6 flex items-start gap-3 rounded-2xl bg-paper-2 px-4 py-3.5 text-sm text-ink-2">
        <ShieldCheck className="mt-0.5 size-4 shrink-0 text-success" aria-hidden="true" />
        <p>
          Your personal details are private to you. The hosts you’re a team member of can see your name and email, and nobody else can.
        </p>
      </div>
      <div className="mt-8 flex flex-col gap-6">
        <ProfileCard />
        <PasswordCard />
        <Card className="flex flex-wrap items-center justify-between gap-4 p-5 sm:p-6">
          <div>
            <h2 className="font-sans text-base font-semibold tracking-normal">Sign out</h2>
            <p className="text-sm text-ink-2">Sign out of Joinio on this device.</p>
          </div>
          <Button
            variant="secondary"
            loading={signingOut}
            onClick={async () => {
              setSigningOut(true);
              await signOut();
              navigate('/', { replace: true });
            }}
          >
            Sign out
          </Button>
        </Card>
      </div>
    </Page>
  );
}
