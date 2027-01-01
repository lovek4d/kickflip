// The hub's GitHub check, run on each of the hub's checks (schedule.mjs checkEvery;
// docs/adr/2026-11-04-0226-the-hub-checks-every-minute-while-youre-here-and-every-5-when-away.md).
// Its PRs are every open PR on any board's card, from the board registry, boards.mjs listBoards
// (docs/adr/2026-10-29-1639-one-board-registry-for-every-hub-feature.md). GraphQL queries of PR_BATCH read every PR,
// and one more the account's login, however many boards show a PR (pr-report.mjs fetchPRs), and each one's summary is kept by
// repo#pr in ~/.claude/kickflip/github-state.json, which the boards draw their badges from. A change wakes no session by
// itself: what needs the orchestrator opens a wait of its own
// ([A change on a pull request wakes the orchestrator only through its own wait](../docs/adr/2026-12-30-1645-a-change-on-a-pull-request-wakes-the-orchestrator-only-through-its-own-wait.md)).
// Each card gets its PR's new owner and reviewer comments and reviews as thread lines, each one needing a reply queued
// on the card until answered or skipped
// (docs/adr/2026-11-28-2157-each-pr-comment-waits-until-answered-or-skipped.md), and a card closes as merged once every PR on it has merged or closed,
// at least one merged (docs/adr/2026-11-02-2335-the-hubs-poll-records-merges-and-pr-comments-on-the-card.md,
// docs/adr/2026-11-03-1904-a-card-holds-several-prs-across-repos.md). A landed card waiting on an owner step runs the
// step's code check, closing when it passes (owner-checks.mjs), and a landed release card's tag run and npm are read
// until it publishes (release-watch.mjs), and each board repo's main has its push runs read, a failed one a fault on its
// boards (main-ci.mjs). Each board gets data/checked.json after a
// check that reached GitHub for every PR it shows, in the idle form when it shows none, and is told to redraw either way.
// The same query lists each board repo's open PRs, and one
// opened by hand on a card's branch is linked to the card (linkHandPRs,
// docs/adr/2026-11-05-1000-the-poll-links-a-pr-opened-by-hand-on-a-cards-branch.md). A board that pulls in issues also lists its
// repo's open issues there, and each that no task names is filed on it (tickets/issue-pull.mjs,
// docs/adr/2026-11-27-2345-a-board-pulls-in-open-github-issues-no-task-names.md). The query also reads each PR a card is
// blocked by, and one that merged or closed unblocks it (endDepPRs,
// docs/adr/2026-11-28-2300-blocked-by-names-another-boards-task-or-a-pr.md). A Linear board's issue comments are the
// hub's Linear comment poll's (tickets/linear-comments.mjs). The same query reads the issues of each repo a board's open
// task's issue or a subscribed session listens to, and each comment on them lands on its task or in the session's feed
// (tickets/github-comments.mjs, docs/adr/2026-12-09-0152-github-issues-join-the-ticket-feed.md). A PR out of draft has
// its reviewers' reviews requested on GitHub (review-requests.mjs), a stack of PRs is brought up to date, and a board
// with Auto merge on has its finished PRs merged (auto-merge.mjs).
import path from 'node:path';
import { authorName, checksPassed, fetchPRs, markReady, reportOf } from './pr-report.mjs';
import { namesKickflip } from './codeword.mjs';
import { saidIn } from './review-words.mjs';
import { githubStateFile, wavesDir, listBoards, eachBoard, prKey, readState, saveJSON } from './boards.mjs';
import { sureRead } from '../shared/sure-read.mjs';
import { limitedUntil } from '../shared/gh.mjs';
import { appendMessage, appendRecord, appendStatus, setItem, shownCard, prsInputs } from '../board/cards.mjs';
import { closeCard, waitForDone } from '../board/close.mjs';
import { mergedBefore } from '../board/close-cause.mjs';
import { endOutsideDep } from '../board/outside-deps.mjs';
import { markPRRead, queuePRComment } from '../board/pr-comments.mjs';
import { replaceJSON, tellBoard } from '../board/files.mjs';
import { blockWordsOf } from '../board/domain.mjs';
import { clearRecommends } from '../board/recommend.mjs';
import { boardBranch } from '../board/worktree.mjs';
import { followPRs } from '../tickets/tickets.mjs';
import { storedTickets } from '../board/settings.mjs';
import { allLanded, cardPRs, leastReady, missedBy, prRefOf, stackOpening } from '../shared/card-prs.mjs';

