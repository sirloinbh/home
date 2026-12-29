import AxeBuilder from '@axe-core/playwright';

import type { Plan, Schedule } from '../shared/contract.js';
import { expect, expectNoHorizontalOverflow, test } from './support/overflow.js';

const day = (days: number) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(
    new Date(Date.now() + days * 86_400_000),
  );

const plans: Schedule = {
  connected: true,
  items: [
    {
      app: 'workout-memo',
      id: 'routine-1',
      kind: 'workout',
      title: 'Push day',
      start: day(0),
      minutes: 60,
      fixed: false,
      status: 'planned',
      path: '/routines',
    },
    {
      app: 'cert-manager',
      id: 'target-exam-2',
      kind: 'exam',
      title: 'SQL Developer certification, a long name that has to wrap',
      start: `${day(1)}T10:00:00+09:00`,
      minutes: null,
      fixed: true,
      status: 'planned',
      path: '/certifications/2',
    },
    ...(['interview', 'study', 'routine', 'task'] as const).map((kind) => ({
      app: 'job-hunt' as const,
      id: kind,
      kind,
      title: `A plan of the kind ${kind}`,
      start: day(2),
      minutes: null,
      fixed: true,
      status: 'planned' as const,
      path: '/applications/3',
    })),
  ],
  apps: [
    { app: 'workout-memo', status: 'fresh', fetchedAt: new Date().toISOString() },
    { app: 'study-log', status: 'cached', fetchedAt: new Date().toISOString() },
    { app: 'cert-manager', status: 'fresh', fetchedAt: new Date().toISOString() },
  ],
};

const block = {
  kind: 'preparation' as const,
  title: 'Prepare: an interview with a long name that has to wrap on a phone',
  start: `${day(1)}T00:00:00.000Z`,
  minutes: 60,
  app: null,
  itemId: null,
};
const plan: Plan = {
  current: true,
  blocks: [
    { ...block, id: 1, status: 'proposed' },
    { ...block, id: 2, kind: 'project', title: 'home', status: 'proposed' },
    { ...block, id: 3, kind: 'project', title: 'A confirmed project', status: 'confirmed' },
  ],
  conflicts: [{ kind: 'overlap', day: day(2), titles: ['An interview', 'An exam'] }],
};

test('the real API says that the test server is not connected to the apps', async ({ page }) => {
  await page.goto('/schedule');
  await expect(page.getByRole('heading', { name: 'Schedule', level: 1 })).toBeVisible();
  await expect(page.getByText('The apps are not connected yet')).toBeVisible();
});

for (const size of [
  { width: 390, height: 844 },
  { width: 1440, height: 900 },
]) {
  test(`the plans of two apps at ${size.width} wide`, async ({ page }) => {
    await page.setViewportSize(size);
    await page.route('**/api/schedule?*', (route) => route.fulfill({ json: plans }));
    await page.route('**/api/plan', (route) => route.fulfill({ json: plan }));
    await page.goto('/schedule');
    await expect(page.getByRole('button', { name: 'Confirm all' })).toBeVisible();
    await expect(page.getByText('A confirmed project')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Push day' })).toBeVisible();
    await expect(page.getByRole('link', { name: /SQL Developer/ })).toBeVisible();
    await expect(page.getByText(/Study Log did not answer/)).toBeVisible();
    await expectNoHorizontalOverflow(page);
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  });
}
