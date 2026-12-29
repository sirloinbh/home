# The plan as AI tools (#35)

The owner can plan by talking to the AI shell. home serves four tools at `/internal/tools`; shared-ai calls them with a signed token per call.

| Tool             | Access | What it does                                                                                    |
| ---------------- | ------ | ----------------------------------------------------------------------------------------------- |
| `list_plan`      | read   | The blocks from today on, without planning again                                                |
| `propose_plan`   | write  | Plans the next 7 days again and returns the blocks and the conflicts                            |
| `confirm_blocks` | write  | Confirms proposals by id                                                                        |
| `move_block`     | write  | Gives a block another start and confirms it, and lists other blocks of the plan at the new time |

- shared-ai asks the owner before every tool with write access, in the AI shell and in quick capture. The tools are also marked as destructive for MCP clients.
- A moved block is confirmed, because the next plan would move a proposal again.
- A block for a plan of an app stays on its day. The app still has the plan on the old day, so home would propose that day again.
- A change and its audit row are written in one transaction. The audit row has ids, times and counts, no titles.
- Times in the answers are Asia/Seoul times.

No migration. The tools need `AI_TOOLS_PUBLIC_KEY`, which the deploy reads from SSM. `propose_plan` also needs `AI_SERVICE_TOKEN` (owner step, #82); without it, it answers `current: false` and changes nothing.

Test: `backend/test/ai-tools.test.ts` (the part with a database runs in CI), with invented plans only.
