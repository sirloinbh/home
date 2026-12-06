# Today across the apps on the Overview screen (#12, project-standards#1312)

shared-ai answers `POST /api/chat/today` with one card per app, taken from each app's read-only `today_summary` tool (shared-ai#72). The Overview screen now shows them.

| File                                | Change                                                                                                                                                                                                  |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `frontend/src/today-data.ts`        | `fetchToday` (shared cookie and guard header), `appLabel`, `appLink` (the app address from the app list plus the summary path)                                                                          |
| `frontend/src/today-cards.tsx`      | `TodayCards`: a card per app with headline, up to 4 figures and an Open link, or Add when nothing was recorded; an app that did not answer says so and has no link; hidden where there is no AI service |
| `frontend/src/today-cards.test.tsx` | Cards, links, empty and error cards, empty list, refused request, unreachable service, no AI origin                                                                                                     |
| `frontend/src/app.tsx`              | `Overview` renders the card first; `HomeIcon` now comes from `lib/icons` (the icon rule of project-standards#1406 flags the lucide import)                                                              |

Until shared-ai#72 is deployed the card shows the load error with a retry. The quick-add button of the original card is the Add link into the app's own page for today.
