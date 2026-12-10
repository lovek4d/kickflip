# A builder's PR guide is read per AGENTS.md item

Status: accepted (#1282, 12/10). Amends [a builder writes its PR's body by the repo's PR guide](2026-11-24-0300-a-builder-writes-its-prs-body-by-the-repos-pr-guide.md) on how the guide is found.

## Context

`prGuide` (`board/headless.mjs`) read `AGENTS.md` line by line and took the first `.md` doc on a line naming PRs or pull requests. A list item that wraps its link onto a second line lost it, and a later item that only mentions pull requests (a code-review doc) won instead, ahead of `.github`'s PR template.

## Decision

`AGENTS.md` is read in items: a list item or a paragraph, its wrapped lines included. A blank line, a heading or a list marker starts an item. Of the items naming PRs or pull requests, the guide is the first doc that exists from:

1. an item about describing a PR (it says describe, describing, description or body);
2. `.github/PULL_REQUEST_TEMPLATE.md`, then `.github/pull_request_template.md`;
3. any other item about PRs;

else kickflip's default.

## Consequences

- A repo whose description item wraps its link gets that doc, not a review doc that mentions pull requests.
- An item that only mentions PRs no longer beats the PR template.
