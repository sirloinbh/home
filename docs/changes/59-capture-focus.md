# Quick capture announces its proposals and keeps the focus (#59)

`frontend/src/capture-card.tsx`:

- When proposals arrive, the status line says how many, for example "2 records to confirm", so a screen reader announces them.
- After Record, focus goes to the list of results; it stays in the input while the next sentence is being typed.
- After Cancel, focus goes back to the input. Before, the pressed button disappeared and focus fell to the page.

Test: `frontend/src/capture-card.test.tsx`.
