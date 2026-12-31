// [The hub requests review on GitHub from a PR's reviewers](../docs/adr/2026-12-18-1707-the-hub-requests-review-on-github-from-a-prs-reviewers.md)
// [A board's default reviewers join a task once, and can come off](../docs/adr/2026-12-31-1615-a-boards-default-reviewers-join-a-task-once-and-can-come-off.md)
// Run on each of the hub's GitHub checks (github.mjs), over every PR on a board's open cards. A PR that leaves draft, or
// is first seen out of draft, owes a request to each reviewer of the cards holding it (board/review.mjs reviewersOn) with
// a GitHub login, never its author. One added to a card whose PR is already out of draft is owed one too, and one taken
// off has the request kickflip made withdrawn, unless another card holding the PR has them.
// ~/.claude/kickflip/review-requests.json {prs: {<owner/repo#n>: {draft, reviewers: {<route>/<card>: {<id>: login}},
// requests: {<login>: {state, at}}}}} holds what the last check read, whether the PR was a draft and each card's
// reviewers, and each request, its state owed, asked, refused or withdrawing. GitHub takes a reviewer off a PR's
// requested list once they review, so asked here is the one record that they were. With no file yet, or for a PR it
// keeps no reviewers of, the check only notes them, so nobody is asked about a PR already out of draft.
import { requestedLogins, requestReview, withdrawReview } from './pr-report.mjs';
import { prKey, readState, reviewRequestsFile, saveJSON } from './boards.mjs';
import { appendRecord, appendStatus, shownCard } from '../board/cards.mjs';
import { blockWordsOf } from '../board/domain.mjs';
import { reviewersOn } from '../board/review.mjs';
import { prRefOf } from '../shared/card-prs.mjs';
import { readReviewerList } from '../shared/reviewer-list.mjs';

const loginOf = (r) => r.github.toLowerCase();

// boards: boards.mjs listBoards; raw: Map of repo#pr → what GitHub answered for it (pr-report.mjs fetchPRs);
// last: github-state.json's prs, the hub's read of each PR before this check; failed: the check's messages.
export async function requestReviews(boards, raw, last, failed) {
  let stored;
  try { stored = readState(reviewRequestsFile(), null); } catch (e) { failed.push(e.message); return; }
  const record = stored || { prs: {} };
  const list = readReviewerList();
  const held = Map.groupBy(boards.flatMap((board) => board.prs.map((p) => {
    const item = board.files.find((f) => f.slug === p.file).itemFile.items.find((it) => it.id === p.id);
    const on = reviewersOn(item, board.picked, list).reviewers;
    return { board, p, key: `${p.file}/${p.id}`, on, reviewers: on.filter((r) => r.github) };
  })), ({ p }) => prKey(p));
  const save = () => saveJSON(reviewRequestsFile(), record);
  const owing = [];
  for (const [key, cards] of held) {
    const { view, reviews } = raw.get(key) ?? {};
    const before = record.prs[key];
    if (view ? view.state !== 'OPEN' : stored) continue;
    const draft = view ? view.isDraft : Boolean(last[key]?.isDraft);
    const reviewers = Object.fromEntries(cards.map((c) => [`${c.board.route}/${c.key}`, Object.fromEntries(c.on.map((r) => [r.id, loginOf(r)]))]));
    const requests = before?.requests || {};
    record.prs[key] = { draft, reviewers, requests };
    if (!stored) continue;
    // A card's reviewers at the last check, null where the record is from before it kept them.
    const noted = (c) => (before?.reviewers ? before.reviewers[`${c.board.route}/${c.key}`] ?? {} : null);
    const wanted = (login) => cards.some((c) => c.reviewers.some((r) => loginOf(r) === login));
    // Back on before the withdrawal got through: asked again, as GitHub may have taken it without answering.
    for (const [login, { state }] of Object.entries(requests)) if (state === 'withdrawing' && wanted(login)) requests[login] = { state: 'owed', at: new Date().toISOString() };
    for (const c of cards) {
      for (const [id, login] of Object.entries(noted(c) ?? {})) {
        if (c.on.some((r) => r.id === id) || wanted(login)) continue;
        if (requests[login]?.state === 'asked') requests[login] = { state: 'withdrawing', at: requests[login].at, who: list.find((r) => r.id === id)?.name ?? login, card: `${c.board.route}/${c.key}` };
      }
    }
    const opened = !before || before.draft;
    if (!draft) for (const c of cards) for (const r of c.reviewers) {
      if (!opened && (!noted(c) || r.id in noted(c))) continue;
      if (loginOf(r) === view.author?.toLowerCase() || requests[loginOf(r)]?.state === 'asked') continue;
      requests[loginOf(r)] = { state: 'owed', at: new Date().toISOString() };
    }
    owing.push({ cards, requests, reviews, draft });
  }
  save();
  for (const { cards, requests, reviews, draft } of owing) {
    for (const [login, { state }] of Object.entries(requests)) {
      const settle = (to) => {
        if (to) requests[login] = { state: to, at: new Date().toISOString() }; else delete requests[login];
        save();
      };
      if (state === 'withdrawing') await withdraw(login, cards, requests[login], reviews, settle, failed);
      if (state !== 'owed' || draft) continue;
      const asking = cards.filter((c) => c.reviewers.some((r) => loginOf(r) === login));
      // Taken off the PR's reviewers while the request was owed.
      if (!asking.length) settle(null);
      else await request(login, asking, settle, failed);
    }
  }
}

