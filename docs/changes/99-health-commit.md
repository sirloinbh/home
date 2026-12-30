# Report the deployed commit in the health answer (#99)

## What changed

- `GET /api/health` answers `{ "status": "ok", "commit": "<first 12 characters>" }` through the shared `healthBody()`. The database check stays.
- `compose.yaml` passes the image tag to the API container as `APP_COMMIT`. Without it, `commit` would always be `null`.
- `docs/openapi.json` describes the new field.

## Way back

Revert the commit. No data changes.
