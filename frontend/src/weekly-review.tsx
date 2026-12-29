import { useQuery } from '@tanstack/react-query';

import { LoadFailed, LoadingRegion } from './components/load-state/load-state';
import { Markdown } from './components/markdown/markdown';
import { Card, CardContent, CardHeader, CardTitle } from './components/ui/card';
import { aiOrigin } from './lib/ai-chat';
import { ROOT_DOMAIN } from './lib/auth-config';
import { RefreshFailed } from './refresh-failed';
import { fetchWeeklyReview, weekText } from './weekly-review-data';

// #3 The latest weekly review as a card on the Overview screen (data and fetching: weekly-review.ts).

/** One review is written per week, so a loaded one is not asked for again on every focus (#58). */
const REVIEW_STALE_MS = 60 * 60 * 1000;

/** `origin` is for tests; in the app it comes from the address (null on local, IP and apex hosts, where there is no AI service). */
export function WeeklyReviewCard({ origin }: { origin?: string | null }) {
  const resolved = origin !== undefined ? origin : aiOrigin(window.location, ROOT_DOMAIN);
  const query = useQuery({
    queryKey: ['weekly-review', resolved],
    queryFn: ({ signal }) => fetchWeeklyReview(resolved as string, signal),
    enabled: resolved !== null,
    staleTime: REVIEW_STALE_MS,
    retry: false,
  });
  if (resolved === null) return null;
  return (
    <Card aria-labelledby="weekly-review-title" role="region">
      <CardHeader>
        <CardTitle id="weekly-review-title" asHeading="h2">
          Weekly review
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {query.data === undefined ? (
          query.isError ? (
            <LoadFailed message={query.error.message} onRetry={() => void query.refetch()} />
          ) : (
            <LoadingRegion label="Loading the weekly review" shape="card" />
          )
        ) : (
          <>
            <RefreshFailed query={query} />
            {query.data === null ? (
              <p className="text-body-sm text-muted-foreground">
                No review yet. One is written every Sunday evening and appears here.
              </p>
            ) : (
              <>
                <p className="text-caption text-muted-foreground">Week of {weekText(query.data)}</p>
                <Markdown headingStart={3}>{query.data.body}</Markdown>
              </>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
