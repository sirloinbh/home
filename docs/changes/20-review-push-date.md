# Refuse a weekly review with an invalid date (#20)

`runReviewPush` compared the review's age with `now - Date.parse(createdAt) > MAX_REVIEW_AGE_MS`. An unreadable `createdAt` gives `NaN`, the comparison is false, and the review would be pushed to every device.

- `backend/src/review-push.ts`: an age that is not a number now counts as too old, so nothing is pushed or marked.
- `backend/test/review-push.test.ts`: a review with `createdAt: 'last Sunday'` is not pushed and not marked.
