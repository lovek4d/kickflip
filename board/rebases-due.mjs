// docs/adr/2026-11-06-0200-the-board-rebases-a-conflicting-pr-with-a-headless-run.md
// Which cards are due a rebase run.
import { routeRecord } from '../hub/routes.mjs';
import { beside } from './agent-kinds.mjs';

// For built items: the open work cards with an open PR, draft or ready, GitHub reads CONFLICTING, with no agent but those
// beside the work running on them and no hand-back waiting, each keyed on the PR's head and the base it conflicts with
// ({key: [conflict]} in sent are those a run was already started for). A card's PR in its own repo comes before one in
// another ([Each pull request state that needs someone has code or a wait](../docs/adr/2026-12-29-1400-each-pull-request-state-that-needs-someone-has-code-or-a-wait.md)),
// one at a time. The base is baseOf(key) in the card's own repo, its own or the board's (worktree.mjs builderRepo), and
// in another the branch the PR targets.
// → [{key, pr, repo?, baseRefName?, branch, base, conflict}], branch the PR's head branch, repo set for a PR in another
// repo, baseRefName the branch one in the card's own repo targets, which a run in a worktree for that PR alone rebases
// onto (rebase-run.mjs startRebase)
export function rebasesDue(items, sent, baseOf) {
  return items.filter((i) => i.kind === 'work' && i.lane !== 'done' && i.waitsOn !== 'checking' && !(i.agents || []).some((a) => a.started && !a.done && !beside(a))).flatMap((i) => {
    const conflicting = (i.prs || []).filter((v) => v.state === 'OPEN' && v.mergeable === 'CONFLICTING' && v.headRefOid);
    const own = (v) => v.repo === i.repo;
    return [...conflicting.filter(own), ...conflicting.filter((v) => !own(v))].map((v) => {
      const base = own(v) ? baseOf(i.key) : v.baseRefName;
      return { key: i.key, pr: v.number, ...(!own(v) ? { repo: v.repo } : v.baseRefName ? { baseRefName: v.baseRefName } : {}), branch: v.headRefName, base, conflict: `${v.headRefOid}@${base}` };
    }).filter((d) => !routeRecord(sent, i.key)?.includes(d.conflict)).slice(0, 1);
  });
}
