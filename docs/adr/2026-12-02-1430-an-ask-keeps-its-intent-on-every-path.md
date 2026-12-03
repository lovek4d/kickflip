# An ask keeps its intent on every path

Status: accepted (#1343, 12/02).

An ask sent with a request (Prototype, Grill, Visual or Review) owed that brief only when the board's server took the
event. One written while the board was down lost it, as did one moved to another board. A new board's onboarding tasks
were written straight into its item file as grilling, owing nothing, so nothing launched their grills and no wait showed
them.

- **Filing owes the brief.** `asks.mjs newAskCard`, which `fileAsk` and `fileAsks` share, owes the request's brief on the
  card with the ask's latest words and files, marked `tap`. An ask `fileAsks` closes as answered owes none.
- **`--request` sets it.** `item add <file> --ask … --request grill|prototype|visual|reviewer` and
  `kickflip handoff … --request` put it on the ask. `moveAsk` carries request and quick, as `passAsk` does.
- **Triage and a reply keep it.** The brief a person or an ask asked for (`tap`) stays owed whatever phase triage sets,
  and through the first reply. One the board owed by itself still goes, and `item set --phase discussing` drops both.
  This narrows [going discussing drops owed briefs](2026-11-12-0800-a-written-brief-wakes-the-board-and-going-discussing-drops-owed-briefs.md).
- **Onboarding files asks.** `boardFiles` writes an empty item file and an `ask` event per task, request grill, asked
  `{by: 'onboarding'}`, its text the title. The board's start files them and the orchestrator triages them. The template
  rides on the event as `notes`, which the card's notes file takes under its title; triage keeps it under Working notes.
  This replaces how [a new board starts with onboarding to-dos](2026-11-07-1000-a-new-board-starts-with-onboarding-to-dos.md)
  and [onboarding cards cover only what the repo lacks](2026-11-16-1100-onboarding-cards-cover-only-what-the-repo-lacks.md)
  write the cards; which tasks there are is unchanged.
- **Every path into grilling or prototyping owes a brief,** a grill handing on to its prototype too, so the `brief` wait
  opens.
- **limbo covers a planned card nothing carries.** A grilling or prototyping Todo card with no brief owed or written, no
  planner, no request and no open question waits as limbo, its next naming `item brief`. This widens
  [a card owing nobody](2026-11-15-1600-a-card-owing-nobody-or-with-the-owners-word-last-waits-on-the-orchestrator.md).
- **A boot migration, `grill-briefs`,** owes a grill brief on each grilling Todo card with no brief, no grill or prototype
  run and no open question.

Considered:
- keeping the owe in the server's event handler and repeating it at start: two places to agree;
- the template as the ask's text: its thread would open with pages the owner didn't write.
