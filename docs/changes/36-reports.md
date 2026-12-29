# Daily, weekly and monthly reports, and the insights per app (#36)

| File                                                    | Change                                                                                                                                    |
| ------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `backend/src/report-data.ts`                            | The figures of a report: planned and done per kind and app, the days of a week or the weeks of a month, the plans ahead and their clashes |
| `backend/src/reports.ts`, `backend/src/server.ts`       | Jobs `report-day` (07:00), `report-week` (Sunday 20:00), `report-month` (the 1st, 09:00) and `report-texts` (every 30 minutes)            |
| `database/migrations/006_app_insights.sql`              | New table `app_insights`: one row per user, job and period                                                                                |
| `backend/src/routes/reports.ts`, `shared/contract.ts`   | `GET /api/reports`, `GET /api/insights`, `GET /api/insights/latest`                                                                       |
| `frontend/src/reports/`, `frontend/src/today-cards.tsx` | The Reports screen with history and a filter per app; each Today card links to the latest insight about its app                           |

- The figures do not need Claude. shared-ai writes its text at about the same time or later, so `report-texts` adds it to the report of the same dates when it is there.
- A report is stored once. While an app does not answer, the job tries again three times; the last try writes the report and names the app.
- The text job asks only for insights newer than the newest stored one, and a row per job and period makes a second read store nothing.
- Work that only home knows (project time, preparation) is counted as confirmed blocks, not as planned and done: nothing records yet whether it was done.
- The morning and the monthly report send one notification. The weekly review keeps its own (`review-push`).
- Not in the monthly report yet: the goal levels (ADR-0032). home has no way to read them from the apps.

The jobs need `AI_SERVICE_TOKEN` and `OWNER_USER_ID` (owner steps, #82) and do nothing without them.

Rollback of the migration: `DROP TABLE app_insights;`. shared-ai still has the insights, so the next run reads them again.

Test: `backend/test/report-data.test.ts`, `backend/test/reports.test.ts` and `assistant-tables.test.ts` (storing needs `TEST_DATABASE_URL`), `frontend/src/reports/reports-page.test.tsx`, `frontend/src/today-cards.test.tsx`, `e2e/reports.spec.ts`.
