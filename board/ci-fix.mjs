// docs/adr/2026-11-19-1500-red-ci-on-a-cards-pr-launches-its-builder.md
// The board's fix run on a card whose open PR has red CI: which cards are due one, and the checks a verified run
// excused on the PR's head (docs/adr/2026-12-10-1037-a-check-excused-on-a-head-starts-no-fix-run.md).
import { routeRecord } from '../hub/routes.mjs';

// For built items: the open work cards whose open PR has red CI and no builder on it (a card reading Fix the failing CI
// in In Review), not blocked and with no reply of the owner's unanswered, each keyed on the PR's head and its failing
// checks ({key: fix} in sent is the run already started for it, so a head is fixed once). The checks a verified fix run
// excused on that head (redCI.excused) are left out of the key, and a PR failing only those gets no run. Nor does one
// whose last run pushed nothing, until its base moves (redCI.held).
// → [{key, pr, branch, failing, fix, ran: the item's ci_ran once the run starts}]
const fixOf = ({ head, failing }) => `${head ?? ''}:${failing.join(',')}`;
export function fixesDue(items, sent) {
  return items.filter((i) => i.kind === 'work' && i.redCI && !i.redCI.held && !i.blocked && i.lane !== 'done').flatMap((i) => {
    const { pr, head, branch, base, excused } = i.redCI;
    const failing = i.redCI.failing.filter((c) => !excused.includes(c));
    if (i.redCI.failing.length && !failing.length) return [];
    const fix = fixOf({ head, failing });
    return routeRecord(sent, i.key) === fix ? [] : [{ key: i.key, pr, branch, failing, fix, ran: { head, base } }];
  });
}

// A ready PR's red CI on a card: its Next, and ci, the card's redCI but for the PR's number: the PR's head, branch, base's
// tip and failing checks, the checks excused on its head (excuseChecks below), and whether its last fix run holds the
// next (held): the PR's head and its base's tip are still those the run started on (item.ci_ran), so the run pushed
// nothing (docs/adr/2026-12-22-0025-a-fix-run-that-pushed-nothing-holds-the-next-until-the-base-moves.md). No fix run
// starts on a held PR or one failing only excused checks, so its Next says which, for the owner to read (info), the
// excused checks first (docs/adr/2026-12-10-1900-a-pr-failing-only-excused-checks-reads-them-in-blue.md).
// → {ci, next, info}
export function redOf(item, pr) {
  const head = pr.headRefOid || null;
  const base = pr.baseTip || null;
  const excused = item.ci_excused && item.ci_excused.head === head ? item.ci_excused.checks : [];
  const held = base !== null && item.ci_ran?.head === head && item.ci_ran.base === base;
  const failing = [...new Set(pr.failing || [])].sort();
  const names = failing.join(', ');
  const wait = failing.length > 0 && failing.every((c) => excused.includes(c)) ? `CI fails only on checks this change didn't cause: ${names}`
    : held ? `CI still fails after a fix run that changed nothing: ${names}; the next waits for ${pr.baseRefName} to move` : null;
  return { ci: { head, branch: pr.headRefName || null, base, failing, excused, held }, info: wait !== null, next: wait ?? 'Fix the failing CI' };
}

// Whether a card's draft PR p ({repo, gh}, gh GitHub's state) gone red takes a fix run as a ready one does, on a board
// that doesn't skip drafts: one in the card's own repo, repo, but for a red no run starts on (redOf's info), which leaves
// the draft to the owner's Ready
// ([Each pull request state that needs someone has code or a wait](../docs/adr/2026-12-29-1400-each-pull-request-state-that-needs-someone-has-code-or-a-wait.md)).
export const fixesDraft = (item, p, repo) => Boolean(p?.gh?.isDraft) && p.repo === repo && !redOf(item, p.gh).info;

// When the orchestrator verifies a card's fix run (item.fix_run {fix: '<head>:<checks>', failing}, runs.mjs startFix), the
// run's failing checks its calls store as not caused by the change (judgment-calls.mjs recordCall) join item.ci_excused
// {head, checks}, which starts over on another head. → whether item changed
export function excuseChecks(item, calls) {
  if (!item.fix_run) return false;
  const { fix, failing } = item.fix_run;
  const head = fix.slice(0, fix.indexOf(':'));
  const checks = failing.filter((c) => calls.some((x) => x.checks?.includes(c)));
  if (!checks.length) return false;
  const kept = item.ci_excused?.head === head ? item.ci_excused.checks : [];
  item.ci_excused = { head, checks: [...new Set([...kept, ...checks])].sort() };
  return true;
}
