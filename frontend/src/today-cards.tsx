import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';

import type { Insight } from '../../shared/contract';
import { LoadFailed, LoadingRegion } from './components/load-state/load-state';
import { Button } from './components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from './components/ui/card';
import { aiOrigin } from './lib/ai-chat';
import { ROOT_DOMAIN } from './lib/auth-config';
import { RefreshFailed } from './refresh-failed';
import { insightPath, useLatestInsights } from './reports/reports-data';
import { appLabel, appLink, fetchToday, type TodayCard } from './today-data';

// #1312 Today across the apps: one card per app with its headline and figures, and a link that opens the app.
// Under it a link to the latest insight about the app (#36). An app with nothing recorded says so and the link reads "Add"; an app that did not answer shows that, not a blank.

function AppCard({ card, insight }: { card: TodayCard; insight: Insight | undefined }) {
  const label = appLabel(card.app);
  const insightLink = insight ? (
    <Link className="self-start text-body-sm underline" to={insightPath(insight)}>
      Insight: {insight.title}
      <span className="sr-only"> {label}</span>
    </Link>
  ) : null;
  if ('error' in card) {
    return (
      <li className="flex flex-col gap-1 rounded-md border border-border p-3" data-app={card.app}>
        <p className="font-medium">{label}</p>
        <p className="text-body-sm text-muted-foreground">Could not load: {card.error}</p>
        {insightLink}
      </li>
    );
  }
  const { summary } = card;
  const href = appLink(card.app, summary.path);
  return (
    <li className="flex flex-col gap-1 rounded-md border border-border p-3" data-app={card.app}>
      <p className="font-medium">{label}</p>
      <p className={summary.empty ? 'text-body-sm text-muted-foreground' : 'text-body-sm'}>
        {summary.headline}
      </p>
      {summary.items.length > 0 ? (
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 text-body-sm text-muted-foreground">
          {summary.items.map((item) => (
            <div key={item.label} className="contents">
              <dt>{item.label}</dt>
              <dd>{item.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {href ? (
        <Button asChild variant="outline" size="sm" className="mt-2 self-start">
          <a href={href}>
            {summary.empty ? 'Add' : 'Open'}
            <span className="sr-only"> {label}</span>
          </a>
        </Button>
      ) : null}
      {insightLink}
    </li>
  );
}

/** `origin` is for tests; in the app it comes from the address (null on local, IP and apex hosts, where there is no AI service). */
export function TodayCards({ origin }: { origin?: string | null }) {
  const resolved = origin !== undefined ? origin : aiOrigin(window.location, ROOT_DOMAIN);
  const query = useQuery({
    queryKey: ['today', resolved],
    queryFn: ({ signal }) => fetchToday(resolved as string, signal),
    enabled: resolved !== null,
    // One request fans out to every app, so a failure is not retried on its own: loaded cards stay, with a retry (#58).
    retry: false,
  });
  // The cards stand without it, so a failure is not shown here; the Reports screen says so.
  const insights = useLatestInsights(resolved !== null).data;
  if (resolved === null) return null;
  return (
    <Card aria-labelledby="today-title" role="region">
      <CardHeader>
        <CardTitle id="today-title" asHeading="h2">
          Today
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {query.data === undefined ? (
          query.isError ? (
            <LoadFailed message={query.error.message} onRetry={() => void query.refetch()} />
          ) : (
            <LoadingRegion label="Loading today" shape="card" />
          )
        ) : (
          <>
            <RefreshFailed query={query} />
            {query.data.length === 0 ? (
              <p className="text-body-sm text-muted-foreground">
                No app answers yet. Each app shows up here once it offers its daily summary.
              </p>
            ) : (
              <ul className="grid gap-3 sm:grid-cols-2">
                {query.data.map((card) => (
                  <AppCard
                    key={card.app}
                    card={card}
                    insight={insights?.find(({ app }) => app === card.app)}
                  />
                ))}
              </ul>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
