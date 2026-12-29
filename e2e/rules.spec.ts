import AxeBuilder from '@axe-core/playwright';

import { expect, expectNoHorizontalOverflow, test } from './support/overflow.js';

// Against the real API and database. The desktop and the mobile project share one database, so each uses its own name.
test('a planning rule is added, kept after a reload and removed', async ({ page }, info) => {
  const title = `E2E ${info.project.name} ${info.retry}: 4 hours a week`;
  await page.goto('/rules');
  await expect(page.getByRole('heading', { name: 'Rules', level: 1 })).toBeVisible();
  await page.getByRole('button', { name: 'Add a rule' }).click();
  const form = page.getByRole('dialog', { name: 'Add a rule' });
  await form.getByLabel('Kind').selectOption({ label: 'Project time' });
  await form.getByLabel('Project').fill(`E2E ${info.project.name} ${info.retry}`);
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(form).toBeHidden();
  await page.reload();
  await expect(page.getByText(title, { exact: true })).toBeVisible();
  await expectNoHorizontalOverflow(page);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.getByRole('button', { name: `Delete ${title}` }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
  await expect(page.getByText(title, { exact: true })).toBeHidden();
});