const PR_ENDED = ['MERGED', 'CLOSED'];
import { runOwnerChecks } from './owner-checks.mjs';
import { runReleaseWatch } from './release-watch.mjs';
import { runMainCI } from './main-ci.mjs';
import { requestReviews } from './review-requests.mjs';
import { autoMerge, seenAs, stackTurn } from './auto-merge.mjs';
import { runTicketRetries } from './ticket-retry.mjs';
import { closeGone, linearReader, listedRepo, pullIssues } from '../tickets/issue-pull.mjs';
import { mirrorRelations } from '../tickets/linear-relations.mjs';
import { githubHearings, hearIssueFeeds, issueFeeds, sendIssueReplies } from '../tickets/github-comments.mjs';

const known = (v) => (v && v !== 'UNKNOWN' ? v : null);

// The PR report → what github-state.json keeps of the PR.
export function summarize(out) {
  return {
    state: out.state || null, isDraft: Boolean(out.isDraft), reviewDecision: out.reviewDecision || null,
    mergeable: out.mergeable || null, mergeStateStatus: out.mergeStateStatus || null, head: out.head || null,
    failing: [...new Set(out.failing || [])].sort(), pending: Number(out.pending) || 0,
    // For the PR's Slack link and its reactions (board/slack-store.mjs reviewDue)
    title: out.title ?? null, additions: out.additions ?? null, deletions: out.deletions ?? null, files: out.files ?? null,
    approved: Boolean(out.approved),
    // What a board's badges draw, which boards read from here (board/snapshot.mjs readSnapshot,
    // docs/adr/2026-11-09-1556-boards-read-pr-state-from-the-hubs-check.md)
    url: out.url ?? null, mergedAt: out.mergedAt ?? null, headRefName: out.headRefName ?? null, headRefOid: out.headRefOid ?? null,
    // The base branch and its newest commit, which a board's fix runs wait on (board/ci-fix.mjs redOf)
    baseRefName: out.baseRefName ?? null, baseTip: out.baseTip ?? null,
    updatedAt: out.updatedAt ?? null, checks: out.checks ?? null, reviews: out.reviews ?? {},
  };
}

// What to keep of a PR: next, with the last known mergeability over an UNKNOWN, which GitHub answers while it computes it.
export function carry(prev, next) {
  const kept = { ...next };
  for (const k of ['mergeable', 'mergeStateStatus']) if (!known(next[k]) && known(prev?.[k])) kept[k] = prev[k];
  return kept;
}

// The shape of data/checked.json; board/board-checks.mjs checksOf reads it. every null is the idle form.
const writeChecked = (dir, every) => replaceJSON(path.join(dir, 'data', 'checked.json'), { at: new Date().toISOString(), every, ...(every ? {} : { idle: true }) });

