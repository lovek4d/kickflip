// [Each hub keeps one reviewer list that boards pick from](../docs/adr/2026-12-17-1337-each-hub-keeps-one-reviewer-list-that-boards-pick-from.md)
// Hub settings › Reviewers' routes (hub.mjs serves them; the pane is board/public/hub-reviewers.js), over the hub's
// reviewer list (shared/reviewer-list.mjs):
//   /_hub/api/reviewers            GET → {reviewers: [{id, name, slack_user, github, boards: [title], cards: ["<board
//                                  title>: <card title>"]}]}, boards being the boards that pick each, a closed one's
//                                  title followed by " (closed)", and cards the unfinished ones they are on
//   /_hub/settings/reviewers       POST {add: {name, slack_user, github}} adds one; {edit: {id, name, slack_user,
//                                  github}} changes one in place; {remove: id, confirmed?} removes one, and with it
//                                  from every board's picks and every card. → GET's answer, or 400 {error}; removing
//                                  one on a board or a card without confirmed → 409 {error, boards, cards}
//   /_hub/settings/reviewer-search POST {name} → {members: [{id, name, handle?}]} from Claude's Slack connector, or
//                                  {members: [], unreachable: why}, or 502 {error} when the call fails
//   /_hub/settings/reviewer-search-github POST {name} → {people: [{login, nearby}]}: the org members and board repos'
//                                  collaborators matching it, then GitHub's user search; {people, error} when only
//                                  that search failed. A GitHub login added or changed is confirmed to exist first (400)
import fs from 'node:fs';
import { collaborators, githubUser, orgMembers, searchGithubUsers } from './pr-report.mjs';
import path from 'node:path';
import { boardFiles, listBoards, readManifest } from './boards.mjs';
import { closedBoards } from './close-board.mjs';
import { dropReviewerDraft } from './draft-routes.mjs';
import { SLACK_OFF, slackOn } from './slack.mjs';
import { slackPeople, SLACK_UNREACHABLE } from './slack-connector.mjs';
import { addReviewer, editReviewer, readReviewerList, removeReviewer } from '../shared/reviewer-list.mjs';
import { writeReviewerPicks } from '../board/settings.mjs';
import { renameReviewer } from '../board/slack-store.mjs';
import { dropFromCards } from '../board/card-reviewers.mjs';
import { BoardError } from '../board/checks.mjs';

// Every board, closed ones too, with its picks and its cards that carry reviewers of their own: [{dir, title, picks, cards: [item]}].
function everyBoard(manifest = readManifest()) {
  const picksOf = (dir) => { try { return JSON.parse(fs.readFileSync(path.join(dir, 'board.json'), 'utf8')).reviewer_picks || []; } catch { return []; } };
  return [...listBoards(manifest).map((b) => ({ dir: b.dir, title: b.title })), ...closedBoards(manifest).map((b) => ({ dir: b.dir, title: `${b.title} (closed)` }))]
    .map((b) => ({ ...b, picks: picksOf(b.dir), cards: boardFiles(b.dir).flatMap(({ itemFile }) => itemFile.items.filter((it) => it?.extra_reviewers)) }));
}
// Where reviewer id reviews: the titles of the boards that pick them, and each unfinished card they are on, after its board's.
const placesOf = (boards, id) => ({
  boards: boards.filter((b) => b.picks.includes(id)).map((b) => b.title),
  cards: boards.flatMap((b) => b.cards.filter((it) => it.lane !== 'done' && it.extra_reviewers.includes(id)).map((it) => `${b.title}: ${it.title}`)),
});

export function reviewersView(boards = everyBoard()) {
  return { reviewers: readReviewerList().map(({ id, name, slack_user, github }) => ({ id, name, slack_user, github, ...placesOf(boards, id) })) };
}

