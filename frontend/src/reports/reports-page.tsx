import type { ReactNode } from 'react';
import { useEffect } from 'react';
import { useLocation } from 'react-router';

import type { Insight, ReportPeriod } from '../../../shared/contract';
import { Disclosure } from '../components/disclosure/disclosure';
import { LoadFailed, LoadingRegion } from '../components/load-state/load-state';
import { Markdown } from '../components/markdown/markdown';
import { EmptyState } from '../components/ui/empty-state';
import { Label } from '../components/ui/label';
import { NativeSelect } from '../components/ui/native-select';
import { PageHeader } from '../components/ui/page-header';
import { SegmentedControl } from '../components/ui/segmented-control';
import { useUrlParam } from '../lib/use-url-param';
import { RefreshFailed } from '../refresh-failed';
import { appLabel } from '../today-data';
import { ReportView } from './report-view';
import {
  daysText,
  useInsights,
  useLatestInsights,
  useReports,
  type View,
  views,
} from './reports-data';

// #36 The reports that jobs write (the newest one open, the older ones below it) and the insights per app.

const viewLabels: Record<View, string> = {
  day: 'Morning',
  week: 'Week',
  month: 'Month',
  insights: 'App insights',
};
const whenWritten: Record<ReportPeriod, string> = {
  day: 'One is written every morning at 07:00.',
  week: 'One is written every Sunday at 20:00.',
  month: 'One is written on the 1st of each month at 09:00.',
};

/** Loading, a failed first load, or the content with the note of a failed refresh. */
function Loaded<T>({
  query,
  label,
  children,
}: {
  query: {
    data: T | undefined;
    error: Error | null;
    isError: boolean;
    isFetching: boolean;
    refetch: () => Promise<unknown>;
  };
  label: string;
  children: (data: T) => ReactNode;
}) {
  if (query.data === undefined)
    return query.isError ? (
      <LoadFailed
        message={query.error?.message ?? 'Could not load'}
        onRetry={() => void query.refetch()}
      />
    ) : (
      <LoadingRegion label={label} />
    );
  return (
    <>
      <RefreshFailed query={query} />
      {children(query.data)}
    </>
  );
}

function Reports({ period }: { period: ReportPeriod }) {
  return (
    <Loaded query={useReports(period)} label="Loading the reports">
      {(reports) =>
        reports.length === 0 ? (
          <EmptyState title="No report yet" description={whenWritten[period]} />
        ) : (
          reports.map((report, index) => (
            <Disclosure
              key={report.id}
              open={index === 0}
              summary={<h2 className="text-body">{daysText(report.start, report.end)}</h2>}
            >
              <ReportView report={report} />
            </Disclosure>
          ))
        )
      }
    </Loaded>
  );
}

function InsightList({ insights }: { insights: Insight[] }) {
  // A link from a Today card names one insight; the browser looked for it before it was loaded.
  const { hash } = useLocation();
  useEffect(() => {
    const target = hash.startsWith('#insight-') && document.getElementById(hash.slice(1));
    if (target) target.scrollIntoView();
  }, [hash]);
  return insights.map((insight, index) => (
    <Disclosure
      key={insight.id}
      id={`insight-${insight.id}`}
      className="scroll-mt-20"
      open={hash.startsWith('#insight-') ? hash === `#insight-${insight.id}` : index === 0}
      summary={
        <h2 className="text-body">
          {insight.title}: {appLabel(insight.app)}, {daysText(insight.start, insight.end)}
        </h2>
      }
    >
      <Markdown headingStart={3}>{insight.body}</Markdown>
    </Disclosure>
  ));
}

function Insights() {
  const [app, setApp] = useUrlParam('app');
  const known = useLatestInsights().data?.map((insight) => insight.app) ?? [];
  const apps = [...new Set(app ? [app, ...known] : known)].sort((a, b) =>
    appLabel(a).localeCompare(appLabel(b)),
  );
  return (
    <>
      <div className="flex max-w-xs flex-col gap-2">
        <Label htmlFor="insight-app">App</Label>
        <NativeSelect id="insight-app" value={app} onChange={(event) => setApp(event.target.value)}>
          <option value="">All apps</option>
          {apps.map((name) => (
            <option key={name} value={name}>
              {appLabel(name)}
            </option>
          ))}
        </NativeSelect>
      </div>
      <Loaded query={useInsights(app)} label="Loading the insights">
        {(insights) =>
          insights.length === 0 ? (
            <EmptyState
              title="No insight yet"
              description="The AI service writes them after a day, a week or a month."
            />
          ) : (
            <InsightList key={app} insights={insights} />
          )
        }
      </Loaded>
    </>
  );
}

export function ReportsPage() {
  const [value, setValue] = useUrlParam('view', 'day', { resetKeys: ['app'] });
  const view = views.find((name) => name === value) ?? 'day';
  return (
    <section aria-labelledby="page-title" className="flex flex-col gap-4">
      <PageHeader
        title="Reports"
        description="What was planned, what was done, and what is next."
      />
      <SegmentedControl
        label="Report"
        className="self-start"
        options={views.map((name) => ({ value: name, label: viewLabels[name] }))}
        value={view}
        onValueChange={setValue}
      />
      {view === 'insights' ? <Insights /> : <Reports key={view} period={view} />}
    </section>
  );
}
