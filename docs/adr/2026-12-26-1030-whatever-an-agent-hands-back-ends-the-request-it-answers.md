# Whatever an agent hands back ends the request it answers

lovek4d/kickflip#2130. The owner tapped Prototype on a question, its agent drew one design and showed it, and the question still read "requested": only a new question could end it, so the board raised the prototype as overdue a minute after its page was up. The owner: "Shouldn’t it just not ask a question? Just a flexible type of handback? This is generic agent territory no?"

## Decision

- **A run knows its requests.** The entry in a card's `briefs`, which the agent's record keeps, stores `requests`: each request's event, and the question it was tapped on, if any. The tap adds its own (`todo-phase.mjs` `owe`). Writing the brief adds each question of the card still waiting on that kind of agent that no other brief or open run holds, so a run that failed leaves its request to the next one.
- **One list says what a hand-back is:** questions added, a prototype shown, a page, a report, and a past reader's written answer (`hand-back.mjs` `HAND_BACKS`), for every kind of agent. Each is a thread line, stored with the run that wrote it, and every thread line is written through `handBack`.
- **A hand-back ends its run's request.** The question resolves "Answered with" what came, and `resolved_link` opens it. It ends the event it was stored with: a request the owner makes again on the same question meanwhile waits for the next agent.
- **A run of several requests** ends the one its question names in `round_of` at once. Any other hand-back doesn't say which it answers, so the rest end at the run's `builder done`, naming everything it handed back. A run that fails leaves them open.
- **A run that hands back nothing** leaves its requests open and tells the orchestrator, as before.
- **A grill or prototype may post a report**, so one with nothing to ask or show answers without a question.
- **Nothing else ends a request on its own.** `question add` numbers the round of a `round_of` question and resolves nothing for it, and recording notes no longer ends a "grill more". `question resolve` takes a requested question, so the orchestrator can end one itself.
- **A brief from before this** has no `requests`: the questions its asks name stand in for them.

Amends [a prototype request waits for its prototype](2026-11-04-2130-a-prototype-request-waits-for-its-prototype.md) (only the round resolves it) and [Grill more hands its question to the grill](2026-11-15-1100-grill-more-hands-its-question-to-the-grill.md) (the grill's next questions resolve it). What they say of the hold stands: a requested question takes no Send, and its card doesn't move on.

## Considered

- **A flag on `prototype show` naming the question.** It fixes one kind of agent and one kind of hand-back, and the next kind needs its own.
- **The first hand-back of a run ends all its requests.** A run asked for two prototypes would end both with the first, the second linking to the wrong page, and lose the second if the run then failed.
