import { useRef, useState } from 'react';

import type { RuleInput, SavedRule } from '../../../shared/contract';
import { ConfirmDelete } from '../components/confirm-delete/confirm-delete';
import { LoadFailed, LoadingRegion } from '../components/load-state/load-state';
import { Badge } from '../components/ui/badge';
import { Button } from '../components/ui/button';
import { EmptyState } from '../components/ui/empty-state';
import { Notice } from '../components/ui/notice';
import { PageHeader } from '../components/ui/page-header';
import { Switch } from '../components/ui/switch';
import { AddIcon, DeleteIcon, EditIcon } from '../lib/icons';
import { useApiMutation, useApiQuery } from '../lib/query';
import { errorText } from '../lib/use-notice';
import { RefreshFailed } from '../refresh-failed';
import { kindLabels, priorityLabels, ruleKinds, ruleText } from './rule-fields';
import { RuleForm } from './rule-form';
import { RULES_KEY, RULES_PATH } from './rules-data';

// #33 The rules the planner follows: targets, project time, event preparation and limits. A rule can be turned off
// without losing it.

export default function RulesPage() {
  const query = useApiQuery<SavedRule[]>(RULES_KEY, RULES_PATH);
  // 'new', the rule being changed, or null while the form is closed.
  const [editing, setEditing] = useState<SavedRule | 'new' | null>(null);
  const [deleting, setDeleting] = useState<SavedRule | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const toggle = useApiMutation<SavedRule, SavedRule>(
    ({ id, ...input }) => ({
      path: `${RULES_PATH}/${id}`,
      method: 'PUT',
      body: { ...input, enabled: !input.enabled } satisfies RuleInput,
    }),
    { invalidate: [RULES_KEY] },
  );
  const remove = useApiMutation<void, SavedRule>(
    ({ id }) => ({ path: `${RULES_PATH}/${id}`, method: 'DELETE' }),
    { invalidate: [RULES_KEY] },
  );

  const rules = query.data;
  const hasLimits = rules?.some(({ rule }) => rule.kind === 'limits');
  const failed = toggle.error ?? remove.error;
  const add = (
    <Button type="button" onClick={() => setEditing('new')}>
      <AddIcon aria-hidden />
      Add a rule
    </Button>
  );

  return (
    <section aria-labelledby="page-title" className="flex flex-col gap-4">
      <PageHeader
        title="Rules"
        description="What the planner follows when it suggests your schedule."
        headingRef={headingRef}
        actions={rules?.length ? add : undefined}
      />
      <Notice notice={failed ? { kind: 'error', text: errorText(failed) } : undefined} />
      {rules === undefined ? (
        query.isError ? (
          <LoadFailed message={query.error.message} onRetry={() => void query.refetch()} />
        ) : (
          <LoadingRegion label="Loading the rules" />
        )
      ) : (
        <>
          <RefreshFailed query={query} />
          {rules.length === 0 ? (
            <EmptyState
              title="No rules yet"
              description="Add a target, time for a project, preparation for an event, or your limits."
              action={add}
            />
          ) : (
            <ul aria-label="Rules" className="flex flex-col gap-3">
              {rules.map((saved) => {
                const { title, detail } = ruleText(saved.rule);
                const pending = toggle.isPending && toggle.variables.id === saved.id;
                return (
                  <li
                    key={saved.id}
                    className="flex flex-col gap-3 rounded-md border border-border p-4 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="flex min-w-0 flex-col gap-1">
                      <div className="flex flex-wrap gap-2">
                        <Badge variant="secondary">{kindLabels[saved.rule.kind]}</Badge>
                        {saved.rule.kind !== 'limits' && saved.priority !== 1 ? (
                          <Badge variant="outline">{priorityLabels[saved.priority]} priority</Badge>
                        ) : null}
                      </div>
                      <p className="font-medium break-words">{title}</p>
                      {detail ? (
                        <p className="text-body-sm text-muted-foreground">{detail}</p>
                      ) : null}
                    </div>
                    <div className="flex shrink-0 items-center gap-3">
                      <Switch
                        aria-label={`Use rule: ${title}`}
                        checked={pending ? !saved.enabled : saved.enabled}
                        aria-disabled={toggle.isPending || undefined}
                        onCheckedChange={() => {
                          if (!toggle.isPending) toggle.mutate(saved);
                        }}
                      />
                      <Button
                        type="button"
                        variant="outline"
                        size="icon"
                        aria-label={`Edit ${title}`}
                        onClick={() => setEditing(saved)}
                      >
                        <EditIcon aria-hidden />
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="icon"
                        aria-label={`Delete ${title}`}
                        onClick={() => setDeleting(saved)}
                      >
                        <DeleteIcon aria-hidden />
                      </Button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}
      {editing ? (
        <RuleForm
          key={editing === 'new' ? 'new' : editing.id}
          rule={editing === 'new' ? null : editing}
          kinds={ruleKinds.filter((kind) => kind !== 'limits' || !hasLimits)}
          onClose={() => setEditing(null)}
        />
      ) : null}
      <ConfirmDelete
        item={deleting}
        label={({ rule }) => `the rule “${ruleText(rule).title}”`}
        description="The planner stops using it. This cannot be undone."
        returnFocusRef={headingRef}
        onConfirm={(rule) => remove.mutateAsync(rule)}
        onClose={() => setDeleting(null)}
      />
    </section>
  );
}