// One check. every: the most minutes until the next check, for checked.json. manifest: the hub's manifest.
// → {at, watched, failed: [message], checked: [route], unread (below), merged: [route],
// tickets: {moved, failed} of the ticket layer's PR poll (tickets/tickets.mjs followPRs), rate: GitHub's {remaining, resetAt} after the query, null when no PR made one}. merged names each board where this check recorded a card merged, for the hub to refresh its Main
// (docs/adr/2026-11-03-1619-a-merge-refreshes-its-boards-main-at-once.md).
// watched counts distinct PRs; github-state.json's lastCheck also names the boards the check reached, and each PR
// GitHub didn't answer with its reason (unanswered: {repo#pr: reason}), for boards.mjs linksOf.
export async function checkGitHub({ every, manifest }) {
  const at = new Date().toISOString();
  const state = readState(githubStateFile(), { prs: {} });
  state.prs ||= {};
  state.threaded ||= {};
  // A key nothing reads, which the file of an older hub still holds.
  delete state.acknowledged;
  // A board read without its tasks has no PRs, and the check forgets what it wrote on the tasks of a PR no board has.
  const boards = sureRead('the GitHub check waits for its next try', () => listBoards(manifest));
  const failed = [];
  const distinct = [...new Map([...boards.flatMap((b) => b.prs), ...boards.flatMap((b) => b.depPRs)].map((p) => [prKey(p), { repo: p.repo, pr: p.pr }])).values()];
  const repos = [...new Set(boards.flatMap(repoList))];
  const issueRepos = [...new Set(boards.map(listedRepo).filter(Boolean))];
  const hearings = await githubHearings(boards, failed);
  const feeds = issueFeeds(hearings);
  let query = null;
  // The reason GitHub gave for a check that failed as a whole, for every PR.
  let unanswered = null;
  if (distinct.length || repos.length || issueRepos.length || feeds.length) {
    try { query = await fetchPRs(distinct, repos, issueRepos, feeds, boards.map((b) => b.githubLogin)); } catch (e) { failed.push(e.message); unanswered = e.reason ?? e.message; }
  }
  if (query) await hearIssueFeeds(hearings, query, failed);
  await eachBoard(boards, failed, (board) => sendIssueReplies(board));
  if (query) for (const board of boards) await linkHandPRs(board, query.open, failed);
  for (const board of boards) {
    const readLinear = linearReader(board);
    await pullIssues(board, query?.issues ?? {}, query?.login ?? null, failed, readLinear);
    const waiting = await mirrorRelations(board, readLinear, failed);
    if (query && waiting) await closeGone(board, query.issues, failed, { readLinear, waiting });
  }
  const raw = new Map(distinct.map((p, i) => [prKey(p), query ? query.results[i] : null]));
  const fallback = query?.login ?? null;
  const fetchKey = (p, me) => JSON.stringify([prKey(p), me]);
  const prs = new Set();
  const requests = new Map();
  for (const board of boards) {
    board.me = board.githubLogin || fallback;
    for (const p of board.prs) {
      prs.add(prKey(p));
      if (!board.me) continue;
      const request = fetchKey(p, board.me);
      const seen = requests.get(request);
      if (!seen || p.since < seen.since) requests.set(request, { ...p, me: board.me });
    }
  }
  const fetched = {};
  const reports = {};
  const summaries = new Map();
  const reported = new Set();
  for (const [request, p] of requests) {
    const got = raw.get(prKey(p));
    if (!got?.view) {
      fetched[request] = null;
      if (got?.error && !reported.has(got.error)) { reported.add(got.error); failed.push(got.error); }
      continue;
    }
    reports[request] = reportOf(got, p);
    const next = summarize(reports[request]);
    fetched[request] = next;
    if (!summaries.has(prKey(p))) summaries.set(prKey(p), next);
  }
  if (query) await endDepPRs(boards, raw, failed);
  // Ahead of auto-merge below, so no request goes to a PR this check merged. A check with no PR to read still runs it.
  if (query || !distinct.length) await requestReviews(boards, raw, state.prs, failed);
  const merged = new Map();
  const mergedRoutes = new Set();
  const readied = new Set();
  for (const board of boards) {
    const cards = board.prs.map((p) => ({ p, key: prKey(p), next: fetched[fetchKey(p, board.me)] }));
    for (const card of cards) {
      const report = reports[fetchKey(card.p, board.me)];
      const siblings = cards.filter((c) => c.p.file === card.p.file && c.p.id === card.p.id);
      if (report && await recordOnCard(board, card, report, siblings, { state, merged, failed })) mergedRoutes.add(board.route);
      if (board.skipDraft) await readyGreenDraft(board, card, raw.get(card.key)?.view, readied, failed);
    }
    // state.prs is still what the last check left there, so seen is from before this one.
    for (const [key, group] of Map.groupBy(cards, ({ p }) => `${p.file}/${p.id}`)) {
      const { prs, carried } = await stackTurn(board, key, group.map(({ p, key: pr }) => ({ repo: p.repo, pr: p.pr, view: raw.get(pr)?.view ?? null, seen: state.prs[pr]?.seen })), failed);
      if (board.autoMerge || carried) await autoMerge(board, key, prs, failed, carried);
    }
  }
  for (const [key, next] of summaries) state.prs[key] = { ...carry(state.prs[key], next), seen: seenAs(state.prs[key]?.seen, next, at), at };
  for (const key of Object.keys(state.threaded)) if (!prs.has(key)) delete state.threaded[key];
  await runOwnerChecks(boards, state, failed);
  await runReleaseWatch(boards, failed);
  await runMainCI(boards, failed);
  await runTicketRetries(boards, failed);
  // Each PR GitHub didn't answer, by repo#pr, with GitHub's reason, for boards.mjs githubLink to name.
  const reasons = Object.fromEntries(distinct.flatMap((p) => {
    const reason = query ? raw.get(prKey(p))?.reason : unanswered;
    return reason ? [[prKey(p), reason]] : [];
  }));
  const reached = boards.filter((board) => board.prs.every((p) => fetched[fetchKey(p, board.me)]));
  const save = (routes) => {
    state.lastCheck = { at, watched: prs.size, failed: failed.length, boards: routes, unanswered: reasons };
    saveJSON(githubStateFile(), state);
  };
  // Saved before any board is told, since a board told of the check redraws its badges from it.
  save(reached.map((board) => board.route));
  const checked = [];
  // By route, why this check couldn't read a board: {at, limited: GitHub's reset} while its limit holds, else {at, reason}.
  const unread = {};
  for (const board of boards) {
    let missed = null;
    // One with a PR GitHub didn't answer for keeps its last checked.json, and still draws what the check read of the rest.
    if (!reached.includes(board)) tellBoard(board.dir);
    else {
      try { await writeChecked(board.dir, board.prs.length ? every : null); checked.push(board.route); }
      catch (e) { missed = `could not write checked.json (${e.message})`; failed.push(`${board.route}: ${missed}`); }
    }
    // A board with nothing to ask GitHub missed none of its answer.
    const refused = board.prs.map((p) => raw.get(prKey(p))?.error).find(Boolean) ?? (board.prs.length || repoList(board).length ? unanswered : null);
    if (refused || missed) {
      const limited = refused && limitedUntil({ budget: 'graphql' });
      unread[board.route] = { at: new Date().toISOString(), ...(limited ? { limited } : { reason: refused ?? missed }) };
    }
  }
  if (checked.length < reached.length) save(checked);
  const tickets = await followPRs(ticketCards(boards, fetched, fetchKey));
  return { at, watched: prs.size, failed, checked, unread, merged: [...mergedRoutes], tickets, rate: query?.rate ?? null };
}

