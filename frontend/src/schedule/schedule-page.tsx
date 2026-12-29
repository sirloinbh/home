import type { ComponentProps } from 'react';

import type { Schedule, ScheduleKind } from '../../../shared/contract';
import { LoadFailed, LoadingRegion } from '../components/load-state/load-state';
import { Badge } from '../components/ui/badge';
import { EmptyState } from '../components/ui/empty-state';
import { PageHeader } from '../components/ui/page-header';
import { formatDuration } from '../lib/format';
import { apiKey, useApiQuery } from '../lib/query';
import { RefreshFailed } from '../refresh-failed';
import { appLabel, appLink } from '../today-data';
import {
  appNotes,
  byDay,
  dayTitle,
  kindLabels,
  type PlannedItem,
  scheduleRange,
  timeText,
} from './schedule-text';

// #31 The next 14 days from every app, by day. The kind is written out as well, so the colour is never the only sign.

const PATH = '/api/schedule';

const kindColors: Record<ScheduleKind, ComponentProps<typeof Badge>['variant']> = {
  // Not `destructive`: its text cannot be read until design-system#351 is released.
  interview: 'warning',
  exam: 'warning',
  workout: 'success',
  study: 'default',
  routine: 'secondary',
  task: 'outline',
  other: 'outline',
};

function PlanItem({ item }: { item: PlannedItem }) {
  const href = appLink(item.app, item.path);
  const details = [
    appLabel(item.app),
    ...(item.minutes ? [formatDuration(item.minutes)] : []),
    ...(item.status === 'planned' ? [] : [item.status === 'done' ? 'Done' : 'Skipped']),
  ];
  return (
    <li className="flex items-start gap-3 rounded-md border border-border p-3">
      <p className="w-16 shrink-0 text-body-sm text-muted-foreground">{timeText(item)}</p>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        {href ? (
          <a className="font-medium break-words underline underline-offset-4" href={href}>
            {item.title}
          </a>
        ) : (
          <p className="font-medium break-words">{item.title}</p>
        )}
        <p className="text-body-sm text-muted-foreground">{details.join(' · ')}</p>
      </div>
      <Badge variant={kindColors[item.kind]}>{kindLabels[item.kind]}</Badge>
    </li>
  );
}

function Plans({ schedule, today }: { schedule: Schedule; today: string }) {
  if (!schedule.connected)
    return (
      <EmptyState
        title="The apps are not connected yet"
        description="The server has no access to the AI service, which reads the plans of the apps."
      />
    );
  const notes = appNotes(schedule.apps);
  return (
    <>
      {notes.length > 0 ? (
        <ul aria-label="Apps that did not answer" className="flex flex-col gap-1">
          {notes.map((note) => (
            <li key={note} className="text-body-sm text-muted-foreground">
              {note}
            </li>
          ))}
        </ul>
      ) : null}
      {schedule.items.length === 0 ? (
        <EmptyState
          title="No plans in the next 14 days"
          description="Plans you make in the apps show up here."
        />
      ) : (
        byDay(schedule.items).map(([day, items]) => (
          <section key={day} aria-labelledby={`day-${day}`} className="flex flex-col gap-2">
            <h2 id={`day-${day}`}>{dayTitle(day, today)}</h2>
            <ul className="flex flex-col gap-2">
              {items.map((item) => (
                <PlanItem key={`${item.app}/${item.id}`} item={item} />
              ))}
            </ul>
          </section>
        ))
      )}
    </>
  );
}

export function SchedulePage() {
  const { from, to } = scheduleRange();
  const query = useApiQuery<Schedule>(apiKey(PATH, from), `${PATH}?from=${from}&to=${to}`);
  return (
    <section aria-labelledby="page-title" className="flex flex-col gap-4">
      <PageHeader title="Schedule" description="Your plans from every app for the next 14 days." />
      {query.data === undefined ? (
        query.isError ? (
          <LoadFailed message={query.error.message} onRetry={() => void query.refetch()} />
        ) : (
          <LoadingRegion label="Loading the schedule" />
        )
      ) : (
        <>
          <RefreshFailed query={query} />
          <Plans schedule={query.data} today={from} />
        </>
      )}
    </section>
  );
}
