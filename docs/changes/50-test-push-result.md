# The test notification reports its real result (#50)

The server answers 200 with `{ sent, removed, failed }`, also when no device got the notification, and the card always said that it was sent. `frontend/src/notifications-card.tsx` now reads the counts:

- no device reached: an error that says to turn notifications off and on again;
- only some devices reached: how many, with the same advice.

The card calls `POST /api/push/test` itself, because `lib/web-push.ts` is managed by project-standards and drops the answer.

Test: `frontend/src/notifications-card.test.tsx`.
