# A release script reports its release's state

lovek4d/kickflip#1791. A repo that releases by its script alone, with no GitHub workflow on a tag push, left its release
card reading publishing for good: the hub's watch reads the tag's push runs, and none ever came. The owner: "kickflip
should define the release states, and each script decides how it gets there".

Amends [a repo's .kickflip/release replaces land's tag release](2026-11-16-0200-a-repos-kickflip-release-replaces-lands-tag-release.md)
and [a release card waits in In Review until its release is published](2026-11-18-0200-a-release-card-waits-in-in-review-until-its-release-is-published.md).

## Decision

- **Kickflip defines the states**: publishing, published and failed, and untagged where the land left the tag to the
  owner. A script reports one of the first three; untagged is the land's to write.
- **`<release> status <version> <commit>` reports the state.** It prints one JSON line, `{state, url?, failure?}`: url a
  web address to follow the release at, failure why it failed. It only reads; `ship` still does the release. The hub's
  release watch runs it on each check in place of reading GitHub and npm (board/release.mjs releaseStatus), with no
  shell and a 60-second limit, on a board with no GitHub repo too.
- **The board records that its script has it**: board.json `release_status`, set with
  `board.mjs settings set release-status on|off`, one setting whether the script is the repo's or kickflip's. It goes on
  once the script with `status` is on main or saved in kickflip, and off if the script loses it. Off, the default, the
  script is never run with `status`, and its release is read the old way, from the tag's push runs and npm.
- **A status that can't be read changes nothing.** A non-zero exit, or anything but that one line, leaves the card as it
  is and is said in the check's failed list, as a gh failure is. It doesn't fall back to GitHub.
- **The script runs as it is now**, from the checkout `ship` runs in (board/worktree.mjs builderRepo's lands), not as it
  was at the landed commit, so a card already waiting is freed by a later commit that adds `status`.
- **Run release script doesn't gate it**, as it doesn't gate `check`: neither releases anything. An untagged card stays
  untagged while its script says publishing with no url, the rule a tag with no run has.

## Considered

- **Counting a repo with no tag workflow as published once ship exited 0.** Kickflip would decide for each repo what
  published means; an app store's review or a slow registry has its own answer.
- **Running `status` to learn whether a script has it.** A script whose last branch is `ship` would ship on a verb it
  doesn't know, on every check, with Run release script off too. The exit code of a refusal differs from script to
  script, so it can't be told from a status that failed.
- **A comment line in the script declaring it.** That reads meaning out of a file's text to decide what runs next, which
  [workflow logic reads stored fields, never free text](2026-12-15-1538-workflow-logic-reads-stored-fields-never-free-text.md)
  rules out.
- **A flag on `script set`.** It writes only kickflip's copy, and most release scripts are the repo's.
