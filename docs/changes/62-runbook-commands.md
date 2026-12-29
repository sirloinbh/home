# The deployment doc only has commands that can run (#62)

- Deploying and rolling back by hand: `deploy/remote-deploy.sh` on the server, instead of `scripts/deploy.ps1`, which does not exist. The doc now says that a rollback pauses the auto deploy until the next commit on main.
- Setup, plan and apply, changing the allowed IPs and teardown: links to shared-aws-infrastructure, which holds the one server. This repo has no Terraform files.
- The `.env` file is created by `deploy/bootstrap-env.sh`, not by the first boot of the server.
- Port 443 is open to everyone; only SSH and port 80 are limited. The section about alerts said otherwise.
- `backend/test/deployment-doc.test.ts` fails when the doc names a file that this repo does not have.