// docs/adr/2026-11-28-2300-blocked-by-names-another-boards-task-or-a-pr.md: a PR a card is blocked by (boards.mjs
// depPRsOf) that has merged or closed ends on the card (board/outside-deps.mjs endOutsideDep), which unblocks it with a line
// once nothing else blocks it.
async function endDepPRs(boards, raw, failed) {
  for (const board of boards) {
    for (const p of board.depPRs) {
      const state = raw.get(prKey(p))?.view?.state;
      if (!PR_ENDED.includes(state)) continue;
      try { await endOutsideDep(board.dir, `${p.file}/${p.id}`, p.dep, state === 'MERGED' ? 'merged' : 'closed'); }
      catch (err) { failed.push(`${board.route}: could not record ${p.dep} ${state === 'MERGED' ? 'merged' : 'closed'} on ${p.file}/${p.id} (${err.message})`); }
    }
  }
}

const repoList = (board) => (board.github ? [board.github] : [...new Set(board.files.map((w) => w.itemFile.repo).filter(Boolean))]);

// A hand-opened PR comes from the card's own branch, the board-named one a build pushes (board/worktree.mjs boardBranch), so an open PR in the card's repo whose head is that
// branch in the same repo, and which the card doesn't hold yet, was opened by hand: a bare card id names no board, so another board's same-numbered card never matches. It is recorded as `item set --pr` does,
// with no --clear-status.
async function linkHandPRs(board, open, failed) {
  for (const { slug, itemFile } of board.files) {
    const repo = board.github || itemFile.repo;
    const heads = new Map((open[repo] || []).filter((p) => !p.isCrossRepository).map((p) => [p.headRefName, p.number]));
    if (!heads.size) continue;
    for (const item of itemFile.items) {
      // A stack being opened links its own PRs, in their order.
      if (item.lane === 'done' || stackOpening(item) || cardPRs(item, repo).some((p) => p.repo === repo)) continue;
      const branch = await boardBranch(board, item.id);
      if (!heads.has(branch)) continue;
      const card = `${slug}/${item.id}`;
      const pr = heads.get(branch);
      try {
        await setItem(board.dir, card, { pr });
        await appendStatus(board.dir, card, 'pr-found', { pr: prRefOf({ number: pr }, repo), branch });
      } catch (err) { failed.push(`${board.route}: could not link PR #${pr} to ${card} (${err.message})`); }
    }
  }
}

