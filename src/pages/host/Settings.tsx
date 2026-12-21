import { useMutation } from '@tanstack/react-query';
import { ArrowRight, Check } from 'lucide-react';
import { useEffect, useId, useState, type FormEvent } from 'react';
import { NoPermissionPanel } from '../../components/StateViews';
import { HostMark } from '../../components/ui/Avatar';
import { Button } from '../../components/ui/Button';
import { Card, CardHeader } from '../../components/ui/Card';
import { FormError, inputClasses } from '../../components/ui/Field';
import { RadioCard } from '../../components/ui/RadioCard';
import { useToast } from '../../components/ui/Toast';
import { ACTIVITY_FOCUS, api, errorMessage, HOST_COLORS, HOST_TYPES, type ActivityFocus, type HostColor, type HostType, type WorkspaceHost } from '../../lib/backend';
import { setColorPreview } from '../../lib/colorPreview';
import { cx } from '../../lib/cx';
import { HOST_COLOR_TOKENS, hostVars } from '../../lib/hostColors';
import { ACTIVITY_FOCUS_DETAILS, ACTIVITY_FOCUS_LABELS, HOST_TYPE_DETAILS, HOST_TYPE_LABELS } from '../../lib/labels';
import { useRefreshAll, useWorkspace } from '../../lib/queries';
import { COMMON_TIMEZONES } from '../../lib/timezone';

/**
 * A small stand-in for where the colour shows: the workspace header (band, rule, tab), the Home card
 * link and checklist ticks. It sits beside the swatches, so the effect is visible without scrolling.
 */
function ColorPreview({ host, color }: { host: WorkspaceHost; color: HostColor }) {
  return (
    <div
      aria-hidden="true"
      style={hostVars(color)}
      className="mt-5 overflow-hidden rounded-2xl border border-line bg-paper shadow-card [&_*]:transition-colors [&_*]:duration-300"
    >
      <div className="h-[3px] bg-[var(--host)]" />
      <div className="border-b border-[var(--host)]/20 bg-[color-mix(in_oklab,var(--host)_16%,var(--host-soft))] px-4 pt-4">
        <div className="flex min-w-0 items-center gap-3">
          <HostMark name={host.name} logoUrl={host.logoUrl} color={color} size="sm" />
          <div className="min-w-0">
            <p className="text-[11px] font-medium text-ink-2">Host workspace</p>
            <p className="truncate font-display text-lg leading-tight font-semibold tracking-tight">{host.name}</p>
          </div>
        </div>
        <div className="mt-3 flex gap-4 text-[13px] font-medium">
          <span className="relative pb-2 text-ink">
            Overview
            <span className="absolute inset-x-0 bottom-0 h-[3px] rounded-t-full bg-[var(--host)]" />
          </span>
          <span className="pb-2 text-ink-2">Team</span>
          <span className="pb-2 text-ink-2 max-[380px]:hidden">Settings</span>
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 bg-surface px-4 py-3">
        <span className="flex items-center gap-2 text-[13px] text-ink-2">
          <span className="grid size-5 place-items-center rounded-full bg-[var(--host)] text-white">
            <Check className="size-3" strokeWidth={3} />
          </span>
          Profile checklist
        </span>
        <span className="inline-flex items-center gap-1 text-[13px] font-semibold text-[var(--host)]">
          Open workspace
          <ArrowRight className="size-3.5" />
        </span>
      </div>
    </div>
  );
}

