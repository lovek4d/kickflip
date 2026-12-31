# The owner's stop withdraws the requests its run held

lovek4d/kickflip#2143. The owner taps Prototype or Grill deeper on a question, then stops the agent. The stop dropped the agent's brief and its Visual requests, but a question reads "requested" from the tap's event, so it stayed locked: it took no answer, waited for an agent nobody would launch, and could be raised to the orchestrator as an overdue prototype.

## Decision

- **The owner's stop withdraws each request on a question that the run held** (`todo-phase.mjs` `requestsOf`). The question stores the event of each in `withdrawn`, and `question-state.mjs` `ownerQuestion` passes over them.
- **A request made again since stays.** It is another event, which the run didn't hold.
- **A question that reads open again has the request's pick and note back as its draft**, as the page cleared the draft when it sent the request. A draft the owner has words or a pick in, or has emptied since, stays as it is ([A box you emptied stays empty when you leave it](2026-12-31-0739-a-box-you-emptied-stays-empty-when-you-leave-it.md)).
- **The orchestrator's stop is as before:** the request goes back to it, and the question waits.

Amends [the owner stops any running agent, and it stays stopped](2026-12-26-0500-the-owner-stops-any-running-agent-and-it-stays-stopped.md).

## Considered

- **Dropping the request's event**, as taking a send back does. The thread would lose the line saying the owner asked.
- **Resolving the question.** The owner stopped the agent, not the question: it is still theirs to answer.
