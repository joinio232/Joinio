import { useMutation } from '@tanstack/react-query';
import { useState, type ChangeEvent, type FormEvent, type ReactNode } from 'react';
import { useNavigate } from 'react-router';
import { handleError, HandleHint } from '../../components/host/HandleHint';
import { HostProfileHeader } from '../../components/host/HostProfileHeader';
import { ImagePicker } from '../../components/ImagePicker';
import { NoPermissionPanel } from '../../components/StateViews';
import { HostMark } from '../../components/ui/Avatar';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { FormError, TextArea, TextField } from '../../components/ui/Field';
import { useToast } from '../../components/ui/Toast';
import { api, ApiError, errorMessage, type WorkspaceHost } from '../../lib/backend';
import { LIMITS } from '../../lib/backend/mockBackend';
import { useRefreshAll, useWorkspace } from '../../lib/queries';
import { useHandleCheck } from '../../lib/useHandleCheck';

type FormState = Pick<WorkspaceHost, 'name' | 'handle' | 'description' | 'city' | 'suburb' | 'website' | 'instagram' | 'publicEmail' | 'logoUrl' | 'coverUrl'>;

function Section({ title, description, children }: { title: string; description?: string; children: ReactNode }) {
  return (
    <section className="grid gap-5 border-t border-line px-5 py-6 first:border-t-0 sm:px-6 md:grid-cols-[200px_minmax(0,1fr)] md:gap-8">
      <div>
        <h2 className="font-sans text-[15px] font-semibold tracking-normal">{title}</h2>
        {description && <p className="mt-1 text-[13px] text-ink-3">{description}</p>}
      </div>
      <div className="flex min-w-0 flex-col gap-5">{children}</div>
    </section>
  );
}

