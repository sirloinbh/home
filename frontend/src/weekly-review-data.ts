import { reportUnauthorized } from './lib/api';

// #3 The latest weekly review (project-standards#1316). shared-ai writes one review per week (Sunday 20:00 in
// Asia/Seoul) and answers `POST /api/chat/weekly-review` with `{ review }`, where `review` is null before the first one.
// The request goes to shared-ai with the shared session cookie, like the AI shell; the guard header is the same.

export type WeeklyReview = { weekStart: string; weekEnd: string; body: string; createdAt: string };

/** The latest review, or null when there is none yet. Rejects with an Error whose message is safe to show. */
export async function fetchWeeklyReview(
  origin: string,
  signal?: AbortSignal,
): Promise<WeeklyReview | null> {
  let response: Response;
  try {
    response = await fetch(`${origin}/api/chat/weekly-review`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'x-requested-with': 'ai-shell', 'content-type': 'application/json' },
      body: '{}',
      signal,
    });
  } catch {
    throw new Error('Cannot reach the AI service');
  }
  // The session ended: the sign-in gate takes over (#57). The card still shows the message until then.
  if (response.status === 401) reportUnauthorized();
  if (!response.ok) {
    const data = (await response.json().catch(() => null)) as { error?: unknown } | null;
    throw new Error(
      typeof data?.error === 'string' && data.error
        ? data.error
        : 'Could not load the weekly review',
    );
  }
  const data = (await response.json()) as { review?: WeeklyReview | null };
  return data.review ?? null;
}

const day = (date: string) =>
  new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(
    new Date(`${date}T00:00:00Z`),
  );

/** "Dec 1 – Dec 7" for the week of a review. */
export const weekText = (review: Pick<WeeklyReview, 'weekStart' | 'weekEnd'>) =>
  `${day(review.weekStart)} – ${day(review.weekEnd)}`;
