# Deployment and operations (Home)

It runs on a single personal-account Lightsail server with Docker Compose (web, API, PostgreSQL). All 8 apps run on the same server, each with its own compose ([ADR-0009](https://github.com/sirloinbh/project-standards/blob/main/docs/adr/0009-multi-app-single-lightsail.md)). Port 443 is open to everyone, so the app's own auth protects it (SSH and port 80 stay limited to allowed IPs); the app is reached through the app's own address `https://home.daysofme.com` ([ADR-0012](https://github.com/sirloinbh/project-standards/blob/main/docs/adr/0012-shared-domain-subdomains.md)).

## Value summary

| Item                      | Value                                                                                                                                                                                            |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Server app folder         | `/opt/home`                                                                                                                                                                                      |
| Local web / DB ports      | `127.0.0.1:8115` / `127.0.0.1:15415`                                                                                                                                                             |
| Address                   | `https://home.daysofme.com` (the shared proxy on the server forwards it to the web port below, [server-proxy.md](https://github.com/sirloinbh/project-standards/blob/main/docs/server-proxy.md)) |
| Server web                | `127.0.0.1:8115` (`WEB_BIND` and `WEB_PORT` in the server `.env`. The deploy script also checks health on this `WEB_PORT`)                                                                       |
| DB name                   | `home`                                                                                                                                                                                           |
| Auto-deploy timer         | `home-autodeploy.timer` (starts at `3min 150s` after boot, then every 2 minutes)                                                                                                                 |
| Deploy lock               | `/run/lock/apps-deploy.lock` (shared by every app on the server. Only one app builds and deploys at a time)                                                                                      |
| Server, firewall, SSH key | Managed in [shared-aws-infrastructure](https://github.com/sirloinbh/shared-aws-infrastructure/blob/main/README.md), not in this repo                                                             |

## Server `.env` keys

Create the values only on the server and never leave them in the repository, chat, or logs. When you add a key, update `.env.example`, the code that uses it, and this table in the same PR ([environment variable rules](https://github.com/sirloinbh/project-standards/blob/main/docs/env-conventions.md)).

| Key                                                                                                                               | Where it is created                                                                                  | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| --------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `POSTGRES_DB`                                                                                                                     | `deploy/bootstrap-env.sh`                                                                            | `home`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `POSTGRES_USER`                                                                                                                   | `deploy/bootstrap-env.sh`                                                                            | `home`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `POSTGRES_PASSWORD`                                                                                                               | `deploy/bootstrap-env.sh` (generated randomly on the server)                                         | Secret value. Never take it off the server                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `WEB_BIND`                                                                                                                        | `deploy/bootstrap-env.sh`                                                                            | `127.0.0.1`. Only the proxy on the same server reaches the app; the web port is not open in the firewall                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `WEB_PORT`                                                                                                                        | `deploy/bootstrap-env.sh`                                                                            | `8115`. The proxy forwards `home.daysofme.com` to this port, so it must match the registry                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `NODE_AUTH_TOKEN`                                                                                                                 | [User] enter directly                                                                                | Classic PAT for reading GitHub Packages (`read:packages` only). Secret value                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `BACKUP_S3_BUCKET`, `BACKUP_S3_REGION`                                                                                            | [User] enter in the shared file                                                                      | Bucket and region for the S3 copy of DB dumps. If absent, backups stay only on the server ([Backup and restore](backup-restore.md))                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `BACKUP_AWS_ACCESS_KEY_ID`, `BACKUP_AWS_SECRET_ACCESS_KEY`                                                                        | [User] enter in the shared file                                                                      | Upload-only key for the bucket. Secret value                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `SECRETS_AWS_ACCESS_KEY_ID`, `SECRETS_AWS_SECRET_ACCESS_KEY`                                                                      | [User] enter in the shared file                                                                      | A key that can read only `/sirloinbh/shared/*` and `/sirloinbh/<app>/*` in SSM. Secret value. If present, the deploy script reads every key that `.env.example` tags with `@ssm=` (and `ANTHROPIC_API_KEY` for apps that use the Claude API) from SSM on every deploy and passes it to the app ([ADR-0010](https://github.com/sirloinbh/project-standards/blob/main/docs/adr/0010-claude-api-key-ssm.md), [ADR-0014](https://github.com/sirloinbh/project-standards/blob/main/docs/adr/0014-app-secrets-ssm-paths.md)). With this key in place, those keys can be removed from the server `.env` |
| `HEALTHCHECK_URL_HEALTH`, `HEALTHCHECK_URL_DEPLOY`, `HEALTHCHECK_URL_BACKUP`, `HEALTHCHECK_URL_RESTORE`, `HEALTHCHECK_URL_REPORT` | [User] enter directly                                                                                | Per-check ping URLs from healthchecks.io. The URL contains a secret UUID, so treat it as a secret value. No ping is sent for a key that is absent (see "Alerts" below)                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `AUTH_INTERNAL_URL`                                                                                                               | Optional                                                                                             | Address of the shared sign-in service. Empty: `http://shared-auth-api:3110`, set by `compose.yaml`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `AI_TOOLS_PUBLIC_KEY`                                                                                                             | SSM `/sirloinbh/shared/ai-tools-public-key`                                                          | shared-ai's public key. Empty: the API serves no AI tools                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `AI_SERVICE_URL`                                                                                                                  | Optional                                                                                             | Address of shared-ai's service API. Empty: `http://shared-ai-api:3111`, set by `compose.yaml`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `AI_SERVICE_TOKEN`                                                                                                                | [User] enter directly                                                                                | This app's token for shared-ai: the same value as the `home:<token>` entry in shared-ai's `AI_SERVICE_TOKENS`. Secret value. Empty: the Schedule screen says that the apps are not connected, and there are no proposals, no reports and no weekly review push                                                                                                                                                                                                                                                                                                                                   |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`                                                                                           | SSM `/sirloinbh/shared/web-push-vapid-public-key` and `/sirloinbh/shared/web-push-vapid-private-key` | The Web Push key pair that every app shares ([web-push.md](https://github.com/sirloinbh/project-standards/blob/main/docs/web-push.md)). The private key is a secret value. One of them empty: push is off and the Notifications card says so                                                                                                                                                                                                                                                                                                                                                     |
| `VAPID_SUBJECT`                                                                                                                   | [User] enter directly                                                                                | Contact for the push service, a `mailto:` or `https:` address. Empty or malformed: push is off                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `OWNER_USER_ID`                                                                                                                   | [User] enter directly                                                                                | The owner's shared-auth user id. The jobs plan, write reports and send notifications for this user. Empty: they do nothing                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `REVIEW_PUSH_CRON`                                                                                                                | Optional                                                                                             | When the job looks for a new weekly review (cron, Asia/Seoul). Empty: every 30 minutes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |

`deploy/remote-deploy.sh` runs `deploy/bootstrap-env.sh` only on a server without a `.env`; an existing file stays as it is.

`IMAGE_TAG` is decided by the deploy script from the commit, so do not put it in `.env`.

The "shared file" is the single file `/opt/project-standards/.env` on the server (ADR-0010). Instead of putting the AWS keys that every app shares (`BACKUP_*`, `SECRETS_AWS_*`) into each app, keep them here once. Create it once at the start:

```bash
sudo install -d -o ubuntu -g ubuntu -m 700 /opt/project-standards
install -m 600 /dev/null /opt/project-standards/.env   # then put the keys in with an editor
```

Scripts read the shared file first, and read the app `.env` only when a key is missing.

## 1. Server and infrastructure [User]

This repo has no Terraform files. The one server of all the apps, its firewall, static IP and DNS live in [shared-aws-infrastructure](https://github.com/sirloinbh/shared-aws-infrastructure/blob/main/README.md):

- Setup of the AWS profile, the SSH key and the variables file: [operations doc](https://github.com/sirloinbh/shared-aws-infrastructure/blob/main/docs/operations.md), section 1
- Plan and apply: section 2
- A lost server comes back from a snapshot: section 13. The first boot of a new server installs only Docker, not the apps.

## 2. Timers on the server

Once per server, after the first deploy: `sudo bash /opt/home/deploy/install-autodeploy.sh` (section 4) and `sudo bash /opt/home/deploy/install-backup.sh` (section 4-1).

## 3. App deploy and rollback

Normally a merge to main deploys by itself (section 4). By hand, run these **on the server** (`server-ssh`, section 5):

```bash
bash /opt/home/deploy/remote-deploy.sh deploy origin/main   # deploy
bash /opt/home/deploy/remote-deploy.sh rollback             # return to the previous deploy
bash /opt/home/deploy/remote-deploy.sh rollback <tag>       # return to an earlier commit (12 characters)
```

**A rollback pauses the auto deploy.** It records the commit that is now on main in `.autodeploy-failed`, so the timer does not deploy that commit again. The next commit on main is deployed as usual: merge the fix or a revert.

Deploy order (`deploy/remote-deploy.sh`):

1. Wait until server initialization finishes (`cloud-init status --wait`).
2. Fetch and check out the ref, and build images tagged with the commit (12 characters).
3. If there is a previous deploy, make a DB dump first.
4. Apply migrations (recorded in `schema_migrations`).
5. Start everything and check `http://127.0.0.1:<WEB_PORT>/api/health` for up to 60 seconds.
6. If health fails, restart with the previous images and finish as a failure.
7. On success, record `.deployed` and `.previous` and keep only the current and previous images.

- **Healthcheck cadence (#1096).** Each api container check starts a Node.js process. At `interval: 5s` across 10 apps that was about two start-ups a second and kept the burstable server throttled (79.6% steal, load 17-21 on 2 vCPUs on 2026-11-23). The scaffold now uses `interval: 60s`, `retries: 3`, `start_period` and `start_interval: 2s` (Docker Engine 25+; the server runs 29.1.3), so `up -d --wait` still sees a ready container within about 2 s and the steady state costs one check a minute. `npm run check` warns on an interval under 30 s.
- A rollback does not rebuild. Migrations are not reverted, so if you need to roll data back, restore from the dump taken just before the deploy ([Backup and restore](backup-restore.md)).

## 4. Auto deploy from main

When a change is merged to main, the server checks `origin/main` every 2 minutes, and if all GitHub Actions workflow runs for that commit succeeded, it deploys in the order of step 3. Runs that GitHub itself starts (Dependabot updates and the CodeQL default setup, where the API `event` is `dynamic`) are not counted in the result (#417). CodeQL alerts are viewed separately in code scanning. No AWS or SSH keys are kept on GitHub. If another app is deploying (shared lock), it checks again on the next round.

The deploy scripts (`deploy/`) are central templates, and they work only if this repo's `compose.yaml` meets the following conditions.

- Image names: `home-backend:${IMAGE_TAG:-local}`, `home-frontend:${IMAGE_TAG:-local}`
- Web port: `'${WEB_BIND:-127.0.0.1}:${WEB_PORT:-8115}:80'`
- DB service named `db`, API service named `api`, and `node dist/migrate.js` inside the API image

Install the timer (once, on the server):

```bash
sudo bash /opt/home/deploy/install-autodeploy.sh
```

**Deployment record (#1087).** After a successful deploy, `autodeploy.sh` creates a GitHub deployment (`environment: production`, `ref` = the deployed commit) and a `success` status, so the repo's Deployments page and the compliance report show the real deploy time. It reads the fine-grained operations token from SSM `/sirloinbh/shared/github-ops-token` (Deployments: write on the app repos, Issues: write on project-standards; [server-proxy.md](https://github.com/sirloinbh/project-standards/blob/main/docs/server-proxy.md#operations-token-and-uptime-issues-1077) has the creation and rotation steps). The record is best effort: without the token, or when SSM or GitHub fail, the deploy still succeeds and the journal says so in one line (`could not create the GitHub deployment record ...`) or nothing at all when there is no token.

```bash
systemctl list-timers home-autodeploy.timer        # next run time
journalctl -u home-autodeploy -n 50 --no-pager     # recent log
cat /opt/home/.deployed                                # deployed commit
sudo systemctl stop home-autodeploy.timer           # pause
sudo systemctl start home-autodeploy.timer          # resume
rm /opt/home/.autodeploy-failed                        # retry a commit whose deploy failed (a red CI clears itself when it turns green, #925)
```

## 4-1. Alerts (healthchecks.io)

Port 443 is open to everyone, but SSH and port 80 are limited to allowed IPs, and an outside service cannot see the timers, the backups or the disk. So the server sends pings outward, and healthchecks.io sends an email if pings stop or a failure ping arrives (#284). Even if the whole server stops, the pings stop, so you will know.

| Check   | Server `.env` key                                                        | Where the ping is sent from                                                                                                                                                                                                                                                                        | healthchecks.io period / grace |
| ------- | ------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------ |
| health  | `HEALTHCHECK_URL_HEALTH`                                                 | `home-health.timer` every 5 minutes, `/api/health`                                                                                                                                                                                                                                                 | 5 minutes / 10 minutes         |
| deploy  | `HEALTHCHECK_URL_DEPLOY`                                                 | Auto deploy every 2 minutes (up to date, waiting for CI, and deploy success are ok; CI or deploy failure is fail)                                                                                                                                                                                  | 2 minutes / 10 minutes         |
| backup  | `HEALTHCHECK_URL_BACKUP`                                                 | Daily dump (an S3 copy failure is also fail)                                                                                                                                                                                                                                                       | 1 day / 2 hours                |
| restore | `HEALTHCHECK_URL_RESTORE`                                                | Weekly restore check                                                                                                                                                                                                                                                                               | 7 days / 1 day                 |
| report  | `HEALTHCHECK_URL_REPORT`                                                 | Daily server status report (#285)                                                                                                                                                                                                                                                                  | 1 day / 2 hours                |
| public  | `HEALTHCHECK_URL_PUBLIC` in the **shared** `/opt/project-standards/.env` | One server-wide timer (`public-check.timer`, [server-proxy.md](https://github.com/sirloinbh/project-standards/blob/main/docs/server-proxy.md#public-url-probe-1076)) every 5 minutes: `/api/health` of every app and shared service through the host nginx, plus hourly DNS and certificate checks | 5 minutes / 10 minutes         |

- The `public` healthchecks.io check is no longer created (#1077): the AWS path (`NOTIFY_SINK=aws`) carries the signal, and an outage also opens a GitHub issue when the operations token is stored ([server-proxy.md](https://github.com/sirloinbh/project-standards/blob/main/docs/server-proxy.md#operations-token-and-uptime-issues-1077)).
- Sink (#1091): `NOTIFY_SINK=healthchecks|aws|both` in this `.env` or in the shared `/opt/project-standards/.env` decides where `notify.sh` sends a signal. `aws` records the state for the server-wide `signals.sh`, which sends the CloudWatch metrics and the SNS alert (see "AWS alert path" in [server-proxy.md](https://github.com/sirloinbh/project-standards/blob/main/docs/server-proxy.md)); `both` runs both and one failing sink does not stop the other. The default is `healthchecks`.
- Install: `sudo bash /opt/home/deploy/install-backup.sh` (backup, restore check, and health timers). You do not need to run it again if you add the URLs to `.env` later.
- Manual check: `bash /opt/home/deploy/notify.sh health` (the URL is not printed)
- Daily report (#285, 04:00): one line, `memory=..% disk=..% deployed=<commit> errors=<N> [<requestId> <status> <path>, ...] containers: <container> <memory>`, is left in the report check's log. If server memory usage exceeds `REPORT_MEMORY_PERCENT` (default 85), disk usage exceeds `REPORT_DISK_PERCENT` (default 90), or the API error count exceeds `REPORT_ERROR_LIMIT` (default 0, #636), it is sent as a failure ping and an email arrives. See [logging.md](https://github.com/sirloinbh/project-standards/blob/main/docs/logging.md#daily-error-alert-636) for the error part. To see only the current values, run `bash /opt/home/deploy/report.sh line`.
- The ping body (dump name, failure reason) is left in the check's log on healthchecks.io. Do not put secret values in it.

## 4-2. API rate limiting

The nginx in the web container (`frontend/nginx.conf`, a centrally managed file) limits `/api/` requests to an average of 10 per second per client IP. Up to 40 at once pass immediately, and requests beyond that receive `429` (#291). The API server has two limits of its own, so a `429` can also come from there:

| Limit                                                  | Counted per    | Set in                               |
| ------------------------------------------------------ | -------------- | ------------------------------------ |
| 600 requests a minute on `/api`, without `/api/health` | Client IP      | `backend/src/standard/rate-limit.ts` |
| 600 requests a minute                                  | Signed-in user | `backend/src/standard/auth.ts`       |

Both files are managed by project-standards. The answer of the API is JSON with a message; the one of nginx is not.

- Normal use (one screen calling several APIs at the same time) does not hit it. If you see a 429 on a screen, first check whether that screen calls the API repeatedly.
- Behind the shared proxy, `frontend/nginx.conf` takes the client IP from `X-Forwarded-For` (`real_ip`, #254), so the limit still counts each client, not the proxy.

## 5. Access

- **Browser:** `https://home.daysofme.com` (public; protected by sign-in)
- **SSH:** `server-ssh` (a shell) or `server-ssh "<command>"`. The address comes from SSM through `server-ip`, with a DNS fallback; to install the tools, see [tools.md](https://github.com/sirloinbh/project-standards/blob/main/docs/tools.md) of project-standards
- **SSH tunnel (if the proxy is down):** `server-ssh -L 8115:127.0.0.1:<WEB_PORT>`, then `http://localhost:8115`
- **Logs:** on the server, `cd /opt/home && docker compose logs --tail 100 api`

## 6. Changing the allowed IPs [User]

The list covers SSH and port 80; port 443 is open to everyone. It is `allowed_cidrs` in shared-aws-infrastructure ([operations doc](https://github.com/sirloinbh/shared-aws-infrastructure/blob/main/docs/operations.md), section 7).

## 7. Teardown [User]

The server is shared, so it is never removed for one app. Tearing it down removes every app, its database and the automatic snapshots ([operations doc](https://github.com/sirloinbh/shared-aws-infrastructure/blob/main/docs/operations.md), section 9). Bring the backups you need to the PC first ([Backup and restore](backup-restore.md)).
