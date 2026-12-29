import { type ComponentProps, useRef } from 'react';

import type { BlockKind, Plan, Schedule } from '../../../shared/contract';
import { LoadFailed, LoadingRegion } from '../components/load-state/load-state';
import { Badge } from '../components/ui/badge';
import { Button } from '../components/ui/button';
import { EmptyState } from '../components/ui/empty-state';
import { Notice } from '../components/ui/notice';
import { PageHeader } from '../components/ui/page-header';
import { formatDuration } from '../lib/format';
import { apiKey, useApiQuery } from '../lib/query';
import { errorText, useNotice } from '../lib/use-notice';
import { RefreshFailed } from '../refresh-failed';
import { appLabel, appLink } from '../today-data';
import { blockLabels, entriesOf, type Entry, useAnswer, usePlan } from './plan-data';
import { Conflicts, Proposals } from './proposals';
import { appNotes, byDay, dayTitle, scheduleRange, timeText } from './schedule-text';

// #31 The next 14 days from every app, by day, with the times home planned (#34). The kind is written out as well, so the colour is never the only sign.

const PATH = '/api/schedule';

const kindColors: Record<BlockKind, ComponentProps<typeof Badge>['variant']> = {
  // Not `destructive`: its text cannot be read until design-system#351 is released.
  interview: 'warning',
  exam: 'warning',
  workout: 'success',
  study: 'default',
  routine: 'secondary',
  task: 'outline',
  other: 'outline',
  project: 'default',
  preparation: 'secondary',
};

function EntryRow({ entry, onRemove }: { entry: Entry; onRemove: (id: number) => void }) {
  const { item, block, start } = entry;
  const source = (item ?? block)!;
  const href = item && appLink(item.app, item.path);
  const minutes = block?.minutes ?? item?.minutes;
  const details = [
    ...(item ? [appLabel(item.app)] : []),
    ...(minutes ? [formatDuration(minutes)] : []),
    ...(!item || item.status === 'planned' ? [] : [item.status === 'done' ? 'Done' : 'Skipped']),
    ...(block ? ['Confirmed'] : []),
  ];
  return (
    <li className="flex items-start gap-3 rounded-md border border-border p-3">
      <p className="w-16 shrink-0 text-body-sm text-muted-foreground">
        {timeText({ start, fixed: item?.fixed ?? false })}
      </p>
      <div className="flex min-w-0 flex-1 flex-col items-start gap-1">
        {href ? (
          <a className="font-medium break-words underline underline-offset-4" href={href}>
            {source.title}
          </a>
        ) : (
          <p className="font-medium break-words">{source.title}</p>
        )}
        <p className="text-body-sm text-muted-foreground">{details.join(' · ')}</p>
        {block ? (
          <Button
            type="button"
            variant="outline"
            aria-label={`Remove the planned time of ${source.title}`}
            onClick={() => onRemove(block.id)}
          >
            Remove time
          </Button>
        ) : null}
      </div>
      <Badge variant={kindColors[source.kind]}>{blockLabels[source.kind]}</Badge>
    </li>
  );
}

function Plans({
  schedule,
  plan,
  today,
  onRemove,
}: {
  schedule: Schedule;
  plan: Plan | undefined;
  today: string;
  onRemove: (id: number) => void;
}) {
  if (!schedule.connected)
    return (
      <EmptyState
        title="The apps are not connected yet"
        description="The server has no access to the AI service, which reads the plans of the apps."
      />
    );
  const notes = appNotes(schedule.apps);
  const entries = entriesOf(schedule.items, plan?.blocks ?? []);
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
      {entries.length === 0 ? (
        <EmptyState
          title="No plans in the next 14 days"
          description="Plans you make in the apps show up here."
        />
      ) : (
        byDay(entries).map(([day, ofDay]) => (
          <section key={day} aria-labelledby={`day-${day}`} className="flex flex-col gap-2">
            <h2 id={`day-${day}`}>{dayTitle(day, today)}</h2>
            <ul className="flex flex-col gap-2">
              {ofDay.map((entry) => (
                <EntryRow
                  key={entry.item ? `${entry.item.app}/${entry.item.id}` : entry.block?.id}
                  entry={entry}
                  onRemove={onRemove}
                />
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
  const plan = usePlan();
  const { notice, status, error, clear } = useNotice();
  const titleRef = useRef<HTMLHeadingElement>(null);
  const answer = useAnswer((changed, { ids, status: answered }) => {
    // The button that was pressed is gone. The proposals, if any are left, follow the title.
    titleRef.current?.focus();
    if (changed < ids.length) error('The plan changed in the meantime. Check it and answer again.');
    else status(answered === 'confirmed' ? 'Confirmed.' : 'Removed from the plan.');
  });
  const send = (input: Parameters<typeof answer.mutate>[0]) => {
    if (answer.isPending) return;
    clear();
    answer.mutate(input, { onError: (cause) => error(errorText(cause)) });
  };
  return (
    <section aria-labelledby="page-title" className="flex flex-col gap-4">
      <PageHeader
        title="Schedule"
        description="Your plans from every app for the next 14 days."
        headingRef={titleRef}
      />
      <Notice notice={notice} />
      {query.data === undefined ? (
        query.isError ? (
          <LoadFailed message={query.error.message} onRetry={() => void query.refetch()} />
        ) : (
          <LoadingRegion label="Loading the schedule" />
        )
      ) : (
        <>
          <RefreshFailed query={query} />
          {query.data.connected && plan.isError ? (
            <LoadFailed message={plan.error.message} onRetry={() => void plan.refetch()} />
          ) : null}
          {query.data.connected && plan.data ? (
            <>
              <Conflicts conflicts={plan.data.conflicts} />
              <Proposals plan={plan.data} pending={answer.isPending} onAnswer={send} />
            </>
          ) : null}
          <Plans
            schedule={query.data}
            plan={plan.data}
            today={from}
            onRemove={(id) => send({ ids: [id], status: 'declined' })}
          />
        </>
      )}
    </section>
  );
}
