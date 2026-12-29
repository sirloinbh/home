import AxeBuilder from '@axe-core/playwright';

import { expect, expectNoHorizontalOverflow, test } from './support/overflow.js';

// Runs in the desktop project only (features.mobileE2e is off for home), so the phone size is set here. `test` from
// support/overflow.js also fails any test whose last page scrolls sideways.
test('the overview page loads and reaches the API', async ({ page }) => {
  const health = page.waitForResponse('**/api/health');
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible();
  expect((await health).status()).toBe(200);
  // The line about the server is there only while the check runs or after it failed (#66).
  await expect(page.getByText('Checking server…')).toBeHidden();
  // A screen reader picks its voice from it; axe only checks that it is a valid code (#49).
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
});

// The cards ask shared-ai, which has an address only for a page under the root domain. So the browser gets the page of
// the test server under that name, and the answers of the sign-in and of shared-ai are invented (#63).
const HOME = 'https://home.daysofme.com';
const user = {
  id: 'invented-user',
  email: 'someone@example.com',
  name: 'Someone',
  image: null,
  role: 'user',
  plan: 'free',
  consentVersion: null,
  locale: 'en',
  timeZone: 'Asia/Seoul',
};
const answers = {
  today: {
    cards: [
      {
        app: 'workout-memo',
        summary: {
          date: '2026-12-29',
          headline: '2 workouts, 14 sets',
          items: [
            { label: 'Volume', value: '4,200 kg' },
            { label: 'Longest set', value: 'A value that is long enough to wrap on a phone' },
          ],
          empty: false,
          path: '/today',
        },
      },
      {
        app: 'study-log',
        summary: {
          date: '2026-12-29',
          headline: 'Nothing recorded today',
          items: [],
          empty: true,
          path: '/today',
        },
      },
      { app: 'money-ledger', error: 'money-ledger did not answer' },
    ],
  },
  'weekly-review': {
    review: {
      weekStart: '2026-12-21',
      weekEnd: '2026-12-27',
      body: '# A good week\n\n- Three workouts\n- [Plan the next week](https://example.com)',
      createdAt: '2026-12-27T11:00:00.000Z',
    },
  },
};

for (const size of [
  { width: 390, height: 844, touch: true },
  { width: 1440, height: 900, touch: false },
]) {
  test.describe(`the cards at ${size.width} wide`, () => {
    test.use({ viewport: size, hasTouch: size.touch, isMobile: size.touch });

    test('Today, Quick capture and Weekly review are shown without violations', async ({
      page,
      baseURL,
    }) => {
      await page.route(`${HOME}/**`, async (route) => {
        const { pathname, search } = new URL(route.request().url());
        await route.fulfill({
          response: await route.fetch({ url: `${baseURL}${pathname}${search}` }),
        });
      });
      await page.route(`${HOME}/api/me`, (route) => route.fulfill({ json: { user } }));
      for (const [path, json] of Object.entries(answers))
        await page.route(`https://ai.daysofme.com/api/chat/${path}`, (route) =>
          route.fulfill({
            json,
            headers: {
              'access-control-allow-origin': HOME,
              'access-control-allow-credentials': 'true',
              'access-control-allow-headers': 'content-type, x-requested-with',
            },
          }),
        );

      await page.goto(`${HOME}/`);
      for (const name of ['Today', 'Quick capture', 'Weekly review'])
        await expect(page.getByRole('region', { name, exact: true })).toBeVisible();
      await expect(page.getByText('2 workouts, 14 sets')).toBeVisible();
      await expect(page.getByRole('heading', { name: 'A good week' })).toBeVisible();
      for (const name of ['Open FORM · My Workout Log', 'Add Study Log']) {
        const box = await page.getByRole('link', { name }).boundingBox();
        expect(box?.width).toBeGreaterThanOrEqual(44);
        expect(box?.height).toBeGreaterThanOrEqual(size.touch ? 44 : 40);
      }
      await expectNoHorizontalOverflow(page);
      expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    });
  });
}
