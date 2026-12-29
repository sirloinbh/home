# Quick capture: no cancel during a save, and failed input is kept (#60)

| File                                 | Change                                                                                                                                                                                                            |
| ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `frontend/src/capture-card.tsx`      | Cancel and the checkboxes are disabled while the records are written; the input is cleared only when every record was created and it still holds the submitted sentence; a failed record shows its app and values |
| `frontend/src/capture-card.test.tsx` | A pending confirm and a partly failed confirm                                                                                                                                                                     |

The managed copy `frontend/src/components/layout/capture-panel.tsx` has the same problem; it is raised in project-standards.

Test: `frontend/src/capture-card.test.tsx`.
