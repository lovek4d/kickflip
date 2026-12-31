# A check excused on a head starts no fix run

Amended by [a run on any other PR of a task works in a worktree of its own](2026-12-30-2352-a-run-on-any-other-pr-of-a-task-works-in-a-worktree-of-its-own.md): `ci_excused` is `{<head>: [check]}`, so each PR of a task has its own excused checks.

#1356. [Red CI on a card's PR launches its builder](2026-11-19-1500-red-ci-on-a-cards-pr-launches-its-builder.md) keys each fix run on the PR's head and its failing checks, so any change to that set starts a new run. When main itself fails a check, the run correctly reports "Not caused by this change" and the orchestrator verifies it, yet the next shard finishing or a rerun flipping another check changes the set and starts the run again: one PR looped three times in about 15 minutes with nothing to fix.

**The rule.** When the orchestrator verifies a fix run's calls (`builder verified`, runs.mjs `verifyCalls`), each of the run's failing checks that a call "Not caused by this change: <check>, <why>" names is kept on the card as `ci_excused {head, checks}` (ci-fix.mjs `excuseChecks`), joining the checks already excused on that head, or starting over on another. The checks a call names are stored on it as its `checks`, given with `builder call --kind not-caused --check` ([A task's state is stored where its sentence is written](2026-12-20-1636-a-tasks-state-is-stored-where-its-sentence-is-written.md)).

The built card's `redCI.excused` lists the checks excused on the PR's current head. `fixesDue` keys a run on the failing checks less those, and starts none when only excused checks fail. A push gives the PR a new head, on which nothing is excused, so its red CI starts a run as before.

Considered:
- excusing a check for every PR while main fails it, as the issue also asks: whether main fails it is a fact only a run on main gives, and a head's own excusal already stops the loop;
- matching a call to a check loosely (any mention, or a shard's base name): a call that names one check could excuse another, so `--check` takes only the exact name of a check the run is failing.
