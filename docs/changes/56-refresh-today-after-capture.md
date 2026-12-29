# Today refreshes after a quick capture (#56)

| File                                 | Change                                                                             |
| ------------------------------------ | ---------------------------------------------------------------------------------- |
| `frontend/src/capture-card.tsx`      | After a confirm with at least one created record, the Today cards are loaded again |
| `frontend/src/capture-card.test.tsx` | Today and the capture card together: one created record asks again, none does not  |

Test: `frontend/src/capture-card.test.tsx`.