// An inline finding's title: its first line with words once badges, tags and emphasis are gone, or ''.
const titleOf = (body) => String(body || '').split('\n').map((l) => l.replace(/!\[[^\]]*\]\([^)]*\)|<[^>]+>|\*\*|__/g, '').trim()).find(Boolean) || '';

// '' for an empty or boilerplate plain review: its inline comments have their own lines.
function lineText(event) {
  const body = saidIn(event);
  const verdict = event.kind === 'review' && { APPROVED: 'Approved.', CHANGES_REQUESTED: 'Changes requested.' }[event.state];
  return [verdict, body].filter(Boolean).join(' ');
}

// docs/adr/2026-11-28-2157-each-pr-comment-waits-until-answered-or-skipped.md: a comment that says something waits on
// the orchestrator, unless its author is from outside the repo or it is an approval or a review with no body and no inline comment; its first words for the
// waits sheet, and kickflip when its whole text names the codeword, the only comment words may go back to
// ([Every message wakes the orchestrator; only a kickflip message gets LLM words back](../docs/adr/2026-12-08-2304-every-message-wakes-the-orchestrator-and-only-a-kickflip-message-gets-llm-words-back.md)).
// A review's inline comments (findings) wait in its one wait, which reads its body, else its first finding's title.
// bot marks Codex's, the only bot whose comments reach a card.
const waitsOnUs = (e, findings) => findings.length > 0 || (Boolean(saidIn(e)) && !(e.kind === 'review' && e.state === 'APPROVED'));
const WORDS = 120;
// One inline comment of a review as the wait keeps it: what pr fixed, pr skip and pr reply answer it by, and the title,
// file and line its wait names it with.
function finding(f) {
  const words = titleOf(f.body);
  return { id: f.id, url: f.url, ...(f.in_reply_to ? { in_reply_to: f.in_reply_to } : {}), ...(words ? { words } : {}), ...(f.path ? { path: f.path } : {}), ...(f.line ? { line: f.line } : {}) };
}
function queued(e, findings, { who, link, p }) {
  const titled = findings.map((f) => titleOf(f.body)).find(Boolean);
  const count = `${e.who === 'codex' ? 'Codex review' : 'Review'}: ${findings.length} finding${findings.length === 1 ? '' : 's'}`;
  const said = (saidIn(e) || titled || count).replace(/\s+/g, ' ').trim();
  const words = said.length > WORDS ? `${said.slice(0, WORDS - 1).trimEnd()}…` : said;
  return { id: e.id, kind: e.kind, repo: p.repo, pr: p.pr, at: e.at, who: who === 'love' ? 'You' : who, words, url: link, ...(e.in_reply_to ? { in_reply_to: e.in_reply_to } : {}),
    ...(findings.length ? { findings: findings.map(finding) } : {}),
    ...([e, ...findings].some((x) => namesKickflip(x.body)) ? { kickflip: true } : {}), ...(e.who === 'codex' ? { bot: true } : {}) };
}

