import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useRef, useState } from 'react';

import { BusyButton } from './components/busy-button/busy-button';
import { Button } from './components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from './components/ui/card';
import { Checkbox } from './components/ui/checkbox';
import { Input } from './components/ui/input';
import { Label } from './components/ui/label';
import { Notice } from './components/ui/notice';
import {
  type CaptureProposal,
  type CaptureResult,
  confirmCapture,
  nameText,
  proposeCapture,
  type Proposed,
  valueRows,
} from './lib/ai-capture';
import { aiOrigin } from './lib/ai-chat';
import { ROOT_DOMAIN } from './lib/auth-config';
import { plural } from './lib/format';
import { errorText, useNotice } from './lib/use-notice';

// #5 One line of plain language becomes records in the apps, after one confirmation (project-standards#1313).
// Step 1 asks shared-ai what the sentence would record (nothing runs); step 2 lists the proposals, each can be left
// out, and only the approved ones run. The page shows what each one did.

/** A result with the proposal it came from, so a failed one can still show its values. */
type Recorded = CaptureResult & { proposal: CaptureProposal | undefined };

/** "Workout memo: Add workout". */
const proposalName = (proposal: CaptureProposal) =>
  `${nameText(proposal.app)}: ${nameText(proposal.tool)}`;

/** The values a proposal would record, one label with its lines per row. The AI panel shows them the same way. */
function ProposalValues({ input, id }: { input: unknown; id?: string }) {
  const rows = valueRows(input);
  if (rows.length === 0) return null;
  return (
    <dl
      id={id}
      className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-body-sm text-muted-foreground"
    >
      {rows.map(({ label, lines }, row) => (
        <div key={row} className="col-span-2 grid grid-cols-subgrid">
          <dt>{label}</dt>
          <dd className="min-w-0 break-words text-foreground">
            {lines.map((line, index) => (
              <span key={index} className="block">
                {line}
              </span>
            ))}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** `origin` is for tests; in the app it comes from the address (null where there is no AI service). */
export function CaptureCard({ origin }: { origin?: string | null }) {
  const resolved = origin !== undefined ? origin : aiOrigin(window.location, ROOT_DOMAIN);
  const inputId = useId();
  const [text, setText] = useState('');
  const [proposed, setProposed] = useState<Proposed | undefined>(undefined);
  const [skipped, setSkipped] = useState<ReadonlySet<string>>(new Set());
  // The sentence the proposals came from: the input is cleared only when it still holds it.
  const [submitted, setSubmitted] = useState('');
  const [results, setResults] = useState<Recorded[] | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const { notice, status, error, clear } = useNotice();
  const client = useQueryClient();
  const inputRef = useRef<HTMLInputElement>(null);
  const resultsRef = useRef<HTMLUListElement>(null);
  // The Record button is gone once the results are there. If it had the focus, that fell to the page: move it to the
  // results (#59). Focus that is in a field stays there.
  useEffect(() => {
    if (results && document.activeElement === document.body) resultsRef.current?.focus();
  }, [results]);
  if (resolved === null) return null;

  const reset = () => {
    setProposed(undefined);
    setSkipped(new Set());
    setResults(undefined);
    clear();
  };

  const cancel = () => {
    reset();
    inputRef.current?.focus();
  };

  const ask = async () => {
    const sentence = text.trim();
    if (!sentence || busy) return;
    setBusy(true);
    reset();
    try {
      const answer = await proposeCapture(resolved, sentence);
      if (answer.proposals.length === 0)
        status(answer.note || 'Nothing to record from that sentence.');
      else {
        setSubmitted(sentence);
        setProposed(answer);
        status(`${plural(answer.proposals.length, 'record')} to confirm`);
      }
    } catch (cause) {
      error(errorText(cause));
    } finally {
      setBusy(false);
    }
  };

  // The Today cards summarise the apps that just got a record (#56). A read still on its way may be from before the
  // record, so it is cancelled first.
  const refreshToday = async () => {
    await client.cancelQueries({ queryKey: ['today'] });
    await client.invalidateQueries({ queryKey: ['today'] });
  };

  const confirm = async () => {
    if (!proposed || busy) return;
    const approve = proposed.proposals.filter((p) => !skipped.has(p.id)).map((p) => p.id);
    if (approve.length === 0) return;
    setBusy(true);
    clear();
    try {
      const answer = await confirmCapture(resolved, proposed.captureId, approve);
      const allOk = answer.results.every((r) => r.ok);
      setResults(
        answer.results.map((result) => ({
          ...result,
          proposal: proposed.proposals.find((p) => p.id === result.id),
        })),
      );
      if (answer.results.some((r) => r.ok)) void refreshToday();
      setProposed(undefined);
      // Text typed while the records were being written is kept, and so is a sentence that was not fully recorded.
      if (allOk) setText((current) => (current.trim() === submitted ? '' : current));
      status(
        allOk
          ? 'Recorded.'
          : 'Some records could not be created. Record only the failed ones again.',
      );
    } catch (cause) {
      error(errorText(cause));
    } finally {
      setBusy(false);
    }
  };

  const approved = proposed ? proposed.proposals.length - skipped.size : 0;

  return (
    <Card role="region" aria-labelledby="capture-title">
      <CardHeader>
        <CardTitle id="capture-title" asHeading="h2">
          Quick capture
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <form
          className="flex flex-col gap-2 sm:flex-row sm:items-end"
          onSubmit={(event) => {
            event.preventDefault();
            void ask();
          }}
        >
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <Label htmlFor={inputId}>What did you do?</Label>
            <Input
              id={inputId}
              ref={inputRef}
              value={text}
              maxLength={500}
              placeholder="bench 60kg 5x5, or lunch kimchi stew 9000 won"
              onChange={(event) => setText(event.target.value)}
            />
          </div>
          <BusyButton type="submit" busy={busy && !proposed} busyLabel="Reading">
            Review
          </BusyButton>
        </form>
        <Notice notice={notice} />
        {proposed ? (
          <section aria-label="Records to create" className="flex flex-col gap-3">
            <p className="text-body-sm text-muted-foreground">
              {proposed.note ||
                'These records would be created. Nothing is saved until you confirm.'}
            </p>
            <ul className="flex flex-col gap-2">
              {proposed.proposals.map((proposal) => {
                const id = `${inputId}-${proposal.id}`;
                return (
                  <li
                    key={proposal.id}
                    className="flex items-start gap-3 rounded-md border border-border p-3"
                  >
                    <Checkbox
                      id={id}
                      checked={!skipped.has(proposal.id)}
                      disabled={busy}
                      aria-describedby={`${id}-values`}
                      onCheckedChange={(checked) =>
                        setSkipped((previous) => {
                          const next = new Set(previous);
                          if (checked === true) next.delete(proposal.id);
                          else next.add(proposal.id);
                          return next;
                        })
                      }
                    />
                    <div className="flex min-w-0 flex-1 flex-col gap-1">
                      <Label htmlFor={id}>{proposalName(proposal)}</Label>
                      <ProposalValues input={proposal.input} id={`${id}-values`} />
                    </div>
                  </li>
                );
              })}
            </ul>
            <div className="flex flex-wrap gap-2">
              <BusyButton
                type="button"
                busy={busy}
                busyLabel="Recording"
                disabled={approved === 0}
                onClick={() => void confirm()}
              >
                Record {approved} {approved === 1 ? 'item' : 'items'}
              </BusyButton>
              <Button type="button" variant="outline" disabled={busy} onClick={cancel}>
                Cancel
              </Button>
            </div>
          </section>
        ) : null}
        {results ? (
          <ul
            ref={resultsRef}
            tabIndex={-1}
            aria-label="What was recorded"
            className="flex flex-col gap-1 text-body-sm"
          >
            {results.map((result) => (
              <li key={result.id} className={result.ok ? 'text-foreground' : 'text-destructive'}>
                {result.ok ? 'Done: ' : 'Failed: '}
                {result.summary}
                {!result.ok && result.proposal ? (
                  <div className="text-muted-foreground">
                    {proposalName(result.proposal)}
                    <ProposalValues input={result.proposal.input} />
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        ) : null}
      </CardContent>
    </Card>
  );
}
