# A malformed VAPID setting turns push off instead of stopping the API (#48)

| File                               | Change                                                                                                                                 |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `backend/src/review-push.ts`       | `createPush` catches the error of a malformed key or subject, logs `push_setup_failed` without the values, and returns no push channel |
| `backend/test/review-push.test.ts` | A bad subject, public key and private key                                                                                              |

With push off, `/api/push/config` answers `enabled: false` and the review job skips with `no push channel`.

Test: `backend/test/review-push.test.ts`.
