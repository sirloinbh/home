import type {
  BlockKind,
  PlanConflict,
  Rule,
  SavedRule,
  ScheduleApp,
  ScheduleItem,
} from './contract.js';

// #34 The planner (project-standards docs/personal-assistant.md, section 5): a pure function that places flexible work
// around what cannot move. The same input always gives the same plan. Times are Seoul times (no daylight saving time).

const MINUTE = 60_000;
const DAY = 24 * 60;
/** A timed event whose app does not know how long it takes. */
const DEFAULT_EVENT_MINUTES = 60;
/** Starts are on 5-minute marks. */
const GRID = 5;
/** Without a preferred time: within the day, the earliest first. */
const DAYTIME: Range = [9 * 60, 21 * 60];

/** The limits of the design, used while the owner has no (enabled) limits rule. */
const defaultLimits: Limits = {
  kind: 'limits',
  sleepFrom: '00:00',
  sleepTo: '07:00',
  quietFrom: '23:00',
  quietTo: '07:00',
  gapMinutes: 15,
  maxMinutesPerWorkday: 180,
};

type Range = [from: number, to: number];
type RuleOf<K extends Rule['kind']> = Extract<Rule, { kind: K }>;
type Limits = RuleOf<'limits'>;

/** Work of a rule, of an app item, or (preparation) of a rule for an app item. */
export type ProposedBlock = {
  kind: BlockKind;
  title: string;
  /** An instant. */
  start: Date;
  minutes: number;
  ruleId: number | null;
  app: ScheduleApp | null;
  itemId: string | null;
};
export type PlannedBlock = ProposedBlock & {
  status: 'proposed' | 'confirmed' | 'declined' | 'done' | 'skipped';
};
type PlanItem = ScheduleItem & { app: ScheduleApp };

export type PlanInput = {
  /** The days to plan, Seoul dates, both included. */
  from: string;
  to: string;
  /** Times taken outside the apps, such as Google free/busy. */
  busy: { start: Date; end: Date }[];
  /** From the Monday before `from` (sessions already done) to 14 days after `to` (events to prepare for). */
  items: PlanItem[];
  blocks: PlannedBlock[];
  rules: SavedRule[];
  now: Date;
};

const midnight = (day: string) => Date.parse(`${day}T00:00:00+09:00`);
export const seoulDay = (time: Date | number) =>
  new Date(Number(time) + 9 * 60 * MINUTE).toISOString().slice(0, 10);
export const addDays = (day: string, days: number) =>
  new Date(Date.parse(day) + days * DAY * MINUTE).toISOString().slice(0, 10);
const weekday = (day: string) => new Date(Date.parse(day)).getUTCDay();
export const mondayOf = (day: string) => addDays(day, -((weekday(day) + 6) % 7));
const daysFrom = (from: string, to: string) => {
  const days: string[] = [];
  for (let day = from; day <= to; day = addDays(day, 1)) days.push(day);
  return days;
};
const minuteOf = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
const dayOfItem = (item: ScheduleItem) => item.start.slice(0, 10);
const isTimed = (item: ScheduleItem) => item.start.length > 10;

/** The minutes of a day in a daily range that may pass midnight. */
const nightly = (from: string, to: string): Range[] => {
  const [a, b] = [minuteOf(from), minuteOf(to)];
  return a < b
    ? [[a, b]]
    : [
        [a, DAY],
        [0, b],
      ];
};

/** One piece of work to place. */
type Work = {
  deadline: string;
  priority: number;
  order: string;
  place(): void;
};

