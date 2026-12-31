// docs/adr/2026-11-19-1500-red-ci-on-a-cards-pr-launches-its-builder.md
// The board's fix run on a card with an open PR whose CI is red: which PR is due one, and the checks a verified run
// excused on a PR's head (docs/adr/2026-12-10-1037-a-check-excused-on-a-head-starts-no-fix-run.md). What a card keeps of
// its fix runs is by the head each ran on, so one PR's run says nothing of another's
// ([A run on any other PR of a task works in a worktree of its own](../docs/adr/2026-12-30-2352-a-run-on-any-other-pr-of-a-task-works-in-a-worktree-of-its-own.md)).
import { routeRecord } from '../hub/routes.mjs';

const fixOf = ({ head, failing }) => `${head ?? ''}:${failing.join(',')}`;
// The head a fix, fixOf's, is for.
const headOf = (fix) => fix.slice(0, fix.indexOf(':'));

// For built items: the open work cards with a red PR waiting for a run (redCI, redsOf's, in its order), neither blocked
// nor held since an ask for Done (done-ask.mjs), each with the first of them a run can work on. One is keyed on its head and its failing checks (sent, fixes.json, has the
// runs already started, so a head is fixed once). The checks a verified fix run excused on that head (excused) are left
// out of the key, and a PR failing only those gets no run. Nor does one whose last run pushed nothing, until its base
// moves (held).
// → [{key, pr, repo?, baseRefName?, branch, failing, fix, ran: what ranOn records once the run starts}], repo set for a
// PR in another repo than the board's, baseRefName the branch the PR targets
export function fixesDue(items, sent) {
  return items.filter((i) => i.kind === 'work' && !i.blocked && !i.doneAsked && i.lane !== 'done').flatMap((i) => (i.redCI ?? []).flatMap((red) => {
    const { pr, repo, baseRefName, head, branch, base, excused } = red;
    const failing = red.failing.filter((c) => !excused.includes(c));
    if (red.held || red.failing.length && !failing.length) return [];
    const fix = fixOf({ head, failing });
    return routeRecord(sent, i.key)?.[headOf(fix)] === fix ? []
      : [{ key: i.key, pr, ...(repo ? { repo } : {}), ...(baseRefName ? { baseRefName } : {}), branch, failing, fix, ran: { head, base } }];
  }).slice(0, 1));
}

// A card's entry of fixes.json, {<head>: fix}, once a run for fix has started.
export const withFix = (entry, fix) => ({ ...entry, [headOf(fix)]: fix });

// Records on a card's item the PR head and its base's tip a fix run started on, ci_ran {<head>: <base's tip>}; a base
// the hub hasn't read is none.
export function ranOn(item, { head, base }) {
  const { [`${head}`]: _, ...others } = item.ci_ran ?? {};
  item.ci_ran = base ? { ...others, [`${head}`]: base } : others;
}

// A card's red CI on its PR p ({repo, number, gh}, gh GitHub's state), repo the board's: its Next, and ci, the PR's number,
// its repo when it is in another, the branch it targets, its head, branch, base's tip and failing checks, the checks
// excused on its head (excuseChecks below), and whether its last fix run holds the next (held): the PR's head and its
// base's tip are still those the run started on (ranOn), so the run pushed nothing
// (docs/adr/2026-12-22-0025-a-fix-run-that-pushed-nothing-holds-the-next-until-the-base-moves.md). No fix run starts on a
// held PR or one failing only excused checks, so its Next says which, for the owner to read (info), the excused checks
// first (docs/adr/2026-12-10-1900-a-pr-failing-only-excused-checks-reads-them-in-blue.md).
// → {ci, next, info}
function redOf(item, p, repo) {
  const pr = p.gh;
  const head = pr.headRefOid || null;
  const base = pr.baseTip || null;
  const excused = item.ci_excused?.[head] ?? [];
  const held = base !== null && item.ci_ran?.[head] === base;
  const failing = [...new Set(pr.failing || [])].sort();
  const names = failing.join(', ');
  const wait = failing.length > 0 && failing.every((c) => excused.includes(c)) ? `CI fails only on checks this change didn't cause: ${names}`
    : held ? `CI still fails after a fix run that changed nothing: ${names}; the next waits for ${pr.baseRefName} to move` : null;
  return { ci: { pr: p.number, ...(p.repo === repo ? {} : { repo: p.repo }), baseRefName: pr.baseRefName, head, branch: pr.headRefName || null, base, failing, excused, held }, info: wait !== null, next: wait ?? 'Fix the failing CI' };
}

// Whether a card's draft PR p (redOf's) gone red takes a fix run as a ready one does, on a board that doesn't skip
// drafts: it does but for a red no run starts on (redOf's info), which leaves the draft to the owner's Ready
// ([Each pull request state that needs someone has code or a wait](../docs/adr/2026-12-29-1400-each-pull-request-state-that-needs-someone-has-code-or-a-wait.md)).
export const fixesDraft = (item, p) => Boolean(p?.gh?.isDraft) && !redOf(item, p).info;

// A card's red PRs a fix run is for, of prs, the one at least, which decides its lane, first: the drafts too when the
// board skips the draft (skipDraft), else those fixesDraft takes. → {reds: their ci, red: the redOf the card's Next
// says, the first a run can work on, else the first}
export function redsOf(item, prs, least, repo, skipDraft) {
  const reds = [prs[least], ...prs.filter((_, n) => n !== least)]
    .filter((p) => p?.gh?.state === 'OPEN' && p.gh.checks?.state === 'fail' && (skipDraft || !p.gh.isDraft || fixesDraft(item, p)))
    .map((p) => redOf(item, p, repo));
  return { reds: reds.map((r) => r.ci), red: reds.find((r) => !r.info) ?? reds[0] ?? null };
}

// When the orchestrator verifies a card's fix run (item.fix_run {fix, failing}, fix-run.mjs startFix), the run's failing
// checks its calls store as not caused by the change (judgment-calls.mjs recordCall) join those excused on the head it
// ran on, item.ci_excused {<head>: checks}. → whether item changed
export function excuseChecks(item, calls) {
  if (!item.fix_run) return false;
  const { fix, failing } = item.fix_run;
  const head = headOf(fix);
  const checks = failing.filter((c) => calls.some((x) => x.checks?.includes(c)));
  if (!checks.length) return false;
  item.ci_excused = { ...item.ci_excused, [head]: [...new Set([...(item.ci_excused?.[head] ?? []), ...checks])].sort() };
  return true;
}
