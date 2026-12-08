# Fix the broken relative links in the home docs (#19)

A relative-link check over every `*.md` file found links to files this repo does not have.

| File                     | Change                                                                                                                          |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------- |
| `docs/deployment.md`     | The `server-proxy.md` and `logging.md` links point at the project-standards docs on GitHub, like the ADR links in the same file |
| `docs/backup-restore.md` | The `audit-log.md` link points at the project-standards doc on GitHub                                                           |
| `docs/daily/README.md`   | The Next steps link points at `../next-steps/README.md`; the date placeholder in the comment is no longer link syntax           |

Check: the same relative-link check over all `*.md` files reports none broken.
