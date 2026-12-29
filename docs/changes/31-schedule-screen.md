# Schedule screen: the next 14 days from every app (#31)

| File                                                   | Change                                                                                                                                                            |
| ------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `backend/src/schedule.ts`                              | Calls the `schedule_items` tool of cert-manager, job-hunt, plan-routine, study-log and workout-memo through shared-ai; keeps the last answer in `app_items_cache` |
| `backend/src/ai-service.ts`                            | One client for shared-ai's service API; the weekly review push uses it too and now names who it acts for                                                          |
| `backend/src/routes/schedule.ts`, `shared/contract.ts` | `GET /api/schedule?from&to`, at most 62 days                                                                                                                      |
| `frontend/src/schedule/`, `frontend/src/app.tsx`       | Schedule screen at `/schedule`: plans by day, a color per kind, a link into the app                                                                               |

- Each app answers for itself: `fresh`, `cached` (its last plans, with their time), `unavailable` (no earlier answer) or `not_connected` (shared-ai does not know its plans). The screen names every app that is not `fresh`.
- The cache holds the plans per user. The answer that covers most of the days is used, because the 14 days move on every day.
- An app sends at most 200 items, so a full answer is asked for again in two halves.
- User step: without `AI_SERVICE_TOKEN` the screen says that the apps are not connected.

Test: `backend/test/schedule.test.ts` (the cache needs `TEST_DATABASE_URL`), `frontend/src/schedule/schedule-page.test.tsx`, `e2e/schedule.spec.ts`.