// docs/adr/2026-11-02-2335-the-hubs-poll-records-merges-and-pr-comments-on-the-card.md. siblings is every PR on the card, this one
// included, with its summary as next; once every one has merged or closed, at least one merged, the card moves to Done,
// each merged PR marked with its merge (docs/adr/2026-11-07-1400-a-card-stores-its-lane-and-facts-replace-statuses.md),
// its line naming them. With none merged, or none since the card was given it, the card waits In Review for the owner's
// Done, once (board/close.mjs waitForDone). → true when this check recorded the card merged (shared/card-prs.mjs
// allLanded), on any board showing it. The owner's own comment clears each recommended reply it answers: one in an
// inline thread that thread's, one on the PR's conversation every one on that PR ([A message that wants the owner's answer gets a private recommended reply](../docs/adr/2026-12-08-2330-a-message-that-wants-the-owners-answer-gets-a-private-recommended-reply.md)).
//
// state.threaded names each event written on the card, by PR and by board and card. The PR's own gh_since on the card
// (p.mark) is the time of the newest one written with none before it unwritten; it stands in only where state holds no
// such list, as once github-state.json is lost, so a comment GitHub shows late is still written.
async function recordOnCard(board, { p, key }, report, siblings, { state, merged, failed }) {
  const card = `${p.file}/${p.id}`;
  const recipient = JSON.stringify([board.route, p.file, p.id]);
  const itemFile = board.files.find((w) => w.slug === p.file)?.itemFile;
  const names = board.reviewerLogins;
  const idOf = (e) => `${e.kind}:${e.id}`;
  const eligible = report.events.filter((e) => ['user', 'reviewer', 'codex'].includes(e.who));
  const written = new Set(state.threaded[key]?.[recipient] || eligible.filter((e) => p.mark && e.at <= p.mark).map(idOf));
  let unwrittenAt = null;
  // Each review's inline comments, which queue in its wait rather than their own.
  const reviews = new Set(eligible.filter((e) => e.kind === 'review').map((e) => e.id));
  const findingsOf = (e) => (e.kind === 'review' ? eligible.filter((c) => c.kind === 'review_comment' && c.review_id === e.id) : []);
  const folded = (e) => e.kind === 'review_comment' && reviews.has(e.review_id);
  for (const e of eligible) {
    if (e.at <= p.since || written.has(idOf(e))) continue;
    const said = lineText(e);
    const who = e.who === 'user' ? 'love' : names[String(e.login).toLowerCase()] || authorName(String(e.login));
    const link = e.url || `https://github.com/${p.repo}/pull/${p.pr}`;
    try {
      // Queued before its line, so a failed write retries both next check and the queue keeps it once.
      const findings = findingsOf(e);
      if (!e.outsider && !folded(e) && waitsOnUs(e, findings)) await queuePRComment(board.dir, card, queued(e, findings, { who, link, p }));
      if (said) await appendMessage(board.dir, card, { text: said, via: 'github', who, outsider: e.outsider, link });
      if (e.who === 'user') await clearRecommends(board.dir, card, { source: 'github', at: e.at, repo: p.repo, pr: p.pr, thread: e.kind === 'review_comment' ? e.in_reply_to ?? e.id : null });
      written.add(idOf(e));
    } catch (err) {
      unwrittenAt ??= e.at;
      failed.push(`${board.route}: could not write ${card}'s GitHub line (${err.message})`);
    }
  }
  if (written.size) (state.threaded[key] ||= {})[recipient] = [...written];
  const mark = eligible.filter((e) => !unwrittenAt || e.at < unwrittenAt).at(-1)?.at;
  if (mark && mark > (p.mark ?? p.since)) {
    try { await markPRRead(board.dir, card, { repo: p.repo, number: p.pr }, board.github || itemFile.repo, mark); }
    catch (err) { failed.push(`${board.route}: could not mark ${card}'s PR read (${err.message})`); }
  }
  // A card the owner reopened goes back to Done on their Done alone, whatever its PRs read.
  const item = itemFile?.items.find((i) => i.id === p.id);
  if (item?.reopened_at) return false;
  const states = siblings.map((c) => c.next);
  if (!PR_ENDED.includes(report.state) || !states.every((s) => PR_ENDED.includes(s?.state))) return false;
  const landed = allLanded(states);
  const file = JSON.stringify([board.kind === 'waves' ? wavesDir() : board.dir, p.file, p.id]);
  if (!merged.has(file)) {
    const repo = board.github || board.files.find((w) => w.slug === p.file)?.itemFile.repo;
    const prsOf = (ended) => ended.map((c) => ({ repo: c.p.repo, number: c.p.pr, head: c.next.headRefOid }));
    const mergedPRs = siblings.filter((c) => c.next.state === 'MERGED');
    // A PR that ended before the task was given it is no work of the task's.
    const missed = missedBy(item ?? {}, siblings.map((c) => ({ ...c.next, number: c.p.pr })));
    const closes = landed && !missed && !mergedBefore(item ?? {}, mergedPRs.map((c) => ({ at: c.next.mergedAt })));
    merged.set(file, false);
    try {
      // A merge closes with the board's merged line (board/cards.mjs closingLine).
      if (closes) await closeCard(board.dir, card, 'merge', { merged: prsOf(mergedPRs) });
      else if (!item?.nothing_landed_at) await waitForDone(board.dir, card, missed ? ['stack-missed', { pr: prRefOf(missed, repo), onto: missed.baseRefName, base: item.stack.base }] : landed ? ['prs-merged-before', prsInputs(prsOf(mergedPRs), repo)] : ['prs-unmerged', prsInputs(prsOf(siblings), repo)]);
      merged.set(file, closes);
    } catch (err) { failed.push(`${board.route}: could not record ${card} ${landed ? 'merged' : 'closed'} (${err.message})`); }
  }
  return merged.get(file);
}

