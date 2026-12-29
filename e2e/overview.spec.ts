import AxeBuilder from '@axe-core/playwright';

import { expect, expectNoHorizontalOverflow, test } from './support/overflow.js';

// Runs in the desktop and the mobile project (playwright.config.ts). `test` from support/overflow.js also
// fails any test whose last page scrolls sideways.
test('the overview page loads, reaches the API and has no accessibility violations', async ({
  page,
}) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible();
  await expect(page.getByText('Server connected')).toBeVisible();
  // A screen reader picks its voice from it; axe only checks that it is a valid code (#49).
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expectNoHorizontalOverflow(page);
  const result = await new AxeBuilder({ page }).analyze();
  expect(result.violations).toEqual([]);
});
