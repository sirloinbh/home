# Weekly review card on the Overview screen (#3)

shared-ai writes one review of the past week every Sunday evening (project-standards#1316, shared-ai#66) and serves the latest at `POST /api/chat/weekly-review`. The Overview screen now shows it.

| File                                  | Change                                                                                                                                                                                               |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `frontend/src/weekly-review.tsx`      | `fetchWeeklyReview` (cookie and guard header like the AI shell) and `WeeklyReviewCard`: loading, "no review yet", the failure message with a retry, or the week and the review text as safe Markdown |
| `frontend/src/weekly-review.test.tsx` | Fixed responses: a review, none yet, a refused request with retry, an unreachable service, no AI origin                                                                                              |
| `frontend/src/app.tsx`                | `Overview` renders the card                                                                                                                                                                          |

The card is hidden where there is no AI service address (localhost, IP, the apex host), like the AI shell button. The push for a new review is a separate card.

## Tests

`npm run test -w frontend -- src/weekly-review.test.tsx src/app.test.tsx`. Lint, format and typecheck pass; the full check and e2e run in CI.
