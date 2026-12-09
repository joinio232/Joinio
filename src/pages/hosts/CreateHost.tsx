import { useMutation } from '@tanstack/react-query';
import { ArrowLeft, ArrowRight, Briefcase, DoorOpen, HeartHandshake, Landmark, Layers, Repeat, Ticket, UserRound, UsersRound } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router';
import { handleError, HandleHint } from '../../components/host/HandleHint';
import { HostPoster } from '../../components/host/HostPoster';
import { Button } from '../../components/ui/Button';
import { Page } from '../../components/ui/Card';
import { FormError, TextField } from '../../components/ui/Field';
import { RadioCard } from '../../components/ui/RadioCard';
import { useToast } from '../../components/ui/Toast';
import { ACTIVITY_FOCUS, api, ApiError, errorMessage, HOST_COLORS, HOST_TYPES, type ActivityFocus, type HostType } from '../../lib/backend';
import { cx } from '../../lib/cx';
import { ACTIVITY_FOCUS_DETAILS, ACTIVITY_FOCUS_LABELS, HOST_TYPE_DETAILS, HOST_TYPE_LABELS } from '../../lib/labels';
import { useMyHosts, useRefreshAll } from '../../lib/queries';
import { useHandleCheck } from '../../lib/useHandleCheck';
import { slugify } from '../../lib/validation';

const TYPE_ICONS: Record<HostType, ReactNode> = {
  individual: <UserRound className="size-5" />,
  business: <Briefcase className="size-5" />,
  studio: <DoorOpen className="size-5" />,
  group: <UsersRound className="size-5" />,
  charity: <HeartHandshake className="size-5" />,
  organisation: <Landmark className="size-5" />,
};

const FOCUS_ICONS: Record<ActivityFocus, ReactNode> = {
  events: <Ticket className="size-5" />,
  classes: <Repeat className="size-5" />,
  both: <Layers className="size-5" />,
};

const STEPS = [
  { title: 'Who’s hosting?', intro: 'This helps us set things up the right way for you. You can change it later.' },
  { title: 'What will you run?', intro: 'Events and classes live under the same host, so choose both if you need them. You can change this later.' },
  { title: 'Name your host', intro: 'This is how people will see you on Joinio.' },
];

const FIELD_STEP: Record<string, number> = { hostType: 0, activityFocus: 1 };

