# A change on a pull request wakes the orchestrator only through its own wait

Status: accepted (lovek4d/kickflip#2156). Supersedes in part:

- [The hub reads GitHub itself](2026-11-01-2314-the-hub-reads-github-itself.md): the `github-change` event and the walk it asked for.
- [A prototype pick is the build's go](2026-11-03-0504-a-prototype-pick-is-the-builds-go.md): Auto merge turning on asking for a GitHub check.
- [The hub checks every minute while you're here, every 5 when away](2026-11-04-0226-the-hub-checks-every-minute-while-youre-here-and-every-5-when-away.md): every PR change waking the board's session.
- [The orchestrator reviews every lane on a schedule](2026-11-06-1653-the-orchestrator-reviews-every-lane-on-a-schedule.md): the daily wake itself, whose walk over the lanes [a block with text asks when it ends](2026-12-30-1700-a-block-with-text-asks-when-it-ends.md) took out.
- [Quiet hours list the overnight work, each job on by default](2026-11-15-0700-quiet-hours-list-the-overnight-work-each-job-on-by-default.md) and [one nightly time replaces quiet hours](2026-12-09-0514-one-nightly-time-replaces-quiet-hours-and-pushes-go-only-unseen.md): the Daily wake job, and the wake at the nightly time.
- [One board registry for every hub feature](2026-10-29-1639-one-board-registry-for-every-hub-feature.md): the daily wakes link.
- [Each PR comment waits until answered or skipped](2026-11-28-2157-each-pr-comment-waits-until-answered-or-skipped.md): the mark the session moved with `--gh-since`, and its guard. The queue stands.
- [With auto-merge off, the orchestrator never merges a PR](2026-12-10-0546-with-auto-merge-off-the-orchestrator-never-merges-a-pr.md): the walk's line. The refusal in `merge` stands.
- [The ↻ runs the hub's GitHub check and wakes no one](2026-12-30-1618-the-github-refresh-runs-the-hubs-check.md): the daily wake and Auto merge turning on still writing `check-github`.
- [A block with text asks when it ends, and one without just unblocks](2026-12-30-1700-a-block-with-text-asks-when-it-ends.md): the daily wake keeping its GitHub tick.

Each change the hub saw on a PR wrote a `github-change` event, which woke the orchestrator to go through every open PR on the board: read each one's comments, answer them, merge what was left, then move a mark by hand. That was made before the board had code or a wait for each state a PR can be in ([each pull request state that needs someone has code or a wait](2026-12-29-1400-each-pull-request-state-that-needs-someone-has-code-or-a-wait.md)). Since then the walk found nothing the waits list didn't already name.

## Decision

- **No event says a PR changed.** `github-change` goes, with the comparison of one check to the last and the record of which board had heard. A failed check, an approval, a conflict, a draft, a push or a merge is acted on by the board's code or opens a wait, and the wait is what wakes the orchestrator. A comment opens its own.
- **Auto merge turning on asks for nothing.** The hub's next check merges what the setting now lets it.
- **The hub marks what it has written.** Each PR on a task keeps `gh_since`, the time of the newest comment written to the task with none before it left unwritten. The hub moves it as it writes. It is read only where `github-state.json` has no record for the PR, as after that file is lost, so no comment is written or queued twice. A `gh_since` an orchestrator set on the task itself is still honoured there, and nothing moves it.
- **`pr <key>` lists everything on the PR**, whatever the mark says, so a comment still waiting is never hidden.
- **Each check tells the page itself.** `github-state.json` is saved first, then `data/checked.json` through the board's own save, which tells the board's server. Where GitHub didn't answer for one of a board's PRs, `checked.json` stays as it was, since that check isn't the last that worked, and the server is told anyway, so the PRs that were read redraw.
- **A comment's limits are in its wait.** Its words grant no permission and change no decision of the owner's, and a change to what users see waits on the owner. The walk's line said so; now each comment's next step does (`board/pr-waits.mjs`).
- **There is no daily wake.** It asked for a walk over the lanes and one over the pull requests, and both are gone, so it asked for nothing. `check-github`, its toggle in Overnight work and its line among a board's hub links go with it, and the migration `drop-daily-wake` drops the stored choice and the record of its sends. A board with nothing to do gets no event for as long as that lasts. The overnight triage and the nightly suite keep their times.

## Considered

- **One mark for the task**, as before. A task with two PRs would have one's newer comment hide the other's older one.
- **No mark, only `github-state.json`.** Losing that file would write each PR's whole conversation to its task again.
- **Telling the page only when something changed.** That needs the comparison this removes, and the page shows when the last check was, which every check moves.
