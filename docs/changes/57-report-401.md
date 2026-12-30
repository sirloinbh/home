# Send the owner to sign-in when an Overview request answers 401 (#57)

- `fetchToday` and `fetchWeeklyReview` call `reportUnauthorized()` of the shared kit 1.13.0 on a 401. The sign-in gate then goes to sign-in, as it does for the other requests. Its guard against a redirect loop applies too.
- Quick capture uses the shared client, which reports its own 401.
- Quick capture shows the values of a record with `valueRows` instead of the deprecated `valueLines`: one label with its value per row, as in the AI panel. "WeightKg" reads "Weight kg", and a list is no longer shown as JSON.
