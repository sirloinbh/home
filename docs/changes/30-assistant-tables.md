# Assistant tables with per-user data (#30)

| File                                                        | Change                                                                                                                                                                                                   |
| ----------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `database/migrations/005_assistant.sql`                     | New tables `assistant_rules`, `planned_blocks`, `app_items_cache`, `reports`, `notification_settings`, `notification_channels` and `notification_log`, each with `user_id` and forced row-level security |
| `backend/test/assistant-tables.test.ts`                     | The migration runs twice; the shared cross-user test for each table                                                                                                                                      |
| `backend/test/scratch-db.ts`                                | A database of its own and a role that row-level security applies to, for database tests                                                                                                                  |
| `backend/src/standard/user-data.ts` (from the central sync) | `withUser` and `crossUserProblems`, on since project-standards#1869                                                                                                                                      |

- Only new tables: no existing row is read or changed.
- `calendar_connection` and `calendar_events` come with the calendar card.
- The production database role is the Postgres superuser of the container, which row-level security does not apply to, so every query must also name `user_id` (project-standards docs/user-data.md, rule 2).

Test: `backend/test/assistant-tables.test.ts` with `TEST_DATABASE_URL` (CI has one).