function SettingsForm({ host }: { host: WorkspaceHost }) {
  const toast = useToast();
  const refreshAll = useRefreshAll();
  const tzId = useId();
  const [hostType, setHostType] = useState<HostType>(host.hostType);
  const [focus, setFocus] = useState<ActivityFocus>(host.activityFocus);
  const [color, setColor] = useState<HostColor>(host.color);
  const [timezone, setTimezone] = useState<string>(host.timezone || 'Australia/Melbourne');
  const dirty =
    hostType !== host.hostType ||
    focus !== host.activityFocus ||
    color !== host.color ||
    timezone !== (host.timezone || 'Australia/Melbourne');
  const previewing = color !== host.color;

  // Try the colour on the real workspace (header rule and workspace band) while choosing.
  // Discarding, saving (the form remounts with the saved host) or leaving the page all end the preview.
  useEffect(() => setColorPreview(previewing ? { hostId: host.id, color } : null), [previewing, host.id, color]);
  useEffect(() => () => setColorPreview(null), []);

  const save = useMutation({
    mutationFn: () => api.updateHostSettings(host.id, { hostType, activityFocus: focus, color, timezone }),
    onSuccess: () => {
      toast.success('Settings saved.');
      refreshAll();
    },
  });

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate();
  };

  return (
    <form onSubmit={onSubmit} noValidate className="flex max-w-3xl flex-col gap-6">
      <FormError message={save.isError ? errorMessage(save.error) : null} />

      <Card>
        <CardHeader title="Who’s hosting" description="Shown on your public page under your name." />
        <fieldset className="p-5 sm:p-6">
          <legend className="sr-only">Who’s hosting</legend>
          <div className="grid gap-2.5 sm:grid-cols-2">
            {HOST_TYPES.map((t) => (
              <RadioCard key={t} compact name="hostType" value={t} checked={hostType === t} onChange={setHostType} title={HOST_TYPE_LABELS[t]} description={HOST_TYPE_DETAILS[t]} />
            ))}
          </div>
        </fieldset>
      </Card>

      <Card>
        <CardHeader title="What you run" description="One host can run events, classes or both." />
        <fieldset className="p-5 sm:p-6">
          <legend className="sr-only">What you run</legend>
          <div className="grid gap-2.5 sm:grid-cols-3">
            {ACTIVITY_FOCUS.map((f) => (
              <RadioCard key={f} compact name="activityFocus" value={f} checked={focus === f} onChange={setFocus} title={ACTIVITY_FOCUS_LABELS[f]} description={ACTIVITY_FOCUS_DETAILS[f]} />
            ))}
          </div>
        </fieldset>
      </Card>

      <Card>
        <CardHeader title="Workspace colour" description="Helps you and your team tell your hosts apart at a glance. Also used on your public page." />
        <fieldset className="p-5 sm:p-6">
          <legend className="sr-only">Workspace colour</legend>
          <div className="flex flex-wrap gap-3">
            {HOST_COLORS.map((c) => {
              const tone = HOST_COLOR_TOKENS[c];
              const checked = color === c;
              return (
                <label
                  key={c}
                  className={cx(
                    'flex cursor-pointer items-center gap-2.5 rounded-full border py-1.5 pr-4 pl-1.5 transition-colors',
                    checked ? 'border-ink bg-surface' : 'border-line-strong hover:border-ink/40',
                    'has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ember',
                  )}
                >
                  <input type="radio" name="color" value={c} checked={checked} onChange={() => setColor(c)} className="sr-only" />
                  <span className="grid size-7 place-items-center rounded-full text-white" style={{ background: tone.strong }} aria-hidden="true">
                    {checked && <Check className="size-3.5" strokeWidth={3} />}
                  </span>
                  <span className="text-sm font-medium">{tone.label}</span>
                </label>
              );
            })}
          </div>
          <ColorPreview host={host} color={color} />
          <p className="mt-3 text-[13px] text-ink-3" aria-live="polite">
            {previewing
              ? `Previewing ${HOST_COLOR_TOKENS[color].label} across this workspace. Nothing changes for anyone else until you save.`
              : 'This is your saved colour.'}
          </p>
        </fieldset>
      </Card>

      <Card>
        <CardHeader title="Time zone" description="Default time zone used when scheduling new events and classes for this host." />
        <div className="p-5 sm:p-6">
          <label htmlFor={tzId} className="mb-1.5 block text-sm font-medium text-ink">
            Default host time zone
          </label>
          <select
            id={tzId}
            value={timezone}
            onChange={(e) => setTimezone(e.target.value)}
            className={cx(inputClasses, 'h-11 max-w-md')}
          >
            {COMMON_TIMEZONES.map((tz) => (
              <option key={tz.value} value={tz.value}>
                {tz.label}
              </option>
            ))}
            {!COMMON_TIMEZONES.some((tz) => tz.value === timezone) && (
              <option value={timezone}>{timezone}</option>
            )}
          </select>
        </div>
      </Card>

      <div className="flex flex-wrap items-center justify-end gap-3">
        {dirty && <p className="mr-auto text-sm text-ink-2">You have unsaved changes.</p>}
        <Button
          variant="ghost"
          disabled={!dirty || save.isPending}
          onClick={() => {
            setHostType(host.hostType);
            setFocus(host.activityFocus);
            setColor(host.color);
            setTimezone(host.timezone || 'Australia/Melbourne');
          }}
        >
          Discard
        </Button>
        <Button type="submit" loading={save.isPending} disabled={!dirty}>
          Save settings
        </Button>
      </div>

      <p className="rounded-2xl border border-dashed border-line-strong px-4 py-3.5 text-sm text-ink-3">
        Transferring ownership and closing a host account aren’t available yet.
      </p>
    </form>
  );
}

export default function Settings() {
  const ws = useWorkspace();
  if (!ws.permissions.includes('settings.edit')) return <NoPermissionPanel what="change host settings" />;
  return <SettingsForm key={ws.host.updatedAt} host={ws.host} />;
}
