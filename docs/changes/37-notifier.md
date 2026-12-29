# One notifier with settings per kind and quiet hours (#37)

| File                                                                          | Change                                                                                                                                                           |
| ----------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `backend/src/notifier.ts`                                                     | `notify` queues one pg-boss job per channel; the channel interface and the Web Push channel; quiet hours 23:00 to 07:00 (Asia/Seoul) for everything but `urgent` |
| `backend/src/notification-settings.ts`, `backend/src/routes/notifications.ts` | Settings per kind: channels, lead times, the evening before. Routes `GET /api/notification-settings`, `PUT /api/notification-settings/:kind`                     |
| `backend/src/review-push.ts`, `backend/src/server.ts`                         | The weekly review goes through the notifier as a `report`                                                                                                        |
| `frontend/src/notifications/`, `frontend/src/app.tsx`                         | Notifications screen at `/notifications`                                                                                                                         |

- Dedupe: the key `kind:ref:slot` has one row per user and channel in `notification_log`. A job claims the row before it sends, so a second run finds `sent`, and a run that died is taken over after 2 minutes. A crash between the send and the mark can still send twice.
- A failed channel is retried by pg-boss; the other channels have their own jobs. `skipped` (no device) is not final: the next time the sender asks, it is tried again, so a device added within 3 days still gets the weekly review.
- Quiet hours are checked when a notification is queued and again when it is sent, because a retry can fall into them.
- The log holds no text. The text waits in the pg-boss job until it is sent.
- `review_pushes` is only read now: it holds the weeks pushed before this change.
- Lead times are stored and shown. The jobs that create reminders, conflicts and proposals come with the Schedule and planner cards; today only the weekly review sends.
- Email, Telegram and KakaoTalk are further channels with their own cards: add a `Channel` in `server.ts` and its switch on the screen.

Test: `backend/test/notifier.test.ts` and `backend/test/notification-settings.test.ts` (need `TEST_DATABASE_URL`), `backend/test/review-push.test.ts`, `frontend/src/notifications/notifications-page.test.tsx`.
