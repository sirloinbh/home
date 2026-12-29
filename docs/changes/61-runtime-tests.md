# Tests for the start, retry and shutdown of the jobs (#61)

| File                               | Change                                                                                                                                               |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `backend/test/runtime.test.ts`     | `backgroundJobs`: fail then succeed, all attempts fail, stop during a pause, stop during a start; `shutdownOnce`: a second signal and a failing stop |
| `backend/src/runtime.ts`           | A failing job stop no longer leaves the database pool open (found by the new test; the comment already promised it)                                  |
| `backend/test/review-push.test.ts` | `createPush` without each of the three VAPID values                                                                                                  |
| `backend/test/notifier.test.ts`    | Web Push to a device that is gone                                                                                                                    |

`reviewNotifier`, which the card names, no longer exists: the notifier of #37 replaced it. Its tests cover zero, failing and gone subscriptions.
