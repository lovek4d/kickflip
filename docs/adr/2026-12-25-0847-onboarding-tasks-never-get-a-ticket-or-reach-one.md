# Onboarding tasks never get a ticket or reach one

Amends [Tickets are made at ready](2026-11-10-1600-tickets-are-made-at-ready.md). A new board's first tasks are about setting up the board, yet each got a ticket as it went ready, and from then on Mirror Linear issues posted its thread there. The owner, 2026-12-25: "Keep onboarding tasks strictly internal only, even with linear mirroring on". The same holds for GitHub issues: internal means on the board alone.

- **No ticket.** A task whose stored `onboarding` is set gets none. Going ready makes none and the task goes ready all the same; `--ticket` and `--new-ticket` are refused, both at `assignTicket`, the one way a ticket is made or linked. With no ticket the mirror, the comments and the moves have nothing to act on.
- **A ticket made before this is left as it is.** Nothing is mirrored to it or heard from it, kickflip moves, reopens and comments it no more, and no commit names it (`trackedTicket`, `commitRefs`). Its badge still shows it.
- **A split's part takes its Parent's `onboarding`**, so it stays internal too. A follow-up is a task like any other.
- **"Add to repo"'s task is not an onboarding task** and keeps its ticket. A task that writes the glossary or the first ADR is one, and its commit still lands in the repo.
