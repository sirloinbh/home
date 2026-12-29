# Loaded Overview data stays when a refresh fails (#58)

| File                                                                                                    | Change                                                                                                                              |
| ------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `frontend/src/app.tsx`                                                                                  | Uses the shared `createQueryClient()`, so data counts as fresh for 30 seconds                                                       |
| `frontend/src/refresh-failed.tsx`                                                                       | New note "Could not refresh" with a retry that shows progress                                                                       |
| `frontend/src/today-cards.tsx`, `frontend/src/weekly-review.tsx`, `frontend/src/notifications-card.tsx` | The failure message shows only when nothing was loaded; loaded content stays with the note. The weekly review is fresh for one hour |

Decision: these three loads keep `retry: false`. The Today request fans out to every app, and now that loaded content stays, a failed refresh costs only a note with a retry. The next focus also loads again.

Test: `frontend/src/today-cards.test.tsx`, `frontend/src/weekly-review.test.tsx`, `frontend/src/notifications-card.test.tsx`.