export function planWindow(input: PlanInput): {
  proposals: ProposedBlock[];
  conflicts: PlanConflict[];
} {
  const { from, to, busy, now } = input;
  const rules = input.rules
    .filter((rule) => rule.enabled)
    .sort((a, b) => b.priority - a.priority || a.id - b.id);
  const rulesOf = <K extends Rule['kind']>(kind: K) =>
    rules.filter((saved): saved is SavedRule & { rule: RuleOf<K> } => saved.rule.kind === kind);
  const limits = rulesOf('limits')[0]?.rule ?? defaultLimits;
  const items = input.items.filter((item) => item.status !== 'skipped');
  const days = daysFrom(from, to);
  const conflicts: PlanConflict[] = [];
  const proposals: ProposedBlock[] = [];

  // What stays where it is. A proposal inside the window is planned again; one before it can still be answered.
  const kept = input.blocks.filter(
    ({ status, start }) =>
      status === 'confirmed' ||
      status === 'done' ||
      (status === 'proposed' && seoulDay(start) < from && start > now),
  );
  const declined = input.blocks.filter(({ status }) => status === 'declined');
  const fixed = [
    ...items
      .filter((item) => item.fixed && isTimed(item) && item.status === 'planned')
      .map((item) => ({
        title: item.title,
        start: Date.parse(item.start),
        end: Date.parse(item.start) + (item.minutes ?? DEFAULT_EVENT_MINUTES) * MINUTE,
      })),
    ...kept
      .filter((block) => block.status !== 'done')
      .map(({ title, start, minutes }) => ({
        title,
        start: +start,
        end: +start + minutes * MINUTE,
      })),
  ].sort((a, b) => a.start - b.start || a.title.localeCompare(b.title));

  // Two things that cannot move at the same time.
  fixed.forEach((first, index) => {
    for (const second of fixed.slice(index + 1)) {
      if (second.start >= first.end) break;
      const day = seoulDay(second.start);
      if (day < from || day > to) continue;
      conflicts.push({ kind: 'overlap', day, titles: [first.title, second.title] });
    }
  });

  const night = [
    ...nightly(limits.sleepFrom, limits.sleepTo),
    ...nightly(limits.quietFrom, limits.quietTo),
  ];
  const taken: Range[] = [
    ...fixed.map(({ start, end }): Range => [start, end]),
    ...busy.map(({ start, end }): Range => [+start, +end]),
  ];
  const used = new Map<string, number>();
  const use = (start: number, minutes: number) => {
    const day = seoulDay(start);
    used.set(day, (used.get(day) ?? 0) + minutes);
  };
  for (const block of kept) use(+block.start, block.minutes);

  /** The free times of a day, in minutes of that day. */
  const freeTimes = (day: string): Range[] => {
    const base = midnight(day);
    const closed: Range[] = [
      ...night,
      [0, (+now - base) / MINUTE],
      ...taken.map(([start, end]): Range => [
        (start - base) / MINUTE - limits.gapMinutes,
        (end - base) / MINUTE + limits.gapMinutes,
      ]),
    ];
    const free: Range[] = [];
    let open = 0;
    for (const [a, b] of closed.sort((x, y) => x[0] - y[0])) {
      if (a > open) free.push([open, Math.min(a, DAY)]);
      open = Math.max(open, b);
      if (open >= DAY) return free;
    }
    return [...free, [open, DAY]];
  };

  /** The free start closest to the preferred times, or undefined when the day has no room. */
  const findSlot = (day: string, minutes: number, [preferFrom, preferTo]: Range) => {
    const isWorkday = weekday(day) >= 1 && weekday(day) <= 5;
    if (isWorkday && (used.get(day) ?? 0) + minutes > limits.maxMinutesPerWorkday) return undefined;
    const lastStart = Math.max(preferFrom, preferTo - minutes);
    let best: { at: number; distance: number } | undefined;
    for (const [a, b] of freeTimes(day)) {
      const low = Math.ceil(a / GRID) * GRID;
      const high = Math.floor((b - minutes) / GRID) * GRID;
      if (low > high) continue;
      const at = Math.min(Math.max(preferFrom, low), high);
      const distance = at < preferFrom ? preferFrom - at : Math.max(0, at - lastStart);
      if (!best || distance < best.distance) best = { at, distance };
    }
    return best;
  };

  const put = (day: string, at: number, block: Omit<ProposedBlock, 'start'>) => {
    const start = midnight(day) + at * MINUTE;
    proposals.push({ ...block, start: new Date(start) });
    taken.push([start, start + block.minutes * MINUTE]);
    use(start, block.minutes);
  };
  /** Takes back everything placed after `count` proposals. */
  const rollBack = (count: number) => {
    for (const block of proposals.splice(count)) {
      taken.pop();
      use(+block.start, -block.minutes);
    }
  };

  /** Puts one block on the first day with room at the preferred time, else on the first day with any room. */
  const putOnOneOf = (candidates: string[], prefer: Range, block: Omit<ProposedBlock, 'start'>) => {
    const slots = candidates.map((day) => ({ day, slot: findSlot(day, block.minutes, prefer) }));
    const found = slots.find(({ slot }) => slot?.distance === 0) ?? slots.find(({ slot }) => slot);
    if (!found?.slot) return undefined;
    put(found.day, found.slot.at, block);
    return found.day;
  };

  const work: Work[] = [];
  const itemsOf = (kind: string, day: string) =>
    items.filter((item) => item.kind === kind && dayOfItem(item) === day);
  const blocksOf = (blocks: readonly PlannedBlock[], ruleId: number, day: string) =>
    blocks.filter(
      (block) => block.ruleId === ruleId && block.itemId === null && seoulDay(block.start) === day,
    );
  const sum = (blocks: readonly { minutes: number | null }[]) =>
    blocks.reduce((total, { minutes }) => total + (minutes ?? 0), 0);

  // On the day of an event that asks for it, no workout is added, and one an app planned is halved.
  const lightDays = new Set(
    rulesOf('event_preparation')
      .filter(({ rule }) => rule.lightWorkout)
      .flatMap(({ rule }) => items.filter((item) => item.kind === rule.event).map(dayOfItem)),
  );
  const weekly = rulesOf('weekly_target');

  // The flexible plans of the apps, on their own day. Without a length of its own a plan takes the one of the weekly
  // target for its kind; without that it stays "any time" and is not placed.
  for (const item of items) {
    const day = dayOfItem(item);
    if (item.fixed || item.status !== 'planned' || !days.includes(day)) continue;
    const answered = [...kept, ...declined].some(
      ({ app, itemId, kind, start }) =>
        app === item.app && itemId === item.id && kind !== 'preparation' && seoulDay(start) === day,
    );
    const target = weekly.find(({ rule }) => rule.activity === item.kind);
    const full = item.minutes ?? target?.rule.minutes;
    if (answered || !full) continue;
    const light = item.kind === 'workout' && lightDays.has(day);
    const minutes = light ? Math.max(10, Math.round(full / 2 / GRID) * GRID) : full;
    const at = isTimed(item) ? minuteOf(item.start.slice(11, 16)) : undefined;
    const prefer: Range = at !== undefined ? [at, at + minutes] : preferred(target?.rule);
    work.push({
      deadline: day,
      priority: target?.priority ?? 1,
      order: `1 ${item.app} ${item.id}`,
      place: () => {
        const title = light ? `${item.title} (light)` : item.title;
        const block = {
          kind: item.kind,
          title,
          minutes,
          ruleId: null,
          app: item.app,
          itemId: item.id,
        };
        if (!putOnOneOf([day], prefer, block))
          conflicts.push({ kind: 'no_room', day, title, missing: minutes });
      },
    });
  }

  for (const { id, priority, rule } of rulesOf('event_preparation')) {
    for (const event of items) {
      const eventDay = dayOfItem(event);
      if (event.kind !== rule.event || event.status !== 'planned' || eventDay < from) continue;
      const first = addDays(eventDay, -rule.daysBefore);
      if (first > to) continue;
      const mine = (block: PlannedBlock) =>
        block.kind === 'preparation' && block.app === event.app && block.itemId === event.id;
      const last = addDays(eventDay, -1);
      const open = days.filter(
        (day) =>
          day >= first &&
          day <= last &&
          !declined.some((b) => mine(b) && seoulDay(b.start) === day),
      );
      work.push({
        deadline: last,
        priority,
        order: `0 ${id} ${event.app} ${event.id}`,
        place: () => {
          let left = rule.blocks - kept.filter(mine).length;
          const title = `Prepare: ${event.title}`;
          const block = {
            kind: 'preparation' as const,
            title,
            minutes: rule.minutes,
            ruleId: id,
            app: event.app,
            itemId: event.id,
          };
          // One a day first, then a second round.
          for (let candidates = open; left > 0; left -= 1) {
            const day = putOnOneOf(candidates, DAYTIME, block) ?? putOnOneOf(open, DAYTIME, block);
            if (!day) break;
            candidates = candidates.filter((other) => other !== day);
          }
          if (left > 0 && last <= to)
            conflicts.push({ kind: 'no_room', day: eventDay, title, missing: left * rule.minutes });
        },
      });
    }
  }

  for (const { id, priority, rule } of rulesOf('daily_target')) {
    for (const day of days) {
      work.push({
        deadline: day,
        priority,
        order: `2 ${id}`,
        place: () => {
          const left =
            rule.minutes -
            sum(itemsOf(rule.activity, day)) -
            sum(blocksOf([...kept, ...declined], id, day));
          if (left < rule.minBlockMinutes) return;
          const prefer: Range =
            rule.preferredAfter === null ? DAYTIME : [minuteOf(rule.preferredAfter), DAY];
          const count = proposals.length;
          /** In `parts` blocks; false (and nothing placed) when they do not all fit. */
          const inParts = (parts: number, onlyPreferred: boolean) => {
            const size = Math.floor(left / parts / GRID) * GRID;
            if (parts > 1 && size < rule.minBlockMinutes) return false;
            for (let part = 0; part < parts; part += 1) {
              const minutes = part === 0 ? left - size * (parts - 1) : size;
              const slot = findSlot(day, minutes, prefer);
              if (!slot || (onlyPreferred && slot.distance > 0)) {
                rollBack(count);
                return false;
              }
              put(day, slot.at, {
                kind: rule.activity,
                title: activityTitles[rule.activity],
                minutes,
                ruleId: id,
                app: null,
                itemId: null,
              });
            }
            return true;
          };
          const parts = Array.from({ length: rule.maxBlocks }, (_, index) => index + 1);
          if (parts.some((n) => inParts(n, true)) || parts.some((n) => inParts(n, false))) return;
          conflicts.push({
            kind: 'no_room',
            day,
            title: activityTitles[rule.activity],
            missing: left,
          });
        },
      });
    }
  }

  // The weeks the window touches. The last one may go on after the window: then only its share is planned now.
  const weeks = [...new Set(days.map(mondayOf))].map((monday) => {
    const sunday = addDays(monday, 6);
    const open = days.filter((day) => day >= monday && day <= sunday);
    return {
      monday,
      sunday,
      all: daysFrom(monday, sunday),
      open,
      whole: sunday <= to,
      share: open.length / 7,
    };
  });

  for (const { id, priority, rule } of weekly) {
    for (const week of weeks) {
      work.push({
        deadline: week.sunday,
        priority,
        order: `3 ${id}`,
        place: () => {
          const perDay = new Map(
            daysFrom(addDays(week.monday, -1), addDays(week.sunday, 1)).map((day) => {
              const counts = [itemsOf(rule.activity, day).length, blocksOf(kept, id, day).length];
              // Before the window the app may have recorded the very session that was a block.
              return [day, day < from ? Math.max(...counts) : counts[0] + counts[1]];
            }),
          );
          const done = week.all.reduce((total, day) => total + perDay.get(day)!, 0);
          const goal = week.whole ? rule.sessions : Math.ceil(rule.sessions * week.share);
          const title = activityTitles[rule.activity];
          const most = Math.ceil(rule.sessions / 7);
          let left = goal - done;
          while (left > 0) {
            const open = week.open.filter((day) => {
              if (perDay.get(day)! >= most) return false;
              if (blocksOf(declined, id, day).length > 0) return false;
              if (rule.activity === 'workout' && lightDays.has(day)) return false;
              return (
                !rule.notOnConsecutiveDays ||
                !(perDay.get(addDays(day, -1)) || perDay.get(addDays(day, 1)))
              );
            });
            const day = putOnOneOf(open, preferred(rule), {
              kind: rule.activity,
              title,
              minutes: rule.minutes,
              ruleId: id,
              app: null,
              itemId: null,
            });
            if (!day) break;
            perDay.set(day, perDay.get(day)! + 1);
            left -= 1;
          }
          if (left > 0 && week.whole)
            conflicts.push({
              kind: 'no_room',
              day: week.sunday,
              title,
              missing: left * rule.minutes,
            });
        },
      });
    }
  }

  for (const { id, priority, rule } of rulesOf('project_time')) {
    for (const week of weeks) {
      work.push({
        deadline: week.sunday,
        priority,
        order: `4 ${id}`,
        place: () => {
          const total = rule.hoursPerWeek * 60;
          const goal = week.whole ? total : Math.ceil(total * week.share);
          let left = goal - week.all.reduce((done, day) => done + sum(blocksOf(kept, id, day)), 0);
          const open = week.open.filter((day) => blocksOf(declined, id, day).length === 0);
          for (let candidates = open; left >= rule.minBlockMinutes;) {
            // A rest that is too short for a block of its own goes with this one.
            const minutes = left < 2 * rule.minBlockMinutes ? left : rule.minBlockMinutes;
            const block = {
              kind: 'project' as const,
              title: rule.project,
              minutes,
              ruleId: id,
              app: null,
              itemId: null,
            };
            const day = putOnOneOf(candidates, DAYTIME, block) ?? putOnOneOf(open, DAYTIME, block);
            if (!day) break;
            candidates = candidates.filter((other) => other !== day);
            left -= minutes;
          }
          if (left >= rule.minBlockMinutes && week.whole)
            conflicts.push({
              kind: 'no_room',
              day: week.sunday,
              title: rule.project,
              missing: left,
            });
        },
      });
    }
  }

  // The earliest deadline first, then the priority of the rule.
  work
    .sort(
      (a, b) =>
        a.deadline.localeCompare(b.deadline) ||
        b.priority - a.priority ||
        a.order.localeCompare(b.order),
    )
    .forEach(({ place }) => place());

  return {
    proposals: proposals.sort((a, b) => +a.start - +b.start),
    conflicts: conflicts.sort((a, b) => a.day.localeCompare(b.day)),
  };
}

const activityTitles: Record<RuleOf<'weekly_target'>['activity'], string> = {
  workout: 'Workout',
  study: 'Study',
  routine: 'Routine',
  task: 'Task',
  other: 'Other',
};

function preferred(rule: RuleOf<'weekly_target'> | undefined): Range {
  return rule?.preferredFrom && rule.preferredTo
    ? [minuteOf(rule.preferredFrom), minuteOf(rule.preferredTo)]
    : DAYTIME;
}
