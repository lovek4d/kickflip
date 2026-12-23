# A review is a skill you run in a task

Status: accepted (12/23). Replaces [the bulb runs an architecture review of the board's repo](2026-11-02-1813-the-bulb-runs-an-architecture-review-of-the-boards-repo.md).

The owner: "We can probably drop the whole repo review mechanism in favor of the new skills ui". Repo review had run twice, both on the hub board, and [a slash name runs a Claude Code skill beside the work](2026-12-22-0015-a-slash-name-runs-a-claude-code-skill-beside-the-work.md) does the same job: `/improve-codebase-architecture` in a New task runs in the board's repo, puts its questions on the task and its answer in the thread, and changes no code.

- **Gone:** the board menu's Repo review row and its sheet, `POST /api/arch-review` and the board's `arch` field, the `arch-review` event with its wait, `arch file` and its MCP tool, and each board's `data/arch-reviews.json` (the `drop-arch-reviews` migration).
- **A review's findings** are filed as any review's or audit's are: one question per finding on the task, and the orchestrator files each pick. No command of its own.
- **The mattpocock skills stay installed** (`shared/skills.mjs`): grills and prototypes follow two, and the review's can be typed. Nothing waits on them any more.
- **Past reviews** keep their tasks, notes and threads, and their thread lines keep their mark and tone (`board/hub-lines.mjs`).

Given up: one tap with nothing to type, one open review at a time, the last review's date on the menu, and the hub board's narrowed scope (kickflip's code, the board template and the model), which whoever types the skill now says in the message.
