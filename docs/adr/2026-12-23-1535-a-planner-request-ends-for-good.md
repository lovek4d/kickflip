# A planner request ends for good

The owner asked for another prototype round, it was drawn and shown, and they started the build from it. As the build started, the board asked the orchestrator to "Draw the prototype asked for" and raised `prototype-overdue`, which could get the prototype drawn twice. The orchestrator's reply to the request didn't end the wait either.

Two readings went missing. `planningOf` counts a finished planner as the request's answer, but read only the card's current records, and a build's start moves the planner's record to a past run ([A card's past runs keep their records so they fold](2026-11-07-2100-a-cards-past-runs-keep-their-records-so-they-fold.md)). And the board snapshot read the replies to a fixed list of event kinds, which left `prototype-request` out.

- `planningOf` (`board/planner-requests.mjs`) reads every run of the card, its past ones too. A Grill and a Prototype request are alike.
- The snapshot reads the replies to every page event. There is no list of the kinds that have them to fall behind.

Considered: the planner's finish marking the request it answered. It stores the end a second time beside the run that already holds it, and would leave requests answered before it open.