// Asks for login's review on the PR that cards hold, for the first of them nothing blocks; while each is blocked the
// request stays owed, as their Slack links do (board/slack-store.mjs reviewDue). One request a reviewer, since GitHub
// refuses a whole list for one login on it. A refusal ends it with a line on the card; any other failure leaves it owed.
async function request(login, cards, settle, failed) {
  const { board, p } = cards[0];
  try {
    for (const c of cards) {
      if (blockWordsOf(await shownCard(c.board.dir, c.key))) continue;
      const entry = { call: 'request-review', reason: `PR #${p.pr} is out of draft and ${login} reviews it.`, inputs: { repo: p.repo, pr: p.pr, login } };
      try { await requestReview({ repo: p.repo, pr: p.pr, login }); } catch (err) {
        if (!err.refused) throw err;
        await appendStatus(c.board.dir, c.key, 'review-request-refused', { who: c.reviewers.find((r) => loginOf(r) === login).name, pr: prRefOf({ repo: p.repo, number: p.pr }), error: err.message, whole: err.whole });
        settle('refused');
        await appendRecord(c.board.dir, c.key, { ...entry, result: 'refused', reason: `${entry.reason} GitHub refused: ${err.message}` });
        return;
      }
      settle('asked');
      await appendRecord(c.board.dir, c.key, { ...entry, result: 'requested' });
      return;
    }
  } catch (err) { failed.push(`${board.route}: could not request review from ${login} on ${prKey(p)} (${err.message})`); }
}

// Withdraws the request made to login, asked, {at, who, card}, on the PR that cards hold, once they are off every one of
// them. Someone off GitHub's requested list has reviewed, and one on it who reviewed since they were asked was asked
// again by someone else, so both stay as they are. A refusal ends it with a line on the card they were taken off; any
// other failure leaves it for the next check.
async function withdraw(login, cards, asked, reviews, settle, failed) {
  const { board, p, key } = cards.find((c) => `${c.board.route}/${c.key}` === asked.card) ?? cards[0];
  const pr = { repo: p.repo, pr: p.pr };
  const entry = { call: 'withdraw-review', reason: `${login} was taken off the reviewers of PR #${p.pr}.`, inputs: { ...pr, login } };
  try {
    const since = reviews.some((r) => r.user?.login?.toLowerCase() === login && String(r.submitted_at) > asked.at);
    if (since || !(await requestedLogins(pr)).includes(login)) return settle(null);
    try { await withdrawReview({ ...pr, login }); } catch (err) {
      if (!err.refused) throw err;
      await appendStatus(board.dir, key, 'review-withdraw-refused', { who: asked.who, pr: prRefOf({ repo: p.repo, number: p.pr }), error: err.message, whole: err.whole });
      settle(null);
      await appendRecord(board.dir, key, { ...entry, result: 'refused', reason: `${entry.reason} GitHub refused: ${err.message}` });
      return;
    }
    settle(null);
    await appendRecord(board.dir, key, { ...entry, result: 'withdrawn' });
  } catch (err) { failed.push(`${board.route}: could not withdraw the review request to ${login} on ${prKey(p)} (${err.message})`); }
}
