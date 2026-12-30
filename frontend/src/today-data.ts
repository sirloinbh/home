import { reportUnauthorized } from './lib/api';
import { APPS } from './lib/apps';

// #1312 Today across the apps. shared-ai calls each app's read-only today_summary tool and answers
// `POST /api/chat/today` with `{ cards }`: one `{ app, summary }` or `{ app, error }` per app. Same cookie and guard
// header as the AI shell.

type TodaySummary = {
  date: string;
  headline: string;
  items: { label: string; value: string }[];
  empty: boolean;
  path: string;
};
export type TodayCard = { app: string; summary: TodaySummary } | { app: string; error: string };

/** The cards for today. Rejects with an Error whose message is safe to show. */
export async function fetchToday(origin: string, signal?: AbortSignal): Promise<TodayCard[]> {
  let response: Response;
  try {
    response = await fetch(`${origin}/api/chat/today`, {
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
      typeof data?.error === 'string' && data.error ? data.error : 'Could not load today',
    );
  }
  const data = (await response.json()) as { cards?: TodayCard[] };
  return Array.isArray(data.cards) ? data.cards : [];
}

/** The name people see for an app: the label from the app list, else the app name. */
export const appLabel = (app: string) => APPS.find((entry) => entry.name === app)?.label ?? app;

/** Where "Open" goes: the app's address with the path its summary names. Null for an app this list does not know. */
export function appLink(app: string, path: string): string | null {
  const entry = APPS.find((candidate) => candidate.name === app);
  if (!entry) return null;
  return `${entry.href.replace(/\/$/, '')}${path.startsWith('/') ? path : `/${path}`}`;
}
