---
status: accepted
---

# A systemd scope passes a command's arguments as they are

On Linux a build runs under `systemd-run --user --scope` ([Builds run at background priority](2026-11-18-0400-builds-run-at-background-priority.md)). A current `systemd-run` expands variables in the command's arguments itself. On 12/21 GitHub's runner had moved to Ubuntu 26.04, systemd 259, and every test run on main failed: the shell script that gives an agent its run folder reached `/bin/sh` with `$$` and `${…}` already rewritten. An agent's prompt is an argument too, so any `$` in one was rewritten with it.

`systemd-run --scope` with `'a ${HOME} $$ b'`, in containers:

| systemd | by default | `--expand-environment=no` |
|---|---|---|
| 252 (Debian 12) | unchanged | unrecognized option, exit 1 |
| 255 (Ubuntu 24.04) | unchanged, with a warning | unchanged |
| 259 (Ubuntu 26.04) | expanded | unchanged |

## Decision

The wrapper passes `--expand-environment=no` where `systemd-run` takes it, and nothing where it doesn't (`board/background.mjs` `scopeOptions`), found by the check that already asks whether a user scope starts.

Escaping each `$` as `$$` was rejected: a `systemd-run` that expands nothing would hand the command the doubled `$`. Changing only the run-folder script was rejected: the other arguments would still be rewritten.
