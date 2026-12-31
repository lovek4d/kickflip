# The ↻ runs the hub's GitHub check and wakes no one

Status: accepted (lovek4d/kickflip#2160). Supersedes in part:

- [The board shows GitHub checks and Claude's activity, with one refresh](2026-10-29-1639-the-board-shows-github-checks-and-watcher-health.md): what the GitHub line's ↻ does, and how long it spins.
- [The header's waking and a GitHub check request come from the server](2026-11-15-1930-the-header-waking-and-a-github-check-request-come-from-the-server.md): the GitHub check request.

Superseded in part by [a change on a pull request wakes the orchestrator only through its own wait](2026-12-30-1645-a-change-on-a-pull-request-wakes-the-orchestrator-only-through-its-own-wait.md): nothing writes `check-github`, neither Auto merge turning on nor a daily wake, which is gone.

The ↻ on In Review's GitHub line wrote a `check-github` event, which woke the orchestrator to walk every open PR. It was made before the hub read GitHub itself. The tap started no check, so "Checking…" waited for the next scheduled one, and a tap the board didn't take read "Could not ask Claude to check GitHub", with no reason.

## Decision

- **A tap has the hub check GitHub.** The page sends `POST /_hub/poll {"flush": false}`, which runs the check or joins the one running, so several taps, on one board or many, share one. It writes no event: the orchestrator hears only of what changed, as from any check.
- **"Checking…" ends when the check lands**, when the board's `checked.json` moves or the hub answers, whichever comes first.
- **A hub out of reach is asked again by itself,** on [a failed send's timing](2026-12-26-1045-a-failed-send-retries-by-itself-and-an-x-takes-it-back.md), the ↻ pulsing red and the line reading "retrying…". A tap tries at once.
- **A check that couldn't read the board says why,** in red on the line: "GitHub’s limit is reached, back at 2:40 pm" from the reset the hub holds ([gh refuses while GitHub's hourly limit holds](2026-11-09-1626-gh-refuses-while-githubs-hourly-limit-holds.md)), else GitHub's reason. The check's answer names them by board (`unread`, `hub/github.mjs`). A refusal of the request ends the tries with its reason. The words go once a later check lands.
- **The page holds the tap,** not the board: `checks.requested` goes. A reload forgets it, and the hub's check runs on.

The daily wake and Auto merge turning on still write `check-github` with a `reason`.

## Considered

- **A button on the board's server that asks the hub.** The page already reaches the hub for Exit Orchestrator, and one hop less is one failure less to name.
- **A toast for the failure,** which is gone before a limit's reset is.
- **Answering the tap as soon as GitHub is read,** ahead of the rest of the poll. The line already ends "Checking…" as `checked.json` moves.
