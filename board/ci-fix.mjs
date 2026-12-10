// docs/adr/2026-11-19-1500-red-ci-on-a-cards-pr-launches-its-builder.md
// The board's fix run on a card whose open PR has red CI: which cards are due one, and the checks a verified run
// excused on the PR's head (docs/adr/2026-12-10-1037-a-check-excused-on-a-head-starts-no-fix-run.md).
import { routeRecord } from '../hub/routes.mjs';

// For built items: the open work cards whose open PR has red CI and no builder on it (a card reading Fix the failing CI
// in In Review), not blocked and with no reply of the owner's unanswered, each keyed on the PR's head and its failing
// checks ({key: fix} in sent is the run already started for it, so a head is fixed once). The checks a verified fix run
// excused on that head (redCI.excused) are left out of the key, and a PR failing only those gets no run.
// → [{key, pr, branch, failing, fix}]
const fixOf = ({ head, failing }) => `${head ?? ''}:${failing.join(',')}`;
export function fixesDue(items, sent) {
  return items.filter((i) => i.kind === 'work' && i.redCI && !i.blocked && i.lane !== 'done').flatMap((i) => {
    const failing = [...new Set(i.redCI.failing)].filter((c) => !i.redCI.excused.includes(c));
    if (i.redCI.failing.length && !failing.length) return [];
    const fix = fixOf({ head: i.redCI.head, failing });
    return routeRecord(sent, i.key) === fix ? [] : [{ key: i.key, pr: i.redCI.pr, branch: i.redCI.branch, failing, fix }];
  });
}

// A ready PR's red CI on a card: the checks excused on its head (excuseChecks below), and its Next. A PR failing only
// those reads them, for the owner to read (info), since no fix run starts for them
// (docs/adr/2026-12-10-1900-a-pr-failing-only-excused-checks-reads-them-in-blue.md). → {excused, next, info}
export function redOf(item, pr) {
  const excused = item.ci_excused && item.ci_excused.head === pr.headRefOid ? item.ci_excused.checks : [];
  const failing = [...new Set(pr.failing || [])].sort();
  const info = failing.length > 0 && failing.every((c) => excused.includes(c));
  return { excused, info, next: info ? `CI fails only on checks this change didn't cause: ${failing.join(', ')}` : 'Fix the failing CI' };
}

// The fix brief's call for a failure the change didn't cause (headless.mjs builderBrief).
const NOT_CAUSED = 'Not caused by this change: ';

// When the orchestrator verifies calls [{text}] on a card's fix run (item.fix_run {fix: '<head>:<checks>', failing},
// runs.mjs startFix), the run's failing checks a call names as not caused join item.ci_excused {head, checks}, which
// starts over on another head. → whether item changed
export function excuseChecks(item, calls) {
  if (!item.fix_run) return false;
  const { fix, failing } = item.fix_run;
  const head = fix.slice(0, fix.indexOf(':'));
  const named = calls.map((c) => c.text).filter((t) => t.startsWith(NOT_CAUSED)).map((t) => t.slice(NOT_CAUSED.length));
  const checks = failing.filter((c) => named.some((n) => n === c || n.startsWith(`${c},`)));
  if (!checks.length) return false;
  const kept = item.ci_excused?.head === head ? item.ci_excused.checks : [];
  item.ci_excused = { head, checks: [...new Set([...kept, ...checks])].sort() };
  return true;
}
