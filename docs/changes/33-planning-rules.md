# Planning rules: contract, routes and screen (#33)

| File                                                    | Change                                                                                                                                 |
| ------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `shared/contract.ts` (copy: `backend/src/contract.ts`)  | First shared contract of this app: one Zod schema per rule kind (weekly target, daily target, project time, event preparation, limits) |
| `backend/src/routes/rules.ts`, `backend/src/openapi.ts` | `GET`, `POST /api/rules`, `PUT`, `DELETE /api/rules/:id`, for the signed-in user only                                                  |
| `frontend/src/rules/`, `frontend/src/app.tsx`           | Rules screen at `/rules`: list, add, change, turn off, remove. Loaded on first visit, because the checks bring Zod                     |

- One set of limits per user: a second one answers 409, and the screen does not offer it.
- `priority` is 0 (low), 1 (normal) or 2 (high).
- Without the shared sign-in (local mode on 127.0.0.1) the rules belong to one stand-in user, `local`.
- Nothing uses the rules yet; the planner is a later card.

Test: `backend/test/rules.test.ts` (needs `TEST_DATABASE_URL`), `frontend/src/rules/rules-page.test.tsx`, `e2e/rules.spec.ts`.