// One change of the list, as the POST body above names it. A GitHub login typed or changed is confirmed by
// exists(login) → its own spelling, or null for no such user (pr-report.mjs githubUser), and saved in that spelling.
// → GET's answer, or {status, error, boards?, cards?} refused
/** @returns {Promise<{reviewers?: any[], status?: number, error?: string, boards?: string[], cards?: string[]}>} */
export async function changeReviewers(body, boards = everyBoard(), exists = githubUser) {
  try {
    const change = body.add || body.edit;
    const typed = typeof change?.github === 'string' ? change.github.trim() : '';
    if (typed && typed !== readReviewerList().find((r) => r.id === body.edit?.id)?.github) {
      const login = await exists(typed);
      if (!login) return { status: 400, error: `GitHub has no user ${typed}.` };
      change.github = login;
    }
    if (body.add) await addReviewer(body.add);
    else if (body.edit) {
      const { entry, before } = await editReviewer(body.edit.id, body.edit);
      if (entry.name !== before.name) for (const b of boards.filter((b) => b.picks.includes(entry.id) || b.cards.some((it) => it.extra_reviewers.includes(entry.id)))) await renameReviewer(b.dir, before.name, entry.name);
    } else if (typeof body.remove === 'string') {
      const places = placesOf(boards, body.remove);
      const named = [...places.boards, ...places.cards];
      const entry = readReviewerList().find((r) => r.id === body.remove);
      if (named.length && body.confirmed !== true) {
        return { status: 409, error: `${entry?.name} is a reviewer on ${named.join(', ')}: confirm to remove them from ${named.length === 1 ? 'it' : places.cards.length ? 'each of those' : 'those boards'} too.`, ...places };
      }
      // Off the cards, then the boards' picks, then the list, so no card waiting for their approval reads as one nobody
      // reviews before it is marked as having lost its last reviewer.
      if (entry) for (const b of boards) {
        const picks = b.picks.includes(entry.id);
        if (picks || b.cards.some((it) => it.extra_reviewers.includes(entry.id))) await dropFromCards(b.dir, entry);
        if (picks) await writeReviewerPicks(b.dir, (ids) => ids.filter((id) => id !== entry.id));
      }
      await removeReviewer(body.remove);
      await dropReviewerDraft(body.remove);
    } else return { status: 400, error: 'Send add, edit or remove.' };
  } catch (e) {
    if (e instanceof BoardError) return { status: 400, error: e.message };
    throw e;
  }
  return reviewersView();
}

// search(name) → the connector's {members, unreachable?} (slack-connector.mjs slackPeople), never called while Slack is off.
export async function searchSlack(name, search = slackPeople) {
  if (typeof name !== 'string' || !name.trim()) return { status: 400, error: 'Type a name to search for.' };
  if (!slackOn()) return { members: [], unreachable: SLACK_OFF };
  let found;
  try { found = await search(name.trim()); } catch (e) { return { status: 502, error: `Slack search failed: ${e.message}` }; }
  return found.unreachable ? { members: [], unreachable: SLACK_UNREACHABLE[found.unreachable] } : { members: found.members };
}

// The GitHub repos of every board, once each. → ['owner/repo']
const boardRepos = (manifest = readManifest()) => [...new Set(listBoards(manifest).map((b) => b.github).filter(Boolean))];

// The people near the boards: the members of each repo's owner (an organization; a user account has none) and every
// repo's collaborators, a login once, in the order found. A repo or owner GitHub won't list adds no one.
export async function nearbyLogins(repos, { members = orgMembers, collabs = collaborators } = {}) {
  const found = [];
  for (const owner of new Set(repos.map((r) => r.split('/')[0]))) found.push(...await members(owner).catch(() => []));
  for (const repo of repos) found.push(...await collabs(repo).catch(() => []));
  const seen = new Set();
  return found.filter((login) => { const key = login.toLowerCase(); return !seen.has(key) && seen.add(key); });
}

// The GitHub logins for a typed name: the nearby people whose login holds a word of it, then GitHub's own user search
// below them, nearby ones left out of it. → {people: [{login, nearby}], error?}: error when the search failed, the
// nearby people still listed. nearby(repos) and search(name) are nearbyLogins and searchGithubUsers.
export async function searchGitHub(name, { repos = boardRepos(), nearby = nearbyLogins, search = searchGithubUsers } = {}) {
  if (typeof name !== 'string' || !name.trim()) return { status: 400, error: 'Type a name to search for.' };
  const words = name.trim().toLowerCase().split(/\s+/);
  const near = (await nearby(repos)).filter((login) => words.some((w) => login.toLowerCase().includes(w)));
  const people = near.map((login) => ({ login, nearby: true }));
  try {
    const nearKeys = new Set(near.map((l) => l.toLowerCase()));
    for (const login of await search(name.trim())) if (!nearKeys.has(login.toLowerCase())) people.push({ login, nearby: false });
  } catch (e) { return { people, error: `GitHub search failed: ${e.message}` }; }
  return { people };
}

// readJSONBody and log are the hub's. → handle(req, res, p, sendJSON): answers one of the routes above and returns
// true, else false.
export function reviewerRoutes({ readJSONBody, log }) {
  return async (req, res, p, sendJSON) => {
    const answer = ({ status = 200, ...out }) => sendJSON(status, out);
    if (p === '/_hub/api/reviewers' && req.method === 'GET') answer(reviewersView());
    else if (p === '/_hub/settings/reviewers' && req.method === 'POST') {
      const body = await readJSONBody(req, 8 * 1024);
      const out = await changeReviewers(body);
      if (!out.error) log(`reviewers: ${body.add ? `added ${body.add.name}` : body.edit ? `changed ${body.edit.name}` : 'removed one'}`);
      answer(out);
    } else if (p === '/_hub/settings/reviewer-search' && req.method === 'POST') answer(await searchSlack((await readJSONBody(req, 4 * 1024)).name));
    else if (p === '/_hub/settings/reviewer-search-github' && req.method === 'POST') answer(await searchGitHub((await readJSONBody(req, 4 * 1024)).name));
    else return false;
    return true;
  };
}
