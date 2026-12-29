import AxeBuilder from '@axe-core/playwright';

import type { Insight, Report } from '../shared/contract.js';
import { expect, expectNoHorizontalOverflow, test } from './support/overflow.js';

const report: Report = {
  id: 1,
  period: 'week',
  start: '2026-12-21',
  end: '2026-12-27',
  summary: 'A **good** week.\n\n- Plan the workouts in the morning.',
  data: {
    past: {
      from: '2026-12-21',
      to: '2026-12-27',
      kinds: [{ kind: 'study', planned: 4, done: 3 }],
      apps: [{ app: 'plan-routine', planned: 4, done: 3 }],
      parts: [21, 22, 23, 24, 25, 26, 27].map((day) => ({
        from: `2026-12-${day}`,
        to: `2026-12-${day}`,
        planned: 1,
        done: day === 25 ? 0 : 1,
      })),
      blocks: { count: 2, minutes: 150 },
    },
    ahead: {
      from: '2026-12-28',
      to: '2027-01-03',
      plans: [
        {
          start: '2026-12-29T14:00:00+09:00',
          kind: 'interview',
          title: 'An interview with a long name that has to wrap on a phone',
        },
      ],
      conflicts: [{ kind: 'overlap', day: '2026-12-29', titles: ['An interview', 'An exam'] }],
    },
    headlines: [],
    missing: ['job-hunt'],
  },
};
const insight: Insight = {
  id: 1,
  app: 'study-log',
  period: 'day',
  start: '2026-12-27',
  end: '2026-12-27',
  title: 'Review quiz',
  body: '1. What is a B-tree?',
};

test('the real API answers with no report yet', async ({ page }) => {
  await page.goto('/reports');
  await expect(page.getByText('No report yet')).toBeVisible();
  await page.getByRole('radio', { name: 'App insights' }).click();
  await expect(page.getByText('No insight yet')).toBeVisible();
});

for (const size of [
  { width: 390, height: 844 },
  { width: 1440, height: 900 },
]) {
  test(`a report and an insight at ${size.width} wide`, async ({ page }) => {
    await page.setViewportSize(size);
    await page.route('**/api/reports?*', (route) => route.fulfill({ json: [report] }));
    await page.route('**/api/insights**', (route) => route.fulfill({ json: [insight] }));
    await page.goto('/reports?view=week');
    await expect(page.getByText('A good week.')).toBeVisible();
    await expect(page.getByText(/Worst day/)).toBeVisible();
    await expectNoHorizontalOverflow(page);
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    await page.goto('/reports?view=insights&app=study-log#insight-1');
    await expect(page.getByText('What is a B-tree?')).toBeVisible();
    await expectNoHorizontalOverflow(page);
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  });
}
