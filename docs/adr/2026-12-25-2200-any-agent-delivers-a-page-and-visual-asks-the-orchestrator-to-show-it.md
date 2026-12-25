# Any agent delivers a page, and Visual asks the orchestrator to show it

lovek4d/kickflip#2080. Supersedes [a visual is a page an agent draws for a thread](2026-11-05-1921-a-visual-is-a-page-an-agent-draws-for-a-thread.md) in its trigger, agent and queue: its pages and how a thread draws them stand. Ends [a running visual reads visualizing](2026-12-23-1745-a-running-visual-reads-visualizing.md), and the `visual-unplaced` line of [a clean visual end with no page reads unplaced](2026-11-14-2015-a-clean-visual-end-with-no-page-reads-unplaced.md).

## Context

A visual had an agent of its own, with a kind, brief, prompt, record, launch rules and status words. What it delivered was a page through `visual add`, which any agent can fill and place. The orchestrator can also attach an image to a message, which often shows the same thing sooner. The owner chose to keep the page and the button, and drop the agent.

## Decision

**The page is anyone's.** The orchestrator, a reader, a grill, a prototype agent or a builder places one with `visual add`, through the same shell, checks and versions. An agent the board launched adds only to the task it works on.

**A reader's report may be a page.** `item brief --kind reader --format page` says so, and its brief then holds the shell, the design rules and the checks. It runs on Sonnet unless the brief says Opus. A second add in one run is a version of its first. The flag isn't `--report`, since that name is a switch on another command.

**Visual asks the orchestrator to show it.** The button, ⌥V and "Visual requested" stay, on a thread, a question and New task. A tap stores a request on the task, `visual_requests`, and the orchestrator waits on it as kind `visual`. It launches nothing and owes no brief. A staged or ready task goes back to its conversation, as before.

**What answers it:**

- An image on a message or reply of the orchestrator's, a page it adds or a link to one answers every request open on the task.
- A reader briefed for a page takes the requests open at that moment, with the owner's words. They wait on nobody while it is due or runs, and its page answers them. If it ends or is stopped with no page, they wait on the orchestrator again.
- A prototype brief takes them over. A request describing how the product should look is a prototype, whichever button it came from, and the orchestrator says so.
- Words alone answer nothing, nor does a page another agent adds beside its own work.

Done drops an open request, and the owner's Start keeps it.

**The orchestrator gets ahead.** Its skill says when an answer comes with an image or a page unasked: a flow with several steps, a comparison, a change over time, or where something sits on a screen. A short written answer stays written.

**Each picture says who sent it and what it answers.** A thread line with a page or images, and each image of a reply, stores its `actor` and, when it answers requests, their event ids in `visual_requests`. A picture with none was shown unasked. The taps are in the event log, so how often Visual is used and how often the orchestrator got ahead of it can be counted.

**Old data.** Threads, runs and pages of visual agents draw as they did; their kind counts as a reader's wherever the board places or launches a run. The migration `visual-requests` turns each visual brief owed, or written and not launched, into a request on its task. One a visual agent was still drawing ends as it would have, but with no page it closes with no line.

## Consequences

- The orchestrator is woken by a Visual tap, where an agent on Sonnet used to do the drawing after a brief. It spends its own context on a small picture, and sends a reader for a large one.
- A request waits until something is shown, so one the orchestrator thinks needs no picture still takes one, or the owner's Done.

## Considered

- Removing the button with the agent. The owner wants to ask for a picture in one tap.
- Settling a request on any answer. Words are what the owner tapped Visual to get past.
