# Record the deploy check for home (#52)

Home runs on the shared app server at `https://home.daysofme.com`, so merging to main now deploys to production.

- `AGENTS.project.md`: the placeholder about a future deploy is replaced by the check to run after each merge: the deployed commit, `/api/health` 200, and `/api/me` 401 without a session.

The server steps, the memory numbers and the result are in the issue.
