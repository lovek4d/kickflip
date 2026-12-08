# Agents pass each PR, issue or ticket as a ref object

Status: accepted (#1498, 12/08); amended by [the board's own lines and commits name each ref in full](2026-12-08-0800-the-boards-own-lines-and-commits-name-each-ref-in-full.md), which gives titles `--ref` and the board's own lines and outside text the full form. Amends [outside text cites only external refs, and a subject ends with its ticket](2026-11-24-2100-outside-text-cites-only-external-refs-and-a-subject-ends-with-its-ticket.md), which named PRs and tickets in agents' words as written (`#12`, `owner/repo#12`) and read them back by parsing.

## Context

The owner (12/07): "orchestrator/agents should strictly have to give a org/repo + reference + type (pr or ticket) for each mention that will lead to a linkable reference. always show the full reference. internal tickets can be T-123 etc alone."

A bare `#12` in an agent's words links to the task's own repo, so another repo's ticket written bare linked wrong, and nothing in the words said whether 12 was a PR or an issue. The owner's answers on the parent task settled the form: a ref is an object, `{type, project, id}`, handed beside the words, and nothing is parsed from them. This is the first of three slices; the page's rendering of refs and the board's own lines and commits follow.

## Decision

**A ref is `{type, project, id}`** (`shared/refs.mjs`): type `pr`, `issue` or `linear`; project the GitHub `owner/repo` or the Linear team key; id the number. Its long form is `owner/repo#N` for a PR or an issue alike (as GitHub writes both) and `TEAM-N` for Linear; its URL opens `/pull/N` or `/issues/N`, or the Linear issue given the workspace.

**Every command that takes an agent's words takes `--ref`.** `thread`, `reply` (with its `--note` answers), `item notes`, `item set --text`, `item add` (`--text`, `--notes`, `--notes-from`, `--ask`), `item split` (one `--ref` set that its slices' notes files place between them, each slice's notes getting its own placeholders written as links), `slack task` (`--notes`, `--notes-from`), `item triage` (`--text`, `--summary`), `builder resume`, `question add` and the `--questions` file of `thread` and `reply` take a repeatable `--ref '<json>'`, and their MCP tools a `ref` list. The words hold `{ref1}`, `{ref2}` … in `--ref` order. The command refuses, before it writes anything:
- a `{refN}` with no Nth `--ref`, and a `--ref` no placeholder places;
- a PR or issue written bare, `#N`, `repo#N` or `owner/repo#N`, naming the `--ref` to pass and the placeholder to write. Fenced code and URLs are not searched; inline code is, since the page links in it.

Task keys (T-12) and Linear ids (ENG-123) stay as written. A comment brought in with `thread --via` is its author's words and takes no `--ref`.

**Where the refs go.** A thread line keeps its text with the placeholders and the refs beside it, `{text, refs: [...]}`; `item thread`, the Linear mirror, the push and the page's thread view write each placeholder out as its long form until the page renders refs itself. Words the board keeps as markdown files (a notes section, a triage summary, a reply to an event, which may post to Slack or Linear) get each placeholder written as a link, `[owner/repo#N](url)`, so the kind survives. A question's words, an ask's text and a builder's resumed words get the long form (a question's context and option details the link), since many readers take them as written.

**Outside text is unchanged.** A commit message, a PR body and a GitHub comment write `owner/repo#N` or `#N` in GitHub's own way; the outside-text rule's refusal of task keys stands. The Slack reply's check that it names only its own task's refs (`--allow-ref`) now reads refs the board wrote out, never a bare `#N` it has to guess the repo of.

## Consequences

- An agent's bare `#N` is refused on every command above; agents rewrite with `--ref`.
- Lines written before this keep their bare `#N` and today's link.
- A task's words naming another by its ticket now write its long form, `owner/repo#N`, so the board's finding of the tasks words name (cards.mjs `namedTasks`: the notes' auto-relate and item add's refusal of an unlinked task) reads a long form on the board's repo as that ticket's `#N`.
- Titles are not searched: a title is the card's name, which the rendering slice handles with the board's own lines.
- The page shows the long form for every ref until the rendering slice shows the board's own repo short.
