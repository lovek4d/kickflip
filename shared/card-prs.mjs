// A card's PRs, each in its own repo (docs/adr/2026-11-03-1904-a-card-holds-several-prs-across-repos.md). A wave entry stores
// prs: [{repo?: "owner/name", number, merged_at?, head?, ready_at?, gh_since?}] in the order they were added, an entry without repo being
// in the board's repo, merged_at the PR's merge mark once the board saw it merge
// (docs/adr/2026-11-07-1400-a-card-stores-its-lane-and-facts-replace-statuses.md), head the commit it merged at, ready_at when the owner's Ready tap
// took it out of draft (board/ready-tap.mjs), and gh_since the time of the newest of its comments the hub wrote on the
// card (hub/github.mjs recordOnCard). Every reader goes through cardPRs, and item set --pr writes the list.

const REF = /^(?:([\w.-]+\/[\w.-]+)#)?([1-9]\d*)$/;

// The stored list.
export const storedPRs = (item) => item?.prs || [];

// A wave entry → [{repo, number, merged_at?, ready_at?, gh_since?, kept?}], kept being an archived PR's last badges (board/cards.mjs
// keptPRs). boardRepo is the board's GitHub repo or its wave's repo, which a PR stored without one is in; with no board
// repo that PR has no repo to read, so it is left out. One of the card's stack (stackedOf) has its place, stacked.
export const cardPRs = (item, boardRepo) => storedPRs(item).map((p) => ({ repo: p.repo || boardRepo, number: p.number, ...(p.merged_at ? { merged_at: p.merged_at } : {}), ...(p.ready_at ? { ready_at: p.ready_at } : {}), ...(p.gh_since ? { gh_since: p.gh_since } : {}), ...(p.kept ? { kept: p.kept } : {}), ...stackedOf(item, p, boardRepo) })).filter((p) => p.repo);

// [A big build becomes a stack of PRs after it's built](../docs/adr/2026-12-31-2130-a-big-build-becomes-a-stack-of-prs-after-its-built.md)
// The place of PR p in the card's stored stack, in the board's repo: {n, of, conflict? (board/stack-tend.mjs's), tapped?
// while the owner's Merge covers the whole stack}, else nothing.
function stackedOf(item, p, boardRepo) {
  const prs = item.stack?.prs ?? [];
  const n = p.repo && p.repo !== boardRepo ? -1 : prs.findIndex((q) => q.number === p.number);
  return n < 0 ? {} : { stacked: { n: n + 1, of: prs.length, ...(prs[n].conflict ? { conflict: prs[n].conflict } : {}), ...(item.stack.tap ? { tapped: true } : {}) } };
}

// Whether a and b are one PR; repo is the board's, which a PR without one is in.
const samePR = (a, b, repo) => a.number === b.number && (a.repo || repo || null) === (b.repo || repo || null);
// The stored list with each of ready [{repo?, number}] that the card holds marked ready at at, its ready_at.
export const markedReady = (item, ready, repo, at) => storedPRs(item).map((p) => (ready.some((q) => samePR(p, q, repo)) ? { ...p, ready_at: at } : p));
// The stored list with pr {repo, number} marked read to at, its gh_since.
export const markedRead = (item, pr, repo, at) => storedPRs(item).map((p) => (samePR(p, pr, repo) ? { ...p, gh_since: at } : p));
// The stored list with each of merged [{repo?, number, at?, head?}] that the card holds marked with its merge time,
// merged_at, and the commit it merged at, head.
export function markedMerged(item, merged, repo) {
  const now = new Date().toISOString();
  return storedPRs(item).map((p) => {
    const m = merged.find((q) => samePR(p, q, repo));
    return m && !p.merged_at ? { ...p, merged_at: m.at || now, ...(m.head ? { head: m.head } : {}) } : p;
  });
}
// The commits the card's merged PRs merged at, [{number, head}], which hold its landed work however GitHub merged it. One
// marked merged before the head was kept has none.
export const mergedHeads = (item) => storedPRs(item).filter((p) => p.merged_at && p.head).map(({ number, head }) => ({ number, head }));

// A card's PR's GitHub state as the board reads it, gh being the hub's read or null: one the board marked merged
// (merged_at) reads merged while the hub's read still says open, so a card whose PRs have all merged waits on no merge.
// One the owner's tap marked ready (ready_at) reads out of draft, its merge state unknown, while the hub's read is from
// before the tap. GitHub steps updatedAt at each change, so a PR turned back into a draft since reads as one.
export function ghOf(p, gh) {
  if (!gh) return null;
  if (p.merged_at && gh.state !== 'MERGED') return { ...gh, state: 'MERGED', mergedAt: gh.mergedAt || p.merged_at };
  if (p.ready_at && gh.isDraft && Date.parse(gh.updatedAt) < Date.parse(p.ready_at)) return { ...gh, isDraft: false, mergeStateStatus: 'UNKNOWN' };
  return gh;
}

// docs/adr/2026-11-28-2157-each-pr-comment-waits-until-answered-or-skipped.md: the PR comments waiting on a card for
// a reply, oldest first, as the hub's poll queued them: [{id, kind: issue_comment | review | review_comment, repo, pr, at,
// who, words, url, in_reply_to?, bot?}].
export const prComments = (item) => (Array.isArray(item?.pr_comments) ? item.pr_comments : []);

// Whether the wave entry has a PR at all, whatever its repo.
export const hasPR = (item) => storedPRs(item).length > 0;

export const prKeyOf = ({ repo, number }) => `${repo}#${number}`;
export const prURL = ({ repo, number }) => `https://github.com/${repo}/pull/${number}`;
// How a refusal names the card's PRs: #n in the board's repo, owner/repo#n in another.
export const prNames = (prs, boardRepo) => prs.map((p) => (p.repo && p.repo !== boardRepo ? prKeyOf(p) : `#${p.number}`)).join(', ');
// docs/adr/2026-12-08-0800-the-boards-own-lines-and-commits-name-each-ref-in-full.md
// How a thread line names a card's PR: as its ref (shared/refs.mjs), in its own repo or else boardRepo's; one in no repo,
// on a board with none, as #n, the most it can say.
export const prRefOf = (p, boardRepo) => (p.repo || boardRepo ? { type: 'pr', project: p.repo || boardRepo, id: p.number } : `#${p.number}`);

// item set --pr's value, owner/repo#n or a bare n in the board's repo → the stored {repo?, number}, or null.
export function parsePRRef(value) {
  const m = REF.exec(String(value).trim());
  return m ? { ...(m[1] ? { repo: m[1] } : {}), number: Number(m[2]) } : null;
}

const FINISHED = ['MERGED', 'CLOSED'];
const failing = (s) => s.checks?.state === 'fail' || Boolean(s.failing?.length);
// How far a PR is from merging, by its GitHub state ({state, isDraft, reviewDecision, checks?.state | failing}): not
// read yet, draft, failing CI, waiting on review, approved, then merged or closed.
function readiness(s) {
  if (!s?.state) return 0;
  if (FINISHED.includes(s.state)) return 5;
  if (s.isDraft) return 1;
  if (failing(s)) return 2;
  return s.reviewDecision === 'APPROVED' ? 4 : 3;
}

// The GitHub states of a card's PRs, in its order (null for one not read) → the index of the one that decides the
// card's lane and Next: the least ready, the first of a tie. Once every PR has merged or closed, a merged one, so the
// card reads merged when at least one merged. prs are those PRs (cardPRs): one of a stack counts in its turn (inTurn).
export function leastReady(states, prs = []) {
  if (!states.length) return -1;
  const turn = inTurn(states.map((s, i) => ({ stacked: prs[i]?.stacked, state: s?.state, i }))).map(({ i }) => i);
  const ranks = states.map((s, i) => (turn.includes(i) ? readiness(s) : 6));
  if (ranks.every((r) => r === 5)) return Math.max(0, states.findIndex((s) => s.state === 'MERGED'));
  return ranks.indexOf(Math.min(...ranks));
}

// prs, each with its GitHub state, without those of a stack over its lowest open one: a stack merges from the bottom up,
// so they wait for it.
/** @type {<T>(prs: T[]) => T[]} */
export function inTurn(prs) {
  const waits = (/** @type {any} */ p) => p.stacked && !FINISHED.includes(p.state);
  const lowest = prs.filter(waits).sort((/** @type {any} */ a, /** @type {any} */ b) => a.stacked.n - b.stacked.n)[0];
  return prs.filter((p) => !waits(p) || p === lowest);
}

// Whether the card's stack is being opened, its PRs not all on the card yet (board/stack-open.mjs openStack).
export const stackOpening = (item) => Boolean(item.pr_split?.top) && !(item.stack && item.stack.prs.every((p) => storedPRs(item).some((q) => q.number === p.number)));

// The PR whose change the stack's base lacks though all of prs ended, or null: prs are the card's PRs as GitHub has them,
// [{number, state, mergedAt, baseRefName}]. Each PR of a stack holds those under it, so the base has them all once the last
// to merge merged there, and not when someone merged that one by hand into the branch under it.
export function missedBy(item, prs) {
  const merged = prs.filter((p) => p.state === 'MERGED' && item.stack?.prs.some((q) => q.number === p.number));
  const last = merged.sort((a, b) => String(a.mergedAt).localeCompare(String(b.mergedAt))).at(-1);
  return last?.baseRefName && last.baseRefName !== item.stack.base ? last : null;
}

// Whether the card's PRs are done: every one merged or closed, at least one merged.
export const allLanded = (states) => states.length > 0 && states.every((s) => FINISHED.includes(s?.state)) && states.some((s) => s.state === 'MERGED');
