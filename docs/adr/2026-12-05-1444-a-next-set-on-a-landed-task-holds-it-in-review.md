# A Next set on a landed task holds it In Review

Amended by [every close goes through one place, which stores why](2026-12-25-2330-every-close-goes-through-one-place-which-stores-why.md): `owner_closed` is now the stored cause `tap`.

A card whose code landed went to Done with work still owed on it. Owner: "Maybe a convenient rule is any next remaining holds an in review out of done?" [An owner step](2026-11-04-0158-a-card-whose-code-landed-stays-in-review-while-an-owner-step-remains.md) already held such a card; a Next didn't. Asked what else should, the owner chose "Its Next line too".

- **A close clears the Next.** A Next is set all through a build ("waits on review"), so one from before the land can't mean something is left, or every card would be held. The move to Done drops it.
- **A Next set since the close holds.** `item set --next` on a landed or closed card, or `--next` passed with `--done`, shows the card In Review, waiting on the owner's Done with the Next as its words (`board/domain.mjs` `nextLeft`). It is read from `next_at` against `closed_at`, so a Done card keeping a Next from before this rule stays in Done. A card whose PRs all closed unmerged never landed and isn't held. A builder's hand-back on a card already in Done sets none ([A read finds an archived task where it lies](2026-12-25-1610-a-read-finds-an-archived-task-where-it-lies.md)).
- **What ends it.** The owner's Done or `--clear-next`. An orchestrator's `--done` again keeps it.
- **With an owner step.** The step's words come first. A passing [code check](2026-11-04-2308-an-owner-step-can-carry-a-code-check.md) ends the step alone, since it proves nothing about the Next. The owner's Done ends both.
- **The code has landed.** The Next doesn't reopen the card's ticket, and the cards it blocked stay free, as with a reopened card. An owner step, there from the close, still keeps both waiting.
- **The owner's Done is final.** It is kept on the card as `owner_closed` until a move out of Done, and `item set --next` is refused meanwhile: only the owner's Reopen takes their closed card back. [A Next set after a reopen](2026-11-07-1300-a-next-set-after-a-reopen-keeps-the-card-in-progress.md) behaves as before. A card the owner closed before this rule carries no mark.

A follow-up task filed from a card doesn't hold it.
