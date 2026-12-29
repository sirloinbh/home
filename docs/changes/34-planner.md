# Plan the next 7 days, show conflicts and confirm proposals (#34)

| File                                                   | Change                                                                                                                      |
| ------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------- |
| `backend/src/planner.ts`                               | `planWindow`: a pure function that places flexible work around what cannot move and lists what it cannot solve              |
| `backend/src/plan.ts`                                  | Reads the apps and the rules, runs the planner and stores the proposals in `planned_blocks`; the nightly `plan` job (21:00) |
| `backend/src/routes/plan.ts`, `shared/contract.ts`     | `POST /api/plan` (plan again and read) and `POST /api/plan/answer` (confirm or decline)                                     |
| `backend/src/routes/rules.ts`, `backend/src/server.ts` | A rule change queues a new plan                                                                                             |
| `frontend/src/schedule/`                               | Conflicts and proposals above the days; confirm one or all; a confirmed time can be removed                                 |

- The window is the 7 days from tomorrow. Proposals inside it are planned again each time; confirmed blocks and fixed events never move.
- Rows that are still right are not touched, so a second run changes nothing. A lock per user keeps two runs from storing the same proposals.
- The plan is made only when every connected app answered. Otherwise the last proposals stay and the screen says so, because work an app already holds would be proposed again.
- App changes are seen when the Schedule screen opens and every night. The 15-minute check of the design comes with the Google sync.
- A plan without a length gets the one of the weekly target for its kind; without one it stays "any time".
- On the day of an event with "light workout", no workout is added and one that an app planned is halved.
- The nightly job sends at most one `proposal` and one `conflict` notification, and only when there is something new.

No migration: `planned_blocks` exists since #30. The job needs `AI_SERVICE_TOKEN` and `OWNER_USER_ID` (owner steps, #82) and does nothing without them.

Test: `backend/test/planner.test.ts` (examples and 300 seeded random weeks), `backend/test/plan.test.ts` (storing needs `TEST_DATABASE_URL`), `frontend/src/schedule/schedule-page.test.tsx`, `e2e/schedule.spec.ts`.
