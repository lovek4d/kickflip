// What a builder's brief (agent-briefs.mjs) says its PR's body is written by.
import fs from 'node:fs';
import path from 'node:path';

// docs/adr/2026-11-24-0300-a-builder-writes-its-prs-body-by-the-repos-pr-guide.md
// docs/adr/2026-12-10-0930-a-builders-pr-guide-is-read-per-agents-md-item.md
// docs/adr/2026-12-10-1400-a-builder-gets-no-kickflip-pr-format.md
// The guide a builder writes its PR's body by, from its worktree: a doc (a link or a backticked path to a .md file there)
// that an AGENTS.md item about describing a PR names, else .github's PR template, else a doc an item about PRs names,
// else none. An item is a list item or a paragraph, its wrapped lines included.
function guidePath(worktree) {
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
  return [...items.filter(describing).flatMap(docs), '.github/PULL_REQUEST_TEMPLATE.md', '.github/pull_request_template.md',
    ...items.filter((item) => !describing(item)).flatMap(docs)].find((rel) => fs.existsSync(path.join(worktree, rel))) ?? null;
}
// With no guide to name, kickflip gives no format of its own: the repo's guidance rules, else the session's CLAUDE.md.
export function guideWords(worktree) {
  const guide = guidePath(worktree);
  return guide ? `the repo's PR guide, ${guide}, in the worktree: read it first` : "the repo's own guidance, and the session's CLAUDE.md where the repo has none";
}

// → the text of each `## ` heading of a markdown document, those in an HTML comment or a code fence aside. A comment
// opens only at a line's start: `<!--` further in can be the line's own words, and a heading ends that paragraph.
function headings(markdown) {
  const found = [];
  let fence = null;
  let comment = false;
  for (const line of markdown.split(/\r?\n/)) {
    if (comment) { comment = !line.includes('-->'); continue; }
    const [, mark, rest] = /^\s*(`{3,}|~{3,})(.*)$/.exec(line) ?? [];
    if (fence) {
      if (mark?.startsWith(fence) && !rest.trim()) fence = null;
    } else if (mark) {
      fence = mark;
    } else if (/^\s*<!--/.test(line)) {
      comment = !line.includes('-->');
    } else {
      const heading = /^\s*## (.*)$/.exec(line.replace(/<!--.*?-->/g, ''))?.[1].trim();
      if (heading) found.push(heading);
    }
  }
  return found;
}

// What the brief of a build that opens its PR adds where that template is the guide and holds headings.
export const bodyNeeded = (worktree) => (missingHeadings(worktree, '')
  ? ' A board with pull requests needs this body to open the PR, under every `## ` heading of that template.' : '');

// docs/adr/2027-01-01-1430-a-prs-body-keeps-every-heading-of-the-repos-template.md
// → {template, missing}: the headings of the repo's PR template that body lacks, where that template is the guide, else
// null.
export function missingHeadings(worktree, body) {
  const template = guidePath(worktree);
  if (!/^\.github\/pull_request_template\.md$/i.test(template ?? '')) return null;
  const held = new Set(headings(body).map((h) => h.toLowerCase()));
  const missing = headings(fs.readFileSync(path.join(worktree, template), 'utf8')).filter((h) => !held.has(h.toLowerCase()));
  return missing.length ? { template, missing } : null;
}
