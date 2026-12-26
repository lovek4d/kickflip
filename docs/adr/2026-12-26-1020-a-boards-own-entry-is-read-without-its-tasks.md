# A board's own entry is read without its tasks

Adds to [One board registry for every hub feature](2026-10-29-1639-one-board-registry-for-every-hub-feature.md).

`boardAt` gives the entry of the board at a folder: its manifest site and `board.json` settings, and no item file is read. `withTasks` adds what the tasks give it (`files`, `prs`, `depPRs`, `reviewerLogins`), for a caller that uses one of them. `listBoards` gives whole boards.

A board server and its commands mostly ask for a board's route, repo, branch or session. Building a whole board for each of those parsed the whole task file and dropped it.

Nothing is kept between reads, since the manifest, `board.json` and the task file can each be edited underneath.

Reading a board's entry no longer finds a task file that can't be read, so the built board's own refusal does: `wholeBuild` refuses as a failed read, and [the check it stops runs again at the next minute](2026-12-23-1815-a-check-a-failed-read-stopped-runs-again-at-the-next-minute.md).

Considered:
- A second, lighter lookup beside a `boardAt` that keeps reading the tasks. Most callers would move to the new one, and a new caller would pay for the tasks by picking the shorter name.
- Task fields read when a caller first asks for them. A caller couldn't see which read opens the task file, and copying the entry would open it.
