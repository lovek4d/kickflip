# Another board's task is always drawn from a stored ref

A task's number means something only on its own board. "Waiting to test: next, after #1987's tests" on another board linked to that board's own #1987, or to nothing, and `T-12` exists on every board. The other places that name another board's task each had a form of their own: `on /orch`, `/orch · A1`, `orch:w/A1`.

Text the board writes names another board's task by its board's name, then its number: "Hub #1987". It is one more kind of stored ref, `{type: 'task', route, key, ref, board}`: where the task is, and what it and its board were called when the line was written. A line holds it as `{refN}` with the ref beside it, as it holds a PR's. `longForm` in `shared/refs.mjs` is the one place that words it, for the page and for what a command prints, so the two can't differ.

- **Boards are compared, not repos.** Two boards can share a repo and its ticket numbers, and still a task is drawn plain only on its own board.
- **Its own board draws it as any task**, with its number now and its lane ring. On any other it links to the task on its board.
- **The words are the ones stored; the link is worked out as the page is built.** A renamed board's task opens at its new route. A board that has closed has no page, so its task is named with no link.
- **Read outside any board** (`turn --report`, the audit log, a command in no board's folder) every task names its board, since no board is the reader's own.

It covers the host's line and the land lock, Blocked by (its chips, its search, its lines and the words of every hold it causes), Handed to and Handed from, and a question another board asks. A line that names only a board still reads `/route`, and `--blocked-by` still takes and stores `<route>:<file>/<id>`. Agents can't pass a task with `--ref`: the board alone writes one. Lines written before this keep their words.

We considered working the name out from the text when it is drawn. That reads meaning from free text, and the text no longer says which board it came from.