export default function CreateHost() {
  const navigate = useNavigate();
  const toast = useToast();
  const refreshAll = useRefreshAll();
  const { data: myHosts = [] } = useMyHosts();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const firstRender = useRef(true);

  const [step, setStep] = useState(0);
  const [hostType, setHostType] = useState<HostType | null>(null);
  const [focus, setFocus] = useState<ActivityFocus | null>(null);
  const [name, setName] = useState('');
  const [handle, setHandle] = useState('');
  const [handleEdited, setHandleEdited] = useState(false);
  const [city, setCity] = useState('');
  const [suburb, setSuburb] = useState('');
  const [stepError, setStepError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const effectiveHandle = handleEdited ? handle : slugify(name);
  const handleStatus = useHandleCheck(effectiveHandle);

  // Mirror the backend's colour choice so the preview matches the result.
  const usedColors = new Set(myHosts.map((h) => h.host.color));
  const previewColor = HOST_COLORS.find((c) => !usedColors.has(c)) ?? 'ember';

  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    headingRef.current?.focus();
  }, [step]);

  const create = useMutation({
    mutationFn: () => api.createHost({ name, handle: effectiveHandle, hostType: hostType!, activityFocus: focus!, city, suburb }),
    onSuccess: (host) => {
      refreshAll();
      toast.success(`${host.name} is ready. You’re its Owner.`);
      navigate(`/manage/${host.handle}`, { replace: true });
    },
    onError: (err) => {
      if (err instanceof ApiError) {
        setFieldErrors(err.fieldErrors);
        const earliest = Math.min(...Object.keys(err.fieldErrors).map((f) => FIELD_STEP[f] ?? 2));
        if (Number.isFinite(earliest) && earliest < 2) setStep(earliest);
      }
    },
  });

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    setStepError(null);
    if (step === 0) {
      if (!hostType) return setStepError('Choose who’s hosting to continue.');
      return setStep(1);
    }
    if (step === 1) {
      if (!focus) return setStepError('Choose what you’ll run to continue.');
      return setStep(2);
    }
    const errs: Record<string, string> = {};
    if (name.trim().length < 2) errs.name = 'Enter a host name.';
    if (!effectiveHandle) errs.handle = 'Choose a public page address.';
    else if (handleStatus.state === 'unavailable') errs.handle = handleStatus.reason;
    setFieldErrors(errs);
    if (Object.keys(errs).length === 0) create.mutate();
  };

  const back = () => {
    setStepError(null);
    setStep((s) => Math.max(0, s - 1));
  };

  return (
    <Page>
      <div className="grid gap-12 lg:grid-cols-[minmax(0,1fr)_340px] lg:gap-20">
        <form onSubmit={onSubmit} noValidate className="min-w-0">
          <Link to="/home" className="inline-flex items-center gap-1.5 text-sm font-medium text-ink-2 hover:text-ink">
            <ArrowLeft className="size-4" aria-hidden="true" />
            Cancel
          </Link>

          <div className="mt-8 flex items-center gap-4">
            <p className="eyebrow shrink-0">
              Create a host · Step {step + 1} of {STEPS.length}
            </p>
            <div className="flex flex-1 gap-1.5" aria-hidden="true">
              {STEPS.map((_, i) => (
                <span key={i} className={cx('h-1 flex-1 rounded-full transition-colors duration-300', i <= step ? 'bg-ink' : 'bg-line')} />
              ))}
            </div>
          </div>

          <h1 ref={headingRef} tabIndex={-1} className="mt-5 text-4xl outline-none sm:text-5xl">
            {STEPS[step].title}
          </h1>
          <p className="mt-3 max-w-xl text-ink-2">{STEPS[step].intro}</p>

          <div className="mt-8">
            {step === 0 && (
              <fieldset>
                <legend className="sr-only">Who’s hosting</legend>
                <div className="grid gap-3 sm:grid-cols-2">
                  {HOST_TYPES.map((t) => (
                    <RadioCard
                      key={t}
                      name="hostType"
                      value={t}
                      checked={hostType === t}
                      onChange={(v) => {
                        setHostType(v);
                        setStepError(null);
                      }}
                      title={HOST_TYPE_LABELS[t]}
                      description={HOST_TYPE_DETAILS[t]}
                      icon={TYPE_ICONS[t]}
                    />
                  ))}
                </div>
              </fieldset>
            )}

            {step === 1 && (
              <fieldset>
                <legend className="sr-only">What you’ll run</legend>
                <div className="grid gap-3">
                  {ACTIVITY_FOCUS.map((f) => (
                    <RadioCard
                      key={f}
                      name="activityFocus"
                      value={f}
                      checked={focus === f}
                      onChange={(v) => {
                        setFocus(v);
                        setStepError(null);
                      }}
                      title={ACTIVITY_FOCUS_LABELS[f]}
                      description={ACTIVITY_FOCUS_DETAILS[f]}
                      icon={FOCUS_ICONS[f]}
                    />
                  ))}
                </div>
              </fieldset>
            )}

            {step === 2 && (
              <div className="flex max-w-xl flex-col gap-5">
                <FormError message={create.isError && Object.keys(fieldErrors).length === 0 ? errorMessage(create.error) : null} />
                <TextField
                  label="Host name"
                  placeholder="e.g. Northside Pilates Studio"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  error={fieldErrors.name}
                  maxLength={80}
                  autoFocus
                />
                <TextField
                  label="Public page address"
                  prefix={`${window.location.host}/h/`}
                  value={effectiveHandle}
                  onChange={(e) => {
                    setHandleEdited(true);
                    setHandle(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ''));
                  }}
                  error={handleError(handleStatus, fieldErrors.handle)}
                  hint={<HandleHint status={handleStatus} idle="Lowercase letters, numbers and hyphens. You can change it later." />}
                  maxLength={30}
                  spellCheck={false}
                  autoCapitalize="off"
                />
                <div className="grid gap-5 sm:grid-cols-2">
                  <TextField label="City" optional placeholder="e.g. Melbourne" value={city} onChange={(e) => setCity(e.target.value)} error={fieldErrors.city} maxLength={60} />
                  <TextField label="Suburb" optional placeholder="e.g. Northcote" value={suburb} onChange={(e) => setSuburb(e.target.value)} error={fieldErrors.suburb} maxLength={60} />
                </div>
              </div>
            )}

            {stepError && (
              <p role="alert" className="mt-4 text-sm font-medium text-danger">
                {stepError}
              </p>
            )}
          </div>

          <div className="mt-10 flex items-center gap-3 border-t border-line pt-6">
            {step > 0 && (
              <Button variant="ghost" onClick={back} disabled={create.isPending}>
                <ArrowLeft className="size-4" aria-hidden="true" />
                Back
              </Button>
            )}
            <Button type="submit" size="lg" className="ml-auto" loading={create.isPending}>
              {step < 2 ? 'Continue' : 'Create host'}
              {step < 2 && <ArrowRight className="size-4" aria-hidden="true" />}
            </Button>
          </div>
        </form>

        <aside className="self-start lg:sticky lg:top-28" aria-label="Preview">
          <p className="eyebrow">Preview</p>
          <HostPoster
            className="mt-3"
            host={{ name, color: previewColor, logoUrl: null, hostType, activityFocus: focus, suburb, city }}
          />
          <div className="mt-5 rounded-2xl bg-paper-2 p-4 text-sm text-ink-2">
            <p className="font-semibold text-ink">You’ll be the Owner</p>
            <p className="mt-1">
              A host is its own account, separate from your personal one. You can add a logo, description and links next, and invite your
              team whenever you’re ready.
            </p>
          </div>
        </aside>
      </div>
    </Page>
  );
}
