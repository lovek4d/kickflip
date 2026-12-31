# One nightly time replaces quiet hours, and pushes go only unseen

Superseded in part by [a change on a pull request wakes the orchestrator only through its own wait](2026-12-30-1645-a-change-on-a-pull-request-wakes-the-orchestrator-only-through-its-own-wait.md): no daily wake goes at the nightly time.

Superseded in part by [a bell pushes every change on its task, and little else pushes](2026-12-20-2050-a-bell-pushes-every-change-on-its-task-and-little-else-pushes.md): the snooze and the weekend hold are gone too, and faults push nothing.

Quiet hours (`quiet: {start, end, hold}`, 10:00pm to 8:00am) did two jobs. They held pushes overnight, and their edges timed the overnight work, the daily wake and the review digest. Holding by the time of day was a guess at whether the owner would want a push. The hub already knows better: whether the owner is looking at the board the push is about. The owner asked to push only what they didn't see, and to drop quiet hours. Asked what starts the overnight work once quiet hours are gone, they chose "A fixed nightly time".

This supersedes [the hub checks every minute while you're here, every 5 when away](2026-11-04-0226-the-hub-checks-every-minute-while-youre-here-and-every-5-when-away.md) in its quiet hours bullet, [quiet hours leave the GitHub check's cadence](2026-11-10-1347-quiet-hours-leave-the-github-checks-cadence.md), and [quiet hours list the overnight work, each job on by default](2026-11-15-0700-quiet-hours-list-the-overnight-work-each-job-on-by-default.md) where it names the middle and end of quiet hours.

- **Pushes for what the owner saw don't go.** A push sent `--unseen` (`kickflip push --unseen`, `board/cards.mjs sendPush`) asks the hub `GET /_hub/seen.json?route=<route>`, taking the route from the push's url. When the owner sees that board, nothing is sent or queued, and `kickflip push` prints `seen`. If the hub doesn't answer, the push goes.
- **What "sees" means.** The owner sees a board while a page beat from it came in the last 3 minutes (`hub/presence.mjs` `ownerTracker.sees`, the same `IDLE_LIMIT_MS` as presence). The shell's beat, `POST /_hub/presence`, now carries the open view's `{route}`, and beats again when the route changes.
- **Which pushes are unseen.** Done and info: a bell's landed and lane-move pushes (`domain.mjs bellStep`), a done reminder, and an idle board. A block, a fault, a question, a stalled card, a session's prompt and "N need you" always push. A timed reminder always pushes too.
- **No hold by the time of day.** `hold()` keeps off, the snooze and the weekend. Off on weekends now runs over calendar Saturday and Sunday, from Saturday 00:00 until Monday 00:00. The snooze words tonight, morning and monday named quiet hours' edges and are gone; the snooze is the duration chips and a custom time (`hub/duration.mjs durationEnd`).
- **One nightly time.** `settings.json` holds `nightly`, an HH:MM, 02:00 by default (`hub/schedule.mjs`). The night runs from it for 6 hours (`NIGHT_HOURS`, `nightAt`, `inNight`). In the night:
  - the overnight triage goes out once (`board/server.mjs triageNight`), and an unanswered one holds its cards until the night ends (`triageHold`);
  - the nightly suite runs (`hub/nightly-suite.mjs suiteDue`).
  At the nightly time itself the daily wake fires (`wakesDue`).
- **The review digest has its own time.** Asked when reviewers' weekday digest DMs go out once quiet hours are gone, the owner chose "Give the digest its own time setting in Hub settings". `settings.json` holds `digest`, an HH:MM, 09:00 by default, read in the Slack timezone on weekdays as before (`hub/slack.mjs slackDay`). The nightly time no longer opens the digest, so reviewers get no 2:00am DM.
- **Slack polls every minute** at all hours (`SLACK_EVERY`). Its 5-minute quiet-hours cadence is gone.
- **The Overnight work modal.** Hub › Overnight work (`#nightly`; the old `#quiet` and `#polling` links open it) has two time rows: "Nightly time", posting `/_hub/settings/nightly at=HH:MM`, and "Review digest time", posting `/_hub/settings/digest at=HH:MM`. Below them come the check hint and the jobs. `kickflip quiet` is now `kickflip nightly [HH:MM]`, which prints the digest time too.
- **Migration.** On the hub's next start (`hub/push.mjs migrateSettings`), `quiet` and the old `polling` windows are dropped. `nightly` and `digest` stay unset, so every hub reads the 02:00 and 09:00 defaults, and `settingsOf` reads only `nightly` and `digest`.

Considered:
- Keeping a hold by the time of day beside the unseen check. The owner asked for no hold by time of day; the snooze covers a night the owner wants silent.
- Carrying an old quiet-hours start over as the nightly time. With the 22:00 default, overnight work and the triage hold would start while the owner is still up. The owner picked one fixed time with a 02:00 default.
- Opening the review digest at the nightly time. That would DM reviewers at 2:00am by default; the owner gave the digest its own time.
- Starting overnight work when the owner goes away for the night, from presence. A fixed time was the owner's pick, and it is predictable.
- Counting a board as seen while any device shows it, idle or not. A page left open on a Mac nobody sits at would swallow every done push, so only a beat in the last 3 minutes counts.
