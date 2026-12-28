# Push subscriptions belong to a user (#67)

| File                                     | Change                                                                                      |
| ---------------------------------------- | ------------------------------------------------------------------------------------------- |
| `database/migrations/004_push_owner.sql` | `user_id` column, key and row-level security on `push_subscriptions`                        |
| `backend/src/`                           | The jobs send to the owner (`OWNER_USER_ID`); without it they send nothing and log one line |
| `compose.yaml`, `.env.example`           | `OWNER_USER_ID`                                                                             |

User step: set `OWNER_USER_ID` to your shared-auth user id to get push notifications from the jobs. If the table already has rows, first run `ALTER DATABASE <db> SET app.owner_id = '<shared-auth user id>';` or the migration stops.

Test: `backend/test/push-owner.test.ts` (the migration cases run in CI, which has a database).
