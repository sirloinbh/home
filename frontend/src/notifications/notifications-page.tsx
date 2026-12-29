import { useId } from 'react';

import type {
  NotificationKind,
  NotificationSetting,
  NotificationSettingInput,
} from '../../../shared/contract';
import { LoadFailed, LoadingRegion } from '../components/load-state/load-state';
import { ToggleChips } from '../components/toggle-chips/toggle-chips';
import { Checkbox } from '../components/ui/checkbox';
import { Label } from '../components/ui/label';
import { Notice } from '../components/ui/notice';
import { PageHeader } from '../components/ui/page-header';
import { Switch } from '../components/ui/switch';
import { apiKey, useApiMutation, useApiQuery } from '../lib/query';
import { errorText } from '../lib/use-notice';
import { NotificationsCard } from '../notifications-card';
import { RefreshFailed } from '../refresh-failed';

// #37 What home notifies about: this device on top, then one setting per kind. A change is saved at once.

const PATH = '/api/notification-settings';
const KEY = apiKey(PATH);

const kinds: Record<NotificationKind, { label: string; text: string }> = {
  reminder: { label: 'Reminders', text: 'Before something you planned.' },
  urgent: {
    label: 'Urgent',
    text: 'Shortly before a fixed event such as an interview. Also sent during quiet hours.',
  },
  conflict: { label: 'Conflicts', text: 'When two plans clash.' },
  proposal: { label: 'Proposals', text: 'When a new schedule waits for your answer.' },
  report: { label: 'Reports', text: 'When a review is ready.' },
};

const leadLabels: Record<number, string> = {
  1440: '1 day',
  120: '2 hours',
  60: '1 hour',
  30: '30 minutes',
  10: '10 minutes',
};
const leadText = (minutes: number) => leadLabels[minutes] ?? `${minutes} minutes`;

function KindSetting({ setting }: { setting: NotificationSetting }) {
  const id = useId();
  const { kind, ...current } = setting;
  const { label, text } = kinds[kind];
  const save = useApiMutation<NotificationSetting, NotificationSettingInput>(
    (body) => ({ path: `${PATH}/${kind}`, method: 'PUT', body }),
    { invalidate: [KEY] },
  );
  // While a change is saved the controls already show it; a failed one falls back to the saved value.
  const shown = save.isPending ? save.variables : current;
  const change = (part: Partial<NotificationSettingInput>) => {
    if (!save.isPending) save.mutate({ ...current, ...part });
  };
  const on = shown.channels.includes('web-push');
  // A time saved outside the offered ones stays visible and can be switched off.
  const leads = [...new Set([...Object.keys(leadLabels).map(Number), ...current.leadMinutes])].sort(
    (a, b) => b - a,
  );
  return (
    <li className="flex flex-col gap-3 rounded-md border border-border p-4">
      <div className="flex items-start justify-between gap-4">
        <div className="flex min-w-0 flex-col gap-1">
          <Label htmlFor={`${id}-on`} className="text-body font-medium">
            {label}
          </Label>
          <p id={`${id}-text`} className="text-body-sm text-muted-foreground">
            {text}
          </p>
        </div>
        <Switch
          id={`${id}-on`}
          aria-describedby={`${id}-text`}
          checked={on}
          onCheckedChange={(checked) =>
            change({
              channels: [
                ...current.channels.filter((channel) => channel !== 'web-push'),
                ...(checked ? (['web-push'] as const) : []),
              ],
            })
          }
        />
      </div>
      {on && (kind === 'reminder' || kind === 'urgent') ? (
        <div className="flex flex-col gap-3">
          <p id={`${id}-lead`} className="text-body-sm font-medium">
            How long before
          </p>
          <ToggleChips
            type="multiple"
            aria-labelledby={`${id}-lead`}
            options={leads.map((minutes) => ({ value: String(minutes), label: leadText(minutes) }))}
            value={shown.leadMinutes.map(String)}
            onValueChange={(value) => change({ leadMinutes: value.map(Number) })}
          />
          {kind === 'reminder' ? (
            <div className="flex min-h-10 items-center gap-3">
              <Checkbox
                id={`${id}-evening`}
                checked={shown.eveningBefore}
                onCheckedChange={(checked) => change({ eveningBefore: checked === true })}
              />
              <Label htmlFor={`${id}-evening`}>Also at 21:00 the evening before</Label>
            </div>
          ) : null}
        </div>
      ) : null}
      <Notice notice={save.error ? { kind: 'error', text: errorText(save.error) } : undefined} />
    </li>
  );
}

export function NotificationsPage() {
  const query = useApiQuery<NotificationSetting[]>(KEY, PATH);
  return (
    <section aria-labelledby="page-title" className="flex flex-col gap-4">
      <PageHeader
        title="Notifications"
        description="What you are told about. Between 23:00 and 07:00 only urgent ones are sent; the rest wait until 07:00."
      />
      <NotificationsCard title="This device" />
      {query.data === undefined ? (
        query.isError ? (
          <LoadFailed message={query.error.message} onRetry={() => void query.refetch()} />
        ) : (
          <LoadingRegion label="Loading the notification settings" />
        )
      ) : (
        <>
          <RefreshFailed query={query} />
          <ul aria-label="Kinds of notifications" className="flex flex-col gap-3">
            {query.data.map((setting) => (
              <KindSetting key={setting.kind} setting={setting} />
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
