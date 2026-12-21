# A weekday digest goes only when it carries a new PR

The owner: "pr digests for a new day should not go out if there were no new PRs on that board since the last digest."

A reviewer's weekday digest from a board is owed only when a PR waiting on them is new since their last one: not among the sent replies of their newest earlier entry with a digest in `data/review-digests.json`, read by each reply's `pr`. A reviewer with no earlier digest is owed one.

- **A digest that goes lists every PR waiting on the reviewer**, the old ones dated as before.
- **A link still opens the day.** A link owed to a reviewer whose thread for the day isn't open opens it with the digest, as [one digest opens each day thread](2026-11-14-0449-one-digest-opens-each-day-thread.md) has it, and that digest is then their last.
- **The last digest is kept.** The file drops entries older than the days the hub hears, except each reviewer's newest earlier digest, or a quiet week would send the same PRs again.

**The trade-off.** A PR that only waits gets no daily reminder. Its age shows again in the next digest a new PR brings, which narrows what [a review never goes stale](2026-12-18-2330-a-review-never-goes-stale-the-digest-shows-its-age.md) relied on; the reviewer's chip still keeps the age for the owner.

Considered: a digest of the new PRs alone. It would drop the old reviews from the one message that reminds a reviewer of them.
