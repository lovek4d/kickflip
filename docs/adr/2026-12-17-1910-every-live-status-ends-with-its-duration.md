---
status: accepted
---

# Every live status ends with its duration

The owner on #1714: "every live status should have a '(5m)' timestamp at the end of the line, (now) for less than one minute", and "ideally a dry helper that formats and suffixes the timestamp like this".

[Every live duration reads in brackets through liveFor](2026-11-14-2330-every-live-duration-reads-in-brackets-through-livefor.md) set the format. A status still drew no duration in its first minute, each line added its own, and several lines had none at all.

- **One helper ends the line.** `counted(cls, words, since)` in `board/public/ui-progress-bar.js` draws the words, then "(5m)", and `recount` words it again each half-minute. `withCount` is its plain-text form, for an aria-label. `liveFor` formats the time and only `withCount` calls it. `board/live-status.test.mjs` fails a page file that formats or appends a duration of its own. The helper sits in that file since the hub renders its first sidebar without `ui.js`.
- **No duration under a minute**, and for a start a little ahead of this device's clock: a status with no count just started, so no line reads "(now)" (the owner on #1729: "No now, implied by a lack of time"; the first draft of this decision had "(now)"). From a minute on the format is unchanged: "(1m)", "(1h 5m)", "(1d 2h)", and `recount` adds "(1m)" once a minute has passed.
- **The start is stored where the state is written**, never read out of text ([Workflow logic reads stored fields, never free text](2026-12-15-1538-workflow-logic-reads-stored-fields-never-free-text.md)). New stored times: a lander's launch, failed launch and hand-back (`landers.json` `at`), a release's change of state (`state_at`), a serve run's start (`since`), a site's process or port changing state (held in the hub's memory), and a course's resume. The rest were already stored and are now read: the run's, event's or question's own time.
- **A count starts when the state did.** A server that fails its start again and again counts from when it first went down, and a row's "N working" or "N building" counts from the earliest of them.
- **Seconds are gone.** A starting board's seconds and the load sheet's ages ticked each second on timers of their own. They count by the minute on the half-minute poll `sidebar-counts` (`shared/polls.mjs`).

With no stored start, these draw no duration:

- A `files` page that is down: the hub finds it missing when it looks, and nothing records when it went.
- The hub page's "N sites down" line, which sums several sites, each of which counts on its own row.
- A state a board or a hub still on the version before this one wrote, until it next changes.

These are not live statuses, so they carry none: a thread's past lines, which keep their time of day; the page's own feedback on a tap ("sending…", "Saving…"); a `Next:` line; the footer's blocked, stale and paused words; and calm or finished states (healthy, published, asleep).

Considered: a duration drawn by each line from a shared formatter, as before. It is what let lines miss it.
