// [The hub requests review on GitHub from a PR's reviewers](../docs/adr/2026-12-18-1707-the-hub-requests-review-on-github-from-a-prs-reviewers.md)
// Run on each of the hub's GitHub checks (github.mjs), over every PR on a board's open cards. A PR that leaves draft, or
// is first seen out of draft, owes a request to each of its reviewers with a GitHub login: the picks of each board
// showing it and the extras of each card holding it (board/review.mjs reviewersOn), never its author. An extra added to
// a card whose PR is already out of draft is owed one too.
// ~/.claude/kickflip/review-requests.json {prs: {<owner/repo#n>: {draft, extras: [id], requests: {<login>: {state, at}}}}}
// holds what the last check read, whether the PR was a draft and its cards' extras, and each request, its state owed,
// asked or refused. GitHub takes a reviewer off a PR's requested list once they review, so asked here is the one record
// that they were. With no file yet, the check only notes each PR, so nobody is asked about one already out of draft.
import { requestReview } from './pr-report.mjs';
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
    return { board, p, item, reviewers: reviewersOn(item, board.picked, list).reviewers.filter((r) => r.github) };
  })), ({ p }) => prKey(p));
  const owing = [];
  for (const [key, cards] of held) {
    const view = raw.get(key)?.view;
    const before = record.prs[key];
    if (view ? view.state !== 'OPEN' : stored) continue;
    const draft = view ? view.isDraft : Boolean(last[key]?.isDraft);
    const extras = [...new Set(cards.flatMap(({ item }) => item.extra_reviewers || []))];
    const rec = record.prs[key] = { draft, extras, requests: before?.requests || {} };
    if (!stored || draft) continue;
    const opened = !before || before.draft;
    for (const r of cards.flatMap((c) => c.reviewers)) {
      if (!opened && (before.extras.includes(r.id) || !extras.includes(r.id))) continue;
      if (loginOf(r) === view.author?.toLowerCase() || rec.requests[loginOf(r)]?.state === 'asked') continue;
      rec.requests[loginOf(r)] = { state: 'owed', at: new Date().toISOString() };
    }
    owing.push({ cards, requests: rec.requests });
  }
  saveJSON(reviewRequestsFile(), record);
  for (const { cards, requests } of owing) {
    for (const login of Object.keys(requests).filter((l) => requests[l].state === 'owed')) {
      const asking = cards.filter((c) => c.reviewers.some((r) => loginOf(r) === login));
      // Taken off the PR's reviewers while the request was owed.
      if (!asking.length) delete requests[login];
      else await request(login, asking, (state) => { requests[login] = { state, at: new Date().toISOString() }; saveJSON(reviewRequestsFile(), record); }, failed);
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
      const card = `${c.p.file}/${c.p.id}`;
      if (blockWordsOf(await shownCard(c.board.dir, card))) continue;
      const entry = { call: 'request-review', reason: `PR #${p.pr} is out of draft and ${login} reviews it.`, inputs: { repo: p.repo, pr: p.pr, login } };
      try { await requestReview({ repo: p.repo, pr: p.pr, login }); } catch (err) {
        if (!err.refused) throw err;
        await appendStatus(c.board.dir, card, 'review-request-refused', { who: c.reviewers.find((r) => loginOf(r) === login).name, pr: prRefOf({ repo: p.repo, number: p.pr }), error: err.message, whole: err.whole });
        settle('refused');
        await appendRecord(c.board.dir, card, { ...entry, result: 'refused', reason: `${entry.reason} GitHub refused: ${err.message}` });
        return;
      }
      settle('asked');
      await appendRecord(c.board.dir, card, { ...entry, result: 'requested' });
      return;
    }
  } catch (err) { failed.push(`${board.route}: could not request review from ${login} on ${prKey(p)} (${err.message})`); }
}
