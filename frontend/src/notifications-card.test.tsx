import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, test, vi } from 'vitest';

import { NotificationsCard } from './notifications-card';

const push = vi.hoisted(() => ({
  pushSupported: vi.fn(() => true),
  pushConfig: vi.fn(),
  pushSubscribed: vi.fn(),
  enablePush: vi.fn(),
  disablePush: vi.fn(),
  sendTestPush: vi.fn(),
}));
vi.mock('./lib/web-push', () => push);

const show = () =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <NotificationsCard />
    </QueryClientProvider>,
  );

beforeEach(() => {
  vi.clearAllMocks();
  push.pushSupported.mockReturnValue(true);
  push.pushConfig.mockResolvedValue({ enabled: true, publicKey: 'KEY' });
  push.pushSubscribed.mockResolvedValue(false);
  push.enablePush.mockResolvedValue(true);
  push.disablePush.mockResolvedValue(undefined);
  push.sendTestPush.mockResolvedValue(undefined);
});

test('a browser without push says so and asks nothing of the server', () => {
  push.pushSupported.mockReturnValue(false);
  show();
  expect(screen.getByText(/cannot show notifications/)).toBeInTheDocument();
  expect(push.pushConfig).not.toHaveBeenCalled();
});

test('a server without VAPID keys says it is not set up', async () => {
  push.pushConfig.mockResolvedValue({ enabled: false, publicKey: null });
  show();
  expect(
    await screen.findByText('Notifications are not set up on the server yet.'),
  ).toBeInTheDocument();
  expect(screen.queryByRole('button')).toBeNull();
});

test('turning on subscribes with the server key and then offers a test and turn off', async () => {
  show();
  fireEvent.click(await screen.findByRole('button', { name: 'Turn on notifications' }));
  push.pushSubscribed.mockResolvedValue(true);
  expect(await screen.findByText('Notifications are on for this device.')).toBeInTheDocument();
  expect(push.enablePush).toHaveBeenCalledWith('KEY');
  expect(await screen.findByRole('button', { name: 'Send a test' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Turn off' })).toBeInTheDocument();
});

test('a refused permission shows how to fix it', async () => {
  push.enablePush.mockResolvedValue(false);
  show();
  fireEvent.click(await screen.findByRole('button', { name: 'Turn on notifications' }));
  expect(await screen.findByText(/were not allowed/)).toBeInTheDocument();
});

test('a subscribed device can send a test and turn notifications off', async () => {
  push.pushSubscribed.mockResolvedValue(true);
  show();
  fireEvent.click(await screen.findByRole('button', { name: 'Send a test' }));
  expect(await screen.findByText('A test notification was sent.')).toBeInTheDocument();
  expect(push.sendTestPush).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button', { name: 'Turn off' }));
  expect(await screen.findByText('Notifications are off for this device.')).toBeInTheDocument();
  expect(push.disablePush).toHaveBeenCalledTimes(1);
});

test('a failed request shows the message', async () => {
  push.sendTestPush.mockRejectedValue(new Error('Request failed (503)'));
  push.pushSubscribed.mockResolvedValue(true);
  show();
  fireEvent.click(await screen.findByRole('button', { name: 'Send a test' }));
  expect(await screen.findByText('Request failed (503)')).toBeInTheDocument();
});

test('a failed check offers a retry', async () => {
  push.pushConfig.mockRejectedValueOnce(new Error('Request failed (500)'));
  show();
  expect(await screen.findByText('Could not check notifications.')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(await screen.findByRole('button', { name: 'Turn on notifications' })).toBeInTheDocument();
});

test('a failed refresh keeps the buttons and adds a note', async () => {
  const client = new QueryClient();
  render(
    <QueryClientProvider client={client}>
      <NotificationsCard />
    </QueryClientProvider>,
  );
  await screen.findByRole('button', { name: 'Turn on notifications' });
  push.pushConfig.mockRejectedValueOnce(new Error('Request failed (500)'));
  await act(() => client.refetchQueries({ queryKey: ['push-state'] }));
  expect(await screen.findByText(/Could not refresh/)).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Turn on notifications' })).toBeInTheDocument();
});