function ProfileForm({ host }: { host: WorkspaceHost }) {
  const toast = useToast();
  const navigate = useNavigate();
  const refreshAll = useRefreshAll();
  const initial: FormState = {
    name: host.name,
    handle: host.handle,
    description: host.description,
    city: host.city,
    suburb: host.suburb,
    website: host.website,
    instagram: host.instagram,
    publicEmail: host.publicEmail,
    logoUrl: host.logoUrl,
    coverUrl: host.coverUrl,
  };
  const [form, setForm] = useState<FormState>(initial);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const handleStatus = useHandleCheck(form.handle, { exceptHostId: host.id, currentHandle: host.handle });
  const dirty = (Object.keys(initial) as Array<keyof FormState>).some((k) => form[k] !== initial[k]);

  const set = (key: keyof FormState) => (e: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    const value = key === 'handle' ? e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '') : e.target.value;
    setForm((f) => ({ ...f, [key]: value }));
    if (fieldErrors[key]) setFieldErrors(({ [key]: _, ...rest }) => rest);
  };

  const save = useMutation({
    mutationFn: () => api.updateHostProfile(host.id, form),
    onSuccess: (summary) => {
      setFieldErrors({});
      toast.success('Public profile saved.');
      refreshAll();
      if (summary.handle !== host.handle) navigate(`/manage/${summary.handle}/profile`, { replace: true });
    },
    onError: (err) => {
      if (err instanceof ApiError) setFieldErrors(err.fieldErrors);
    },
  });

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (handleStatus.state === 'unavailable') return;
    save.mutate();
  };

  const preview = { ...form, color: host.color, hostType: host.hostType };

  return (
    <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_360px]">
      <form onSubmit={onSubmit} noValidate className="min-w-0">
        <Card className="overflow-hidden">
          <div className="px-5 pt-5 sm:px-6 sm:pt-6">
            <h2 className="text-2xl">Public profile</h2>
            <p className="mt-1 text-sm text-ink-2">Everything here is visible to anyone who visits your page. Every field except the name is optional.</p>
          </div>
          <div className="mt-5">
            {save.isError && Object.keys(fieldErrors).length === 0 && (
              <div className="px-5 pb-5 sm:px-6">
                <FormError message={errorMessage(save.error)} />
              </div>
            )}
            <Section title="Identity">
              <ImagePicker label="Logo or profile image" value={form.logoUrl} onChange={(logoUrl) => setForm((f) => ({ ...f, logoUrl }))}>
                <HostMark name={form.name || host.name} logoUrl={form.logoUrl} color={host.color} size="lg" />
              </ImagePicker>
              {fieldErrors.logoUrl && <p className="text-[13px] text-danger">{fieldErrors.logoUrl}</p>}
              <ImagePicker
                label="Cover photo"
                shape="cover"
                hint="Shown across the top of your public page. Landscape photos work best. PNG or JPG, up to 5 MB."
                value={form.coverUrl}
                onChange={(coverUrl) => setForm((f) => ({ ...f, coverUrl }))}
              >
                <div className="relative aspect-[16/7] w-full overflow-hidden rounded-2xl bg-[var(--host-soft)] ring-1 ring-ink/10">
                  {form.coverUrl ? (
                    <img src={form.coverUrl} alt="" className="size-full object-cover" />
                  ) : (
                    <span className="absolute inset-0 grid place-items-center text-[13px] text-ink-3">No cover photo yet</span>
                  )}
                </div>
              </ImagePicker>
              {fieldErrors.coverUrl && <p className="text-[13px] text-danger">{fieldErrors.coverUrl}</p>}
              <TextField label="Host name" value={form.name} onChange={set('name')} error={fieldErrors.name} maxLength={LIMITS.nameMax} />
              <TextField
                label="Public page address"
                prefix={`${window.location.host}/h/`}
                value={form.handle}
                onChange={set('handle')}
                error={handleError(handleStatus, fieldErrors.handle)}
                hint={<HandleHint status={handleStatus} idle="Changing this breaks any links you’ve already shared." />}
                maxLength={30}
                spellCheck={false}
                autoCapitalize="off"
              />
            </Section>
            <Section title="About" description="What should people know before they book?">
              <TextArea
                label="Description"
                optional
                value={form.description}
                onChange={set('description')}
                error={fieldErrors.description}
                maxLength={LIMITS.description}
                rows={5}
                placeholder="e.g. Small-group reformer Pilates in Northcote. Classes are capped at eight…"
              />
            </Section>
            <Section title="Location">
              <div className="grid gap-5 sm:grid-cols-2">
                <TextField label="City" optional value={form.city} onChange={set('city')} error={fieldErrors.city} maxLength={LIMITS.place} />
                <TextField label="Suburb" optional value={form.suburb} onChange={set('suburb')} error={fieldErrors.suburb} maxLength={LIMITS.place} />
              </div>
            </Section>
            <Section title="Contact & links" description="Shown as buttons on your public page.">
              <TextField label="Website" optional type="url" inputMode="url" placeholder="yourstudio.com.au" value={form.website} onChange={set('website')} error={fieldErrors.website} />
              <TextField label="Instagram" optional prefix="@" placeholder="yourstudio" value={form.instagram} onChange={set('instagram')} error={fieldErrors.instagram} />
              <TextField label="Public contact email" optional type="email" placeholder="hello@yourstudio.com.au" value={form.publicEmail} onChange={set('publicEmail')} error={fieldErrors.publicEmail} />
            </Section>
          </div>
          <div className="sticky bottom-0 flex flex-wrap items-center justify-end gap-3 border-t border-line bg-surface/95 px-5 py-4 sm:px-6">
            {dirty && <p className="mr-auto text-sm text-ink-2">You have unsaved changes.</p>}
            <Button
              variant="ghost"
              disabled={!dirty || save.isPending}
              onClick={() => {
                setForm(initial);
                setFieldErrors({});
              }}
            >
              Discard
            </Button>
            <Button type="submit" loading={save.isPending} disabled={!dirty || handleStatus.state === 'checking'}>
              Save changes
            </Button>
          </div>
        </Card>
      </form>

      <aside className="self-start lg:sticky lg:top-28" aria-label="Live preview">
        <p className="eyebrow mb-3">Live preview</p>
        <div className="overflow-hidden rounded-[20px] border border-line bg-surface shadow-lift">
          <HostProfileHeader host={preview} compact headingLevel="h3" />
        </div>
      </aside>
    </div>
  );
}

export default function ProfileEditor() {
  const ws = useWorkspace();
  if (!ws.permissions.includes('profile.edit')) return <NoPermissionPanel what="edit the public profile" />;
  // Re-mount after each save so the form shows the server's normalised values.
  return <ProfileForm key={ws.host.updatedAt} host={ws.host} />;
}
