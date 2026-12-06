# Quick-capture box on the Overview screen (#5)

shared-ai turns one sentence into proposed tool calls and runs only the approved ones (project-standards#1313, shared-ai#64). The Overview screen now has the input and the confirmation list.

| File                                 | Change                                                                                                                                                                      |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `frontend/src/capture-data.ts`       | `proposeCapture` (`POST /api/chat/capture`) and `confirmCapture` (`POST /api/chat/capture/confirm`) with the shared cookie and guard header; names and values as plain text |
| `frontend/src/capture-card.tsx`      | `CaptureCard`: one line input, a list of proposals each with a checkbox, "Record N items" (disabled at 0), Cancel, and the result of each record                            |
| `frontend/src/capture-card.test.tsx` | Fixed responses: the list before any write, only approved ids confirmed, a failed record, cancel, nothing to record, a refused request, an expired capture, no AI origin    |
| `frontend/src/app.tsx`               | `Overview` renders the card above the weekly review                                                                                                                         |

Nothing is written until the owner presses the confirm button; cancelling or leaving the page records nothing (shared-ai drops proposals after 10 minutes). The card is hidden where there is no AI service address (localhost, IP, the apex host). The same input in the AI shell is a separate step.

## Tests

`npm run test -w frontend -- src/capture-card.test.tsx src/app.test.tsx`. Lint, format and typecheck pass; the full check and e2e run in CI.
