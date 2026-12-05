# Triage tags a new task only with a live tag that obviously fits

The owner asked (task #1428) for the orchestrator to relate and tag tasks on its own: "if there is something that
obviously applies, apply it … we're not trying to tag everything, just things that obviously fit an existing tag the
user made". The first ask was for a setting, on by default; the grill dropped it: "just always auto relate and tag
actually, dont offer a setting".

- **No setting.** The orchestrator always relates and tags at triage.
- **At triage only**, as relating is: a New task's intake wait lists the board's live tags beside its likely related
  cards, most carried first, each with the titles of a few cards that carry it, which show what the tag means, and says
  most tasks get none (`domain.mjs liveTags`, `tagsLine`). Nothing sweeps existing cards, so a tag the owner takes off
  stays off. A board with no live tag says nothing.
- **`item triage --tag` and `item add --tag` take only live tags** ([board-only tags](2026-11-22-0200-a-card-carries-board-only-tags.md)):
  one a card on the board carries that isn't [archived](2026-11-22-1200-an-archived-tag-greys-out-and-leaves-the-picker.md),
  matched whatever its case and spelled as the board has it (`cards.mjs liveTagsNamed`). Neither makes a tag; any other
  name is refused before anything is written. `item set --tag` still makes one, for the owner's word. `item add --ask`
  takes no `--tag`: its task is tagged at its triage.
- **A Tagged line the orchestrator wrote ends "· Orchestrator" before its time** (`domain.mjs commandLine`), so the
  owner can tell it from their own and take the tag off. It reads the line's `who`, so a Tagged line from
  `item set --tag` reads the same. An Untagged line names nobody.
- **Not in SKILL.md**, whose [word count is capped](../../bin/skill-size.test.mjs): the intake wait's next line and
  `--help` carry the rule.
