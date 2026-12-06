# #8 Push a new weekly review

project-standards#1316 (user choice A).

- `backend/src/review-push.ts`: a `review-push` job (every 30 minutes, `REVIEW_PUSH_CRON`) asks shared-ai for the latest review (`POST /api/service/weekly-review`, shared-ai#70, with `AI_SERVICE_TOKEN`) and pushes it once to every subscribed device. A review counts as pushed only when a device received it (marker table `review_pushes`); reviews older than 3 days are not pushed; a 4xx from shared-ai ends the job without retries.
- `backend/src/server.ts`, `runtime.ts`, `app.ts`: the shared Web Push routes (`/api/push/*`), the job runner with graceful stop, `/api/jobs/status`. Jobs stay off without the shared sign-in unless `JOBS_MODE` is set (local and e2e servers).
- `database/migrations/003_push.sql`: `push_subscriptions` and `review_pushes`.
- `frontend/src/notifications-card.tsx`: Overview card to turn notifications on or off for this device and send a test.
- `.env.example`, `compose.yaml`, `docs/openapi.json`: new settings and routes.

## User steps

1. Put the shared VAPID key pair in SSM (`/sirloinbh/shared/web-push-vapid-*`) and set `VAPID_SUBJECT` for home.
2. Add `home:<token>` to shared-ai's `AI_SERVICE_TOKENS` and set `AI_SERVICE_TOKEN` in home; deploy shared-ai (#70) first.
3. Deploy home.

## Verification

`npm run check`, unit tests for the job and the card.
