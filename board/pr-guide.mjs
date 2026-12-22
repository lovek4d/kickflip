// What a builder's brief (agent-briefs.mjs) says its PR's body is written by.
import fs from 'node:fs';
import path from 'node:path';

// docs/adr/2026-11-24-0300-a-builder-writes-its-prs-body-by-the-repos-pr-guide.md
// docs/adr/2026-12-10-0930-a-builders-pr-guide-is-read-per-agents-md-item.md
// docs/adr/2026-12-10-1400-a-builder-gets-no-kickflip-pr-format.md
// The guide a builder writes its PR's body by, from its worktree: a doc (a link or a backticked path to a .md file there)
// that an AGENTS.md item about describing a PR names, else .github's PR template, else a doc an item about PRs names,
// else none. An item is a list item or a paragraph, its wrapped lines included.
function prGuide(worktree) {
  if (!worktree) return null;
  let agents = '';
  try { agents = fs.readFileSync(path.join(worktree, 'AGENTS.md'), 'utf8'); } catch {}
  // A blank line, a heading or a list marker starts an item; any other line continues the one before.
  const items = agents.split('\n').reduce((all, l) => {
    if (!l.trim() || /^\s*(#|[-*+]\s|\d+[.)]\s)/.test(l) || !all.length) all.push(l);
    else all[all.length - 1] += `\n${l}`;
    return all;
  }, []).filter((item) => /\b(PRs?|pull requests?)\b/i.test(item));
  const docs = (item) => [...item.matchAll(/\]\(([^)\s#]+\.md)\)|`([^`\s]+\.md)`/g)].map((m) => path.normalize(m[1] ?? m[2]));
  const describing = (item) => /\b(descri(be|bes|bing|ption|ptions)|body|bodies)\b/i.test(item);
  const guide = [...items.filter(describing).flatMap(docs), '.github/PULL_REQUEST_TEMPLATE.md', '.github/pull_request_template.md',
    ...items.filter((item) => !describing(item)).flatMap(docs)].find((rel) => fs.existsSync(path.join(worktree, rel)));
  return guide ? `the repo's PR guide, ${guide}, in the worktree: read it first` : null;
}
// With no guide to name, kickflip gives no format of its own: the repo's guidance rules, else the session's CLAUDE.md.
export const guideWords = (worktree) => prGuide(worktree) ?? "the repo's own guidance, and the session's CLAUDE.md where the repo has none";
