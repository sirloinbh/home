# Overview header, card links and their browser test (#66, #63, #65, #64)

- Overview starts with the Today card: the description of the app is gone, and the line about the server shows only while the check runs or after it failed. It sits beside the heading, so the cards do not move when it goes away (#66).
- Open and Add on the Today cards are the shared button: 48 px high on touch, with a visible focus ring (#66).
- The browser test shows the Today, Quick capture and Weekly review cards at 390 and 1440 px before the overflow and axe checks. The page of the test server is served to the browser as `home.daysofme.com`, with invented answers for the sign-in and shared-ai (#63).
- Quick capture uses the managed `lib/ai-capture.ts`; the copy `capture-data.ts` is deleted (#65).
- `database/README.md` names the real files of the migration runner and says why the outdated comment in `001_init.sql` stays (#64). `AGENTS.project.md` did not change: `shared/contract.ts` exists since #33, so its rule is right now.

Test: `frontend/src/app.test.tsx`, `capture-card.test.tsx`, `today-cards.test.tsx`, `e2e/overview.spec.ts`.
