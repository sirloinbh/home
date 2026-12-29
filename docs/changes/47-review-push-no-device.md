# No failed review-push job when no device is subscribed (#47)

| File                               | Change                                                                                                                                                        |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `backend/src/review-push.ts`       | The notifier returns the send counts. With no device (none subscribed, or all gone) the run ends with `no device` and an info line; only a failed send throws |
| `backend/test/review-push.test.ts` | Both cases, and the notifier with no, working, gone and failing devices                                                                                       |

The week is still not marked in that case, so a device that subscribes within 3 days gets the review.

Test: `backend/test/review-push.test.ts`.
