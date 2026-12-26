# A request ends on its question wherever its brief is dropped

lovek4d/kickflip#2153. A question reads "requested" from the owner's tap until something answers it or withdraws the request. [The owner's stop withdraws the requests its run held](2026-12-26-1910-the-owners-stop-withdraws-the-requests-its-run-held.md), but the card's brief for a request can go by other ways too: the orchestrator's message after its own stop, its move of the task back to discussing or backlog, a split or replacement that leaves the task for Done, and a stop of a planner whose Visual requests are waiting again. Each left the question locked: it took no answer and no agent was coming.

The owner: "Make it a common seam, I'm curious about whether there is room to just leave the question resolved depending on the way it stopped, or maybe reask? Separate task, need to discuss".

## Decision

- **One function ends a request on its question,** `dropped-requests.mjs` `endDropped`, and every place that drops a brief with no agent left to answer it calls it.
- **It takes how the brief was dropped,** and a table there says what each way does with the question. Each opens it again, with the request's pick and note back as its draft. What each should do instead is not decided here.
- **A request still held stays.** One asked for again, or briefed again, is in a brief that was not dropped, or is another event.
- **A given-back entry that holds the owner's requests is theirs** (`tap`), so a move to discussing keeps it until the orchestrator answers it.

A Start tap and a close resolve the card's questions first, a send taken back removes its request's event, and a brief moving onto a run's record, a failed run's among them, is not dropped.

Amends [the owner's stop withdraws the requests its run held](2026-12-26-1910-the-owners-stop-withdraws-the-requests-its-run-held.md), whose last point, that the orchestrator's stop gives the request back, holds until its message.

## Considered

- **Deriving "requested" from whether a brief or run still holds the request.** A failed run would then open the question, though its request waits for the next brief, and every reader of a question would have to read the card's records too.
