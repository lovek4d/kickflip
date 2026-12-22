# A PR failing only excused checks reads them in blue

#1589. [A check excused on a head starts no fix run](2026-12-10-1037-a-check-excused-on-a-head-starts-no-fix-run.md) left the card's Next reading "Fix the failing CI" on a PR whose failing checks were all excused on its head, so the card asked for a fix run that would never start.

**The rule.** A ready PR's red CI is read in one place, ci-fix.mjs `redOf`, beside the excusal and `fixesDue`: it gives the checks excused on the PR's head and the card's Next. When every failing check is excused there, the Next reads "CI fails only on checks this change didn't cause: <checks>", and the card carries `nextInfo`, which draws the Next line blue (`.sub.next.info`): something for the owner to read, not an action. With any failing check unexcused, or on a new head, the Next stays "Fix the failing CI" in orange, and its fix run starts as before, except while a fix run that pushed nothing holds the next, which has its own blue line ([A fix run that pushed nothing holds the next until the base moves](2026-12-22-0025-a-fix-run-that-pushed-nothing-holds-the-next-until-the-base-moves.md)).

Considered:
- naming main as the cause ("CI fails only on checks main fails too"): an excused check is one a verified call found not caused by the change, which is not always main's failure, so the words say what the board knows.