// docs/adr/2026-11-04-1913-a-board-can-skip-the-draft.md: on a board that skips the draft, a card's draft PR is marked
// ready for review once its CI passes, once a check however many cards show it, with a line on the card. A blocked card's draft stays a draft until
// nothing blocks it (docs/adr/2026-11-24-0100-a-block-holds-every-transition-and-its-end-moves-the-card-or-opens-a-wait.md).
async function readyGreenDraft(board, { p, key }, view, readied, failed) {
  if (readied.has(key) || view?.state !== 'OPEN' || !view.isDraft || !checksPassed(view.statusCheckRollup)) return;
  if (blockWordsOf(await shownCard(board.dir, `${p.file}/${p.id}`))) return;
  readied.add(key);
  const card = `${p.file}/${p.id}`;
  const entry = { call: 'ready-draft', reason: `The board skips the draft and PR #${p.pr}'s CI passed.`, inputs: { repo: p.repo, pr: p.pr, isDraft: view.isDraft, checks: 'passed' } };
  try { await markReady({ repo: p.repo, pr: p.pr }); }
  catch (err) {
    await appendRecord(board.dir, card, { ...entry, result: 'failed', reason: `${entry.reason} gh failed: ${err.message}` });
    failed.push(`${board.route}: could not mark ${key} ready for review (${err.message})`); return;
  }
  await appendRecord(board.dir, card, { ...entry, result: 'marked ready' });
  try { await appendStatus(board.dir, `${p.file}/${p.id}`, 'ci-passed', { pr: prRefOf({ repo: p.repo, number: p.pr }) }); }
  catch (err) { failed.push(`${board.route}: could not write ${p.file}/${p.id}'s ready line (${err.message})`); }
}

// Every card on every board with its PRs as this check read them, for the ticket layer's PR poll (tickets/tickets.mjs
// followPRs). key names a waves card once however many boards show it; the card's least-ready PR stands for it, as on
// the board (shared/card-prs.mjs leastReady).
function ticketCards(boards, fetched, fetchKey) {
  const cards = [];
  for (const board of boards) {
    const prs = Map.groupBy(board.prs, (p) => JSON.stringify([p.file, p.id]));
    const dir = board.kind === 'waves' ? wavesDir() : board.dir;
    const source = storedTickets(board.tickets);
    for (const { slug, itemFile } of board.files) {
      for (const item of itemFile.items) {
        const own = prs.get(JSON.stringify([slug, item.id])) || [];
        const summaries = own.map((p) => fetched[fetchKey(p, board.me)] || null);
        const stacked = new Map(cardPRs(item, board.github || itemFile.repo).map((p) => [prKey({ repo: p.repo, pr: p.number }), p]));
        const summary = summaries[leastReady(summaries, own.map((p) => stacked.get(prKey(p))))];
        // A card the owner reopened closes on their Done, so its merged PRs don't close its ticket again.
        const merged = item.lane === 'done' || (!item.reopened_at && allLanded(summaries) && !missedBy(item, own.map((p, i) => ({ ...summaries[i], number: p.pr }))));
        cards.push({
          source, item, key: JSON.stringify([dir, slug, item.id]), card: `${board.route}:${slug}/${item.id}`, thread: { site: board.dir, key: `${slug}/${item.id}` },
          scoped: summaries.some(Boolean), failed: summaries.some((s) => !s), merged, ready: summary?.state === 'OPEN' && !summary.isDraft,
          hasPR: summaries.length > 0 && (merged || summaries.some((s) => s?.state === 'OPEN')),
        });
      }
    }
  }
  return cards;
}