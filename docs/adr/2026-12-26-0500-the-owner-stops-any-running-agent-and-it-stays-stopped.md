# The owner stops any running agent, and it stays stopped

lovek4d/kickflip#2107, 2026-12-26.

## Context

Only a reader's or a skill's row in the thread had a Stop, through a function of its own beside `agent stop`. The owner had no way to end a build, a land, a grill, a prototype or a helper but to ask the orchestrator. After the reader's Stop, its brief went back to the orchestrator as after the orchestrator's own stop, with a wait that says to brief it again.

The owner asked: "Stop should be on all agents not just reader, and should be lowercase. Consolidate the logic to agent tool general use as well, don’t duplicate the implementation". They agreed that it covers builds, lands and helpers, and that nothing they stop starts again by itself.

## Decision

**One stop, `stopAgent` (`board/stop.mjs`), takes who asked.** The orchestrator's `agent stop` names a run by its agent, and the owner's tap, `agent-stop`, by the start on the run's record. A tap never picks among several agents: it ends the run it names, or says that the run has just ended. `reader-stop`, which a page kept open from before the change still sends, does the same.

**The button is on the row of every running agent the board launched.** The server says what a row's stop ends, `stops {what, id, name}` on the run's lines (`resumed-rows.mjs` `stopsOf`), and the page draws the button from that alone, whatever step the row says the run is at. A build's row runs on past its record while its land is under way, and its stop then ends the land: the process that runs it, or its check, or its wait for its turn, which has no process. A run a session launched has no button, and neither has a brief that no agent runs on yet.

**It reads "stop", and asks first what is lost.** The confirm goes by what the stop ends (`ui-enums.js` `stopAsk`): a build's work stays and its task waits in In Progress; a merge ends and a push already sent stays; a planner, reader or skill posts nothing more. The confirm's own button is "Stop".

**Who stopped it is stored.** A record's `stopped`, a failed land and the refusal line of a build stopped before its builder ran each hold that it was the owner. The thread's line and the task's words read that field: "You stopped the build", where the orchestrator's stop reads "build stopped by orchestrator". A land is a merge in what the owner reads, "Stop this merge?" and "You stopped the merge".

**After the owner's stop the orchestrator owes no work on the run.** No brief goes back to it: the request a planner ran on is dropped, a task in that planner's phase is discussing again, and the Visual requests a reader was drawing go. The task opens one wait, `stopped`, which says to act on the owner's words or ask what comes next, and never to brief, resume or land the run again unasked. It ends when the orchestrator writes on the task. The waits that would tell it to restart a build or a land stay closed until a run starts or the land moves on. A helper's stop is read by the agent that waits on it, and a skill's opens no wait, as the skill was the owner's.

**The orchestrator's stop is as it was**, its words, the request it gives back and its waits.

## Not done

- A stop is neither a Hold nor a pause: nothing is held for later, and the owner starts the work again by saying so or by the task's own buttons.
- `land stop` and `item stall` stay the orchestrator's alone.

This amends [every agent is a row in one table, and one command stops any of them](2026-12-25-0045-every-agent-is-a-row-in-one-table-and-one-command-stops-any-of-them.md) and [the orchestrator stops the board's own runs](2026-11-05-1809-the-orchestrator-stops-the-boards-own-runs.md), which had no Stop for the owner.

Amended by [a builder that comes up ends a failed land](2026-12-31-0010-a-builder-that-comes-up-ends-a-failed-land.md): a stop during a build's check fails no land, and reads "You stopped the build".
