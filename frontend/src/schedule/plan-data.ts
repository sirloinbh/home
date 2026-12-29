import { useQuery } from '@tanstack/react-query';

import type {
  BlockKind,
  Plan,
  PlanAnswer,
  PlanBlock,
  PlanConflict,
} from '../../../shared/contract';
import { type RequestError, requestJson } from '../lib/api';
import { formatDate, formatDuration } from '../lib/format';
import { apiKey, useApiMutation } from '../lib/query';
import { kindLabels, type PlannedItem } from './schedule-text';

// #34 The plan of the Schedule screen: the blocks home proposes, the confirmed ones, and the conflicts.

const PATH = '/api/plan';
const KEY = apiKey(PATH);

/** Reading the plan makes it again with the plans and rules of now, so it is a POST, and never counts as fresh. */
export const usePlan = () =>
  useQuery<Plan, RequestError>({
    queryKey: KEY,
    queryFn: ({ signal }) => requestJson<Plan>(PATH, { method: 'POST', signal }),
    staleTime: 0,
  });

export const useAnswer = (onSuccess: (changed: number, answer: PlanAnswer) => void) =>
  useApiMutation<{ changed: number }, PlanAnswer>((body) => ({ path: `${PATH}/answer`, body }), {
    invalidate: [KEY],
    onSuccess: ({ changed }, answer) => onSuccess(changed, answer),
  });

export const blockLabels: Record<BlockKind, string> = {
  ...kindLabels,
  project: 'Project',
  preparation: 'Preparation',
};

/** The Seoul clock time of a block, in the form the plans of the apps have. */
const seoulStart = ({ start }: Pick<PlanBlock, 'start'>) =>
  `${new Date(Date.parse(start) + 9 * 3_600_000).toISOString().slice(0, 19)}+09:00`;

export function blockTime(block: PlanBlock) {
  const start = seoulStart(block);
  return `${formatDate(start.slice(0, 10), 'long')}, ${start.slice(11, 16)}`;
}

export function conflictText(conflict: PlanConflict) {
  const day = formatDate(conflict.day, 'long');
  return conflict.kind === 'overlap'
    ? `${conflict.titles.join(' and ')} are at the same time on ${day}.`
    : `No room for ${formatDuration(conflict.missing)} of “${conflict.title}” by ${day}.`;
}

/** One line of a day: a plan of an app, with its confirmed time if it has one, or a block that only home has. */
export type Entry = { start: string; item: PlannedItem | null; block: PlanBlock | null };

export function entriesOf(items: PlannedItem[], blocks: PlanBlock[]): Entry[] {
  const open = blocks.filter(({ status }) => status === 'confirmed');
  const planned = items.map((item): Entry => {
    const index = open.findIndex(
      (block) =>
        block.kind !== 'preparation' &&
        block.app === item.app &&
        block.itemId === item.id &&
        seoulStart(block).slice(0, 10) === item.start.slice(0, 10),
    );
    const [block] = index < 0 ? [] : open.splice(index, 1);
    return { start: block ? seoulStart(block) : item.start, item, block: block ?? null };
  });
  const own = open.map((block): Entry => ({ start: seoulStart(block), item: null, block }));
  return [...planned, ...own].sort((a, b) => a.start.localeCompare(b.start));
}
