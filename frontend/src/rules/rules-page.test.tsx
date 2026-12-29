import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { expect, test, vi } from 'vitest';

import type { RuleInput, SavedRule } from '../../../shared/contract';
import { createQueryClient } from '../lib/query';
import { readRule, ruleKinds, ruleText, startRule, toValues } from './rule-fields';
import { RulesPage } from './rules-page';

const workout: SavedRule = {
  id: 1,
  rule: { ...startRule('weekly_target') },
  priority: 1,
  enabled: true,
};
const limits: SavedRule = { id: 2, rule: startRule('limits'), priority: 1, enabled: true };

/** The rule API over memory; `fail` answers the next write instead. */
function serve(rules: SavedRule[], fail?: { status: number; body: unknown }) {
  const writes: { method: string; path: string; body?: RuleInput }[] = [];
  let list = rules;
  const json = (status: number, body: unknown) =>
    Promise.resolve(new Response(JSON.stringify(body), { status }));
  vi.stubGlobal(
    'fetch',
    vi.fn((path: string, init: RequestInit) => {
      const method = init.method ?? 'GET';
      if (method === 'GET') return json(200, list);
      const body = typeof init.body === 'string' ? (JSON.parse(init.body) as RuleInput) : undefined;
      writes.push({ method, path, ...(body ? { body } : {}) });
      if (fail) return json(fail.status, fail.body);
      const id = Number(path.split('/').at(-1));
      if (method === 'DELETE') {
        list = list.filter((rule) => rule.id !== id);
        return Promise.resolve(new Response(null, { status: 204 }));
      }
      const saved = { ...body!, id: method === 'POST' ? 99 : id };
      list = method === 'POST' ? [...list, saved] : list.map((r) => (r.id === id ? saved : r));
      return json(method === 'POST' ? 201 : 200, saved);
    }),
  );
  return writes;
}

const show = () =>
  render(
    <QueryClientProvider client={createQueryClient()}>
      <RulesPage />
    </QueryClientProvider>,
  );

test('each kind starts with values the API accepts, and reads as a sentence', () => {
  for (const kind of ruleKinds) {
    const values = toValues(startRule(kind));
    if (kind === 'project_time') values['project'] = 'Portfolio';
    expect(readRule(kind, values, { priority: 1, enabled: true })).toHaveProperty('input.rule');
    expect(ruleText(startRule(kind)).title).not.toMatch(/undefined|null/);
  }
  const values = toValues(startRule('daily_target'));
  expect(
    readRule(
      'daily_target',
      { ...values, minutes: '', maxBlocks: 'x' },
      { priority: 1, enabled: true },
    ),
  ).toEqual({
    errors: {
      minutes: 'Enter a whole number from 10 to 960',
      maxBlocks: 'Enter a whole number from 1 to 6',
    },
  });
});

test('the first rule is added from the empty page', async () => {
  const writes = serve([]);
  show();
  fireEvent.click(await screen.findByRole('button', { name: 'Add a rule' }));
  const form = await screen.findByRole('dialog', { name: 'Add a rule' });
  fireEvent.change(within(form).getByLabelText('Kind'), { target: { value: 'project_time' } });
  fireEvent.click(within(form).getByRole('button', { name: 'Save' }));
  // The check runs before anything is sent.
  const project = within(form).getByLabelText('Project');
  expect(await within(form).findByText('Enter a project name')).toBeInTheDocument();
  expect(project).toBeInvalid();
  expect(writes).toEqual([]);
  fireEvent.change(project, { target: { value: 'Portfolio' } });
  fireEvent.click(within(form).getByRole('button', { name: 'Save' }));
  expect(await screen.findByText('Portfolio: 4 hours a week')).toBeInTheDocument();
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(writes).toEqual([
    {
      method: 'POST',
      path: '/api/rules',
      body: {
        rule: { kind: 'project_time', project: 'Portfolio', hoursPerWeek: 4, minBlockMinutes: 60 },
        priority: 1,
        enabled: true,
      },
    },
  ]);
});

test('a rule is changed, and the limits cannot be added twice', async () => {
  const writes = serve([workout, limits]);
  show();
  fireEvent.click(await screen.findByRole('button', { name: 'Add a rule' }));
  const add = await screen.findByRole('dialog', { name: 'Add a rule' });
  expect(within(add).queryByRole('option', { name: 'Limits' })).toBeNull();
  fireEvent.click(within(add).getByRole('button', { name: 'Cancel' }));

  fireEvent.click(screen.getByRole('button', { name: /^Edit Workout/ }));
  const form = await screen.findByRole('dialog', { name: 'Edit weekly target' });
  fireEvent.change(within(form).getByLabelText('Sessions a week'), { target: { value: '4' } });
  fireEvent.change(within(form).getByLabelText(/Preferred from/), { target: { value: '07:00' } });
  fireEvent.change(within(form).getByLabelText(/Preferred to/), { target: { value: '08:30' } });
  fireEvent.click(within(form).getByRole('button', { name: 'Save' }));
  expect(await screen.findByText('Workout: 4 × 60 minutes a week')).toBeInTheDocument();
  expect(screen.getByText(/Preferred 07:00 to 08:30/)).toBeInTheDocument();
  expect(writes[0]).toMatchObject({ method: 'PUT', path: '/api/rules/1' });
});

test('a rule is turned off and removed', async () => {
  const writes = serve([workout]);
  show();
  fireEvent.click(await screen.findByRole('switch', { name: /Use rule: Workout/ }));
  await waitFor(() => expect(screen.getByRole('switch')).not.toBeChecked());
  expect(writes[0]?.body?.enabled).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: /^Delete Workout/ }));
  const dialog = await screen.findByRole('dialog', { name: /^Delete the rule/ });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' }));
  expect(await screen.findByText('No rules yet')).toBeInTheDocument();
  expect(writes[1]).toEqual({ method: 'DELETE', path: '/api/rules/1' });
});

test('a refusal of the server stays in the form', async () => {
  serve([workout], { status: 409, body: { error: 'The limits are already set.' } });
  show();
  fireEvent.click(await screen.findByRole('button', { name: /^Edit Workout/ }));
  const form = await screen.findByRole('dialog');
  fireEvent.click(within(form).getByRole('button', { name: 'Save' }));
  expect(await within(form).findByText('The limits are already set.')).toBeInTheDocument();
});

test('a failed load offers a retry', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.resolve(new Response('{"error":"Server error"}', { status: 400 }))),
  );
  show();
  expect(await screen.findByText('Server error')).toBeInTheDocument();
  serve([workout]);
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(await screen.findByText(/^Workout: 3/)).toBeInTheDocument();
});
