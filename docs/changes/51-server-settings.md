# The deployment doc lists every server setting and both API limits (#51)

- `docs/deployment.md`: the table of `.env` keys now has the settings for the shared sign-in, the AI service, Web Push and the owner, with where each value comes from and what is off without it.
- Section 4-2 said that the API server has no request limit. It has two: 600 a minute per client IP and 600 a minute per signed-in user.
- `backend/test/deployment-doc.test.ts`: fails when a key of `.env.example` is missing in the table, or when a limit differs from the code.

Which of these settings are missing on the server today, and the owner's steps for them: #82.
