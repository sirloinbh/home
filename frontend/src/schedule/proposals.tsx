import type { Plan, PlanAnswer } from '../../../shared/contract';
import { Badge } from '../components/ui/badge';
import { Button } from '../components/ui/button';
import { formatDuration } from '../lib/format';
import { ConfirmIcon } from '../lib/icons';
import { blockLabels, blockTime, conflictText } from './plan-data';

// #34 What home suggests and what it could not solve, above the days. Nothing is planned until it is confirmed.

export function Conflicts({ conflicts }: Pick<Plan, 'conflicts'>) {
  if (conflicts.length === 0) return null;
  return (
    <section
      aria-labelledby="conflicts"
      className="flex flex-col gap-2 rounded-md border border-border p-4"
    >
      <h2 id="conflicts">Conflicts</h2>
      <ul className="flex list-disc flex-col gap-1 pl-5">
        {conflicts.map((conflict) => (
          <li key={conflictText(conflict)} className="break-words">
            {conflictText(conflict)}
          </li>
        ))}
      </ul>
    </section>
  );
}

export function Proposals({
  plan,
  pending,
  onAnswer,
}: {
  plan: Plan;
  pending: boolean;
  onAnswer: (answer: PlanAnswer) => void;
}) {
  const proposals = plan.blocks.filter(({ status }) => status === 'proposed');
  if (proposals.length === 0) return null;
  const answer = (ids: number[], status: PlanAnswer['status']) => {
    if (!pending) onAnswer({ ids, status });
  };
  return (
    <section
      aria-labelledby="proposals"
      className="flex flex-col gap-3 rounded-md border border-border p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="proposals">Proposals</h2>
        {proposals.length > 1 ? (
          <Button
            type="button"
            aria-disabled={pending || undefined}
            onClick={() =>
              answer(
                proposals.map(({ id }) => id),
                'confirmed',
              )
            }
          >
            <ConfirmIcon aria-hidden />
            Confirm all
          </Button>
        ) : null}
      </div>
      {plan.current ? null : (
        <p className="text-body-sm text-muted-foreground">
          An app did not answer, so these are the proposals of the last plan.
        </p>
      )}
      <ul className="flex flex-col gap-2">
        {proposals.map((block) => (
          <li
            key={block.id}
            className="flex flex-col gap-3 border-t border-border pt-3 sm:flex-row sm:items-center sm:justify-between"
          >
            <div className="flex min-w-0 flex-col items-start gap-1">
              <Badge variant="outline">{blockLabels[block.kind]}</Badge>
              <p className="font-medium break-words">{block.title}</p>
              <p className="text-body-sm text-muted-foreground">
                {blockTime(block)} · {formatDuration(block.minutes)}
              </p>
            </div>
            <div className="flex shrink-0 gap-2">
              {(['confirmed', 'declined'] as const).map((status) => {
                const label = status === 'confirmed' ? 'Confirm' : 'Decline';
                return (
                  <Button
                    key={status}
                    type="button"
                    variant="outline"
                    aria-label={`${label} ${block.title}, ${blockTime(block)}`}
                    aria-disabled={pending || undefined}
                    onClick={() => answer([block.id], status)}
                  >
                    {label}
                  </Button>
                );
              })}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
