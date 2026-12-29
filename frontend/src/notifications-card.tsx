import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';

import { BusyButton } from './components/busy-button/busy-button';
import { LoadFailed, LoadingRegion } from './components/load-state/load-state';
import { Card, CardContent, CardHeader, CardTitle } from './components/ui/card';
import { Notice } from './components/ui/notice';
import { requestJson } from './lib/api';
import { plural } from './lib/format';
import { errorText, useNotice } from './lib/use-notice';
import { disablePush, enablePush, pushConfig, pushSubscribed, pushSupported } from './lib/web-push';
import { RefreshFailed } from './refresh-failed';

// #8 Turn the weekly review notification on or off for this device (project-standards#1316). The shared module
// (lib/web-push.ts) asks permission, subscribes through the service worker and tells the server. On iOS the app must
// be on the home screen before the browser offers notifications.

type State = { enabled: boolean; publicKey: string | null; subscribed: boolean };

/** How many devices the server reached. A send that failed is counted, not answered as an error (#50). */
type TestResult = { sent: number; removed: number; failed: number };

async function loadState(): Promise<State> {
  const config = await pushConfig();
  return { ...config, subscribed: config.enabled ? await pushSubscribed() : false };
}

/** `title` names the card where the page itself is already called Notifications. */
export function NotificationsCard({ title = 'Notifications' }: { title?: string }) {
  const supported = pushSupported();
  const client = useQueryClient();
  const query = useQuery({
    queryKey: ['push-state'],
    queryFn: loadState,
    enabled: supported,
    retry: false,
  });
  const [busy, setBusy] = useState(false);
  const { notice, status, error, clear } = useNotice();

  const run = async (action: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    clear();
    try {
      await action();
      await client.invalidateQueries({ queryKey: ['push-state'] });
    } catch (cause) {
      error(errorText(cause));
    } finally {
      setBusy(false);
    }
  };

  const turnOn = (publicKey: string) =>
    run(async () => {
      if (await enablePush(publicKey)) status('Notifications are on for this device.');
      else
        error('Notifications were not allowed. Allow them in the browser settings and try again.');
    });
  const turnOff = () =>
    run(async () => {
      await disablePush();
      status('Notifications are off for this device.');
    });
  const test = () =>
    run(async () => {
      const { sent, removed, failed } = await requestJson<TestResult>('/api/push/test', {
        method: 'POST',
      });
      const missed = removed + failed;
      if (sent === 0)
        error('The test notification could not be delivered. Turn notifications off and on again.');
      else if (missed > 0)
        error(
          `Sent to ${plural(sent, 'device')}, but ${plural(missed, 'device')} could not be reached. If this one got nothing, turn notifications off and on again.`,
        );
      else status('A test notification was sent.');
    });

  const state = query.data;
  return (
    <Card role="region" aria-labelledby="notifications-title">
      <CardHeader>
        <CardTitle id="notifications-title" asHeading="h2">
          {title}
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {!supported ? (
          <p className="text-body-sm text-muted-foreground">
            This browser cannot show notifications. On an iPhone, add Home to the home screen first.
          </p>
        ) : state === undefined ? (
          query.isError ? (
            <LoadFailed
              message="Could not check notifications."
              onRetry={() => void query.refetch()}
            />
          ) : (
            <LoadingRegion label="Checking notifications" shape="card" />
          )
        ) : !state.enabled ? (
          <p className="text-body-sm text-muted-foreground">
            Notifications are not set up on the server yet.
          </p>
        ) : (
          <>
            <p className="text-body-sm text-muted-foreground">
              {state.subscribed
                ? 'This device gets a notification when the weekly review is ready.'
                : 'Get a notification on this device when the weekly review is ready.'}
            </p>
            <div className="flex flex-wrap gap-2">
              {state.subscribed ? (
                <>
                  <BusyButton
                    type="button"
                    variant="outline"
                    busy={busy}
                    onClick={() => void test()}
                  >
                    Send a test
                  </BusyButton>
                  <BusyButton
                    type="button"
                    variant="outline"
                    busy={busy}
                    onClick={() => void turnOff()}
                  >
                    Turn off
                  </BusyButton>
                </>
              ) : (
                <BusyButton
                  type="button"
                  busy={busy}
                  onClick={() => state.publicKey && void turnOn(state.publicKey)}
                >
                  Turn on notifications
                </BusyButton>
              )}
            </div>
          </>
        )}
        {state ? <RefreshFailed query={query} /> : null}
        <Notice notice={notice} />
      </CardContent>
    </Card>
  );
}
