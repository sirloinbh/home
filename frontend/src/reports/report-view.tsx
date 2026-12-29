import type { Report, ReportData } from '../../../shared/contract';
import { Markdown } from '../components/markdown/markdown';
import { formatDate } from '../lib/format';
import { blockLabels, conflictText } from '../schedule/plan-data';
import { appLabel } from '../today-data';
import { bestAndWorst, blocksText, daysText, doneText, total } from './reports-data';

// #36 One report: the text of Claude, then the figures. The figures are complete without the text.

/** A name and a value per line. */
function Figures({ label, rows }: { label: string; rows: [name: string, value: string][] }) {
  return (
    <dl aria-label={label} className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1">
      {rows.map(([name, value]) => (
        <div key={name} className="contents">
          <dt className="min-w-0 break-words text-muted-foreground">{name}</dt>
          <dd className="text-right">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function Past({ past }: Pick<ReportData, 'past'>) {
  const ends = bestAndWorst(past.parts);
  const part = (name: string, value: (typeof past.parts)[number]): [string, string] => [
    `${name}: ${daysText(value.from, value.to)}`,
    doneText(value),
  ];
  const unit = past.parts.length === 7 ? 'day' : 'week';
  return (
    <section className="flex flex-col gap-3">
      <h3>Planned and done, {daysText(past.from, past.to)}</h3>
      {past.kinds.length === 0 ? (
        <p className="text-muted-foreground">Nothing was planned in the apps.</p>
      ) : (
        <>
          <Figures
            label="By kind"
            rows={[
              ['All plans', doneText(total(past.kinds))],
              ...past.kinds.map((row): [string, string] => [blockLabels[row.kind], doneText(row)]),
            ]}
          />
          <Figures
            label="By app"
            rows={past.apps.map((row) => [appLabel(row.app), doneText(row)])}
          />
        </>
      )}
      {ends ? (
        <Figures
          label="Best and worst"
          rows={[part(`Best ${unit}`, ends.best), part(`Worst ${unit}`, ends.worst)]}
        />
      ) : null}
      {past.blocks.count > 0 ? <p>{blocksText(past.blocks)}</p> : null}
    </section>
  );
}

function Ahead({ ahead }: { ahead: NonNullable<ReportData['ahead']> }) {
  const oneDay = ahead.from === ahead.to;
  const when = (start: string) => {
    const time = start.length > 10 ? start.slice(11, 16) : 'Any time';
    return oneDay ? time : `${formatDate(start.slice(0, 10), 'short')}, ${time}`;
  };
  return (
    <section className="flex flex-col gap-3">
      <h3>Plans, {daysText(ahead.from, ahead.to)}</h3>
      {ahead.conflicts.length > 0 ? (
        <ul aria-label="Conflicts" className="flex list-disc flex-col gap-1 pl-5">
          {ahead.conflicts.map((conflict) => (
            <li key={conflictText(conflict)}>{conflictText(conflict)}</li>
          ))}
        </ul>
      ) : null}
      {ahead.plans.length === 0 ? (
        <p className="text-muted-foreground">No plans.</p>
      ) : (
        <ul aria-label="Plans" className="flex flex-col gap-1">
          {ahead.plans.map(({ start, title, kind }, index) => (
            <li key={index} className="flex gap-3">
              <span className="w-28 shrink-0 text-muted-foreground">{when(start)}</span>
              <span className="min-w-0 break-words">
                {title} ({blockLabels[kind]})
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function ReportView({ report }: { report: Report }) {
  const { past, ahead, headlines, missing } = report.data;
  return (
    <div className="flex flex-col gap-5">
      {report.summary ? (
        <Markdown headingStart={3}>{report.summary}</Markdown>
      ) : (
        <p className="text-muted-foreground">The AI summary is not written yet.</p>
      )}
      {ahead ? <Ahead ahead={ahead} /> : null}
      <Past past={past} />
      {headlines.length > 0 ? (
        <section className="flex flex-col gap-3">
          <h3>Today in the apps</h3>
          <ul className="flex flex-col gap-1">
            {headlines.map(({ app, headline }) => (
              <li key={app}>
                {appLabel(app)}: {headline}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {missing.length > 0 ? (
        <p className="text-muted-foreground">
          These apps did not answer, so their figures can be missing or old:{' '}
          {missing.map(appLabel).join(', ')}.
        </p>
      ) : null}
    </div>
  );
}
