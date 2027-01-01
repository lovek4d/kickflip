# A PR's body keeps every heading of the repo's template

Status: accepted (#1708, 1/1). Amends [a builder writes its PR's body by the repo's PR guide](2026-11-24-0300-a-builder-writes-its-prs-body-by-the-repos-pr-guide.md): where the guide is the repo's PR template, its headings are checked.

## Context

A builder's brief named the repo's PR guide, and nothing checked the body against it: `--body-file` took any body that wasn't empty.

The owner (12/31): "check that every heading is there, with no separate check for screenshots".

## Decision

**`--body-file` is refused lacking a `## ` heading of the repo's PR template**, on `builder done` and `builder verified`. The refusal names each missing heading and the template's path. Nothing is kept or sent to GitHub until the body passes, and a body that passes goes on unchanged.

**The main build's `builder done` with no `--body-file` is refused** where that template has a `## ` heading, since the new PR's body would be `--text` alone. It passes while the task has an open PR or a body is kept for it, and with `--next`, on a helper's done and on a fix or rebase run. `builder verified` asks for none. The builder's brief says the body is needed.

- A heading matches whole, letter case and outer spaces aside. Headings in an HTML comment or a code fence count for neither the template nor the body. The body may hold more.
- Only where the template is the guide ([a builder's PR guide is read per AGENTS.md item](2026-12-10-0930-a-builders-pr-guide-is-read-per-agents-md-item.md)): a doc AGENTS.md names for describing PRs has no headings to check.
- Only on a board that opens PRs. Elsewhere the body is the landed commit's detail.
- No flag for screenshots and no rule for UI files: a template that wants screenshots has a heading for them.

This compares the command's own input with a file in the repo. It reads no state or next step out of free text, so [workflow logic reads stored fields, never free text](2026-12-15-1538-workflow-logic-reads-stored-fields-never-free-text.md) holds.
