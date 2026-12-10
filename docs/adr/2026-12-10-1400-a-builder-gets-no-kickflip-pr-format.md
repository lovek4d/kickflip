# A builder gets no kickflip PR format

Status: accepted (#1469, 12/10). Amends [a builder writes its PR's body by the repo's PR guide](2026-11-24-0300-a-builder-writes-its-prs-body-by-the-repos-pr-guide.md) on a repo with no guide.

## Context

`builderBrief` (`board/headless.mjs`) named kickflip's own PR format (Summary, Verification, Known limits, Merge risk) whenever `prGuide` found no repo guide, and told every builder the merge squashes the body's Summary section. That put kickflip's format above the owner's own PR guidance in the session's CLAUDE.md, which a repo without a guide should fall back to.

## Decision

kickflip names no PR sections. `prGuide` finds the repo's guide as [a builder's PR guide is read per AGENTS.md item](2026-12-10-0930-a-builders-pr-guide-is-read-per-agents-md-item.md) says, else none. With none, or no worktree yet, the brief's body line says the body follows the repo's own guidance, and the session's CLAUDE.md where the repo has none. The brief no longer says the merge squashes a Summary section.

The mechanics stay: `--body-file`, draft PRs, `--text` and `--note` as the thread's closing line, and `squashBody`, which takes a body's Summary section when it has one and the whole body when it has none.

## Consequences

- A PR from a repo with no guide is shaped by the owner's CLAUDE.md, not by kickflip.
- A page change's PR no longer gets its screenshot line from the brief; it comes from the repo's or CLAUDE.md's guidance, if either asks.
