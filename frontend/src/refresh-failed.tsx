import { RetryButton } from './components/load-state/load-state';

/**
 * The note above content that is already loaded when a background refresh fails (#58): the content stays, the note
 * says it may be old, and the retry shows progress. A first load that fails uses LoadFailed instead.
 */
export function RefreshFailed({
  query,
}: {
  query: { isError: boolean; isFetching: boolean; refetch: () => Promise<unknown> };
}) {
  if (!query.isError) return null;
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p role="status" className="text-body-sm text-muted-foreground">
        Could not refresh. This is what loaded last.
      </p>
      <RetryButton pending={query.isFetching} onRetry={() => void query.refetch()} />
    </div>
  );
}
