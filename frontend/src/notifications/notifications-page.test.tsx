import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { expect, test, vi } from 'vitest';

import type { NotificationSetting } from '../../../shared/contract';
import { createQueryClient } from '../lib/query';
import { NotificationsPage } from './notifications-page';

const settings: NotificationSetting[] = [
  { kind: 'reminder', channels: ['web-push'], leadMinutes: [45, 30], eveningBefore: true },
  { kind: 'report', channels: ['telegram', 'web-push'], leadMinutes: [], eveningBefore: false },
];

/** The settings API over memory; `refuse` makes every write fail. */
function serve(refuse = false) {
  const writes: { path: string; body: unknown }[] = [];
  let list = settings;
  vi.stubGlobal(
    'fetch',
    vi.fn((path: string, init: RequestInit) => {
      if (init.method !== 'PUT')
        return Promise.resolve(new Response(JSON.stringify(list), { status: 200 }));
      const body = JSON.parse(init.body as string) as Omit<NotificationSetting, 'kind'>;
      writes.push({ path, body });
      if (refuse) return Promise.resolve(new Response('{"error":"Server error"}', { status: 500 }));
      const kind = path.split('/').at(-1);
      list = list.map((setting) => (setting.kind === kind ? { ...setting, ...body } : setting));
      return Promise.resolve(
        new Response(JSON.stringify(list.find((s) => s.kind === kind)), { status: 200 }),
      );
    }),
  );
  return writes;
}

const show = () =>
  render(
    <QueryClientProvider client={createQueryClient()}>
      <NotificationsPage />
    </QueryClientProvider>,
  );

test('a kind is turned off and keeps its other channels', async () => {
  const writes = serve();
  show();
  const reports = await screen.findByRole('switch', { name: 'Reports' });
  expect(reports).toBeChecked();
  fireEvent.click(reports);
  await waitFor(() => expect(screen.getByRole('switch', { name: 'Reports' })).not.toBeChecked());
  expect(writes).toEqual([
    {
      path: '/api/notification-settings/report',
      body: { channels: ['telegram'], leadMinutes: [], eveningBefore: false },
    },
  ]);
});

test('reminders have lead times and the evening before, saved at once', async () => {
  const writes = serve();
  show();
  const lead = await screen.findByLabelText('How long before');
  // A saved time that is not one of the offered ones is shown too.
  expect(within(lead).getByRole('button', { name: '45 minutes' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  fireEvent.click(within(lead).getByRole('button', { name: '1 hour' }));
  await waitFor(() =>
    expect(within(lead).getByRole('button', { name: '1 hour' })).toHaveAttribute(
      'aria-pressed',
      'true',
    ),
  );
  expect(writes[0]?.body).toMatchObject({ leadMinutes: [45, 30, 60] });
  const evening = screen.getByRole('checkbox', { name: /evening before/ });
  await waitFor(() => {
    fireEvent.click(evening);
    expect(writes).toHaveLength(2);
  });
  expect(writes[1]?.body).toMatchObject({ eveningBefore: false });
  expect(screen.getAllByLabelText('How long before')).toHaveLength(1);
});

test('a change that fails goes back and says so', async () => {
  serve(true);
  show();
  fireEvent.click(await screen.findByRole('switch', { name: 'Reports' }));
  expect(await screen.findByText('Server error')).toBeInTheDocument();
  expect(screen.getByRole('switch', { name: 'Reports' })).toBeChecked();
});
