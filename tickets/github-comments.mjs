// [GitHub issues join the ticket feed](../docs/adr/2026-12-09-0152-github-issues-join-the-ticket-feed.md)
// The hub's hearing of GitHub issues, on its GitHub check (hub/github.mjs checkGitHub): listeners, one per board with an
// open task on one of its repo's issues and one per session following a GitHub repo or issue (subscriptions.mjs), each
// with its own writes, and the repos they listen to read in the check's one GraphQL query (hub/pr-report.mjs fetchPRs
// feeds), each repo's issues updated since the oldest listener's mark. A board's comment on a task's issue is an
// item-message, which wakes the orchestrator, as a Linear comment is
// ([comments on a board's Linear issues reach its tasks](../docs/adr/2026-12-05-1458-comments-on-a-boards-linear-issues-reach-its-tasks.md));
// the orchestrator's reply to one naming kickflip posts back on the issue
// ([Every message wakes the orchestrator; only a kickflip message gets LLM words back](../docs/adr/2026-12-08-2304-every-message-wakes-the-orchestrator-and-only-a-kickflip-message-gets-llm-words-back.md)).
// A PR's comments are not here: the issues connection holds none, and they stay with the PR flow.
import { appendEvent, eachBoard } from '../hub/boards.mjs';
import { authorName, fromOutside, postToPR, signed } from '../hub/pr-report.mjs';
import { namesKickflip } from '../hub/codeword.mjs';
import { appendMessage } from '../board/cards.mjs';
import { handOver } from '../board/outsider.mjs';
import { clearRecommends } from '../board/recommend.mjs';
import { githubIssueOutbox, githubIssuesHeard, markGithubIssuePosted, markGithubIssuesHeard } from '../board/github-issue-store.mjs';
import { isOver } from '../board/is-over.mjs';
import { issueRepo, issueTasks } from './issue-pull.mjs';
import { subscriberGithubHearings } from './subscriptions.mjs';
import { plainSections } from '../board/message-words.mjs';
import { recordPost } from '../board/outside-posts.mjs';

// An issue ref: owner/repo#n, the repo as GitHub's url writes it.
const refOf = (url, number) => `${/^https:\/\/github\.com\/([^/]+\/[^/]+)\/issues\//.exec(url)?.[1]}#${number}`;

// board's listener, while it has an open task on one of its repo's issues, else null. A board's first read hears nothing
// and starts from now.
async function boardHearing(board, now) {
  const repo = issueRepo(board);
  const tasks = repo ? issueTasks(board, { source: 'github' }).filter(({ item }) => !isOver(item)) : [];
  if (!tasks.length) return null;
  const since = await githubIssuesHeard(board.dir);
  if (!since) { await markGithubIssuesHeard(board.dir, now); return null; }
  return {
    repos: [repo.toLowerCase()], since, failed: `${board.route}: could not write a GitHub issue comment onto its task`,
    mark: (at) => markGithubIssuesHeard(board.dir, at),
    // A comment on a task's issue lands on the task: a person's who belongs to the repo (pr-report.mjs fromOutside) as
    // an item-message carrying github {by?, link, issue, association}, which wakes the orchestrator; an outsider's as a
    // line marked outsider and a bot's as a line via GitHub, which wake no one. The hub's own posts, ours, are passed
    // over. The owner's own is their word when it names kickflip; their other comments carry their name, as anyone's
    // do, and clear each recommended reply waiting on a comment on that issue.
    // login: the account the check's query ran as, the owner's unless the board names its own.
    async heard(e, login) {
      const task = e.kind === 'comment' && tasks.find((t) => t.ticket === `#${e.number}`);
      if (!task || e.ours) return;
      const me = board.githubLogin || login;
      const mine = Boolean(e.login) && e.login === me;
      if (!e.login || /\[bot\]$/.test(e.login)) { await appendMessage(board.dir, task.key, { text: e.body, who: 'GitHub', via: 'github', bot: true, link: e.url }); return; }
      // While a task from outside waits (board/outsider.mjs), only the owner's comment wakes anyone, and it hands it over.
      const outsider = !mine && fromOutside(e.association);
      if (!mine && (outsider || task.item.outsider_wait)) { await appendMessage(board.dir, task.key, { text: e.body, who: authorName(e.login), via: 'github', ...(outsider && { outsider }), link: e.url }); return; }
      if (mine && await handOver(board.dir, task.key)) delete task.item.outsider_wait;
      const theirs = mine && namesKickflip(e.body) ? null : e.login;
      await appendEvent(board, 'item-message', { key: task.key, text: e.body, sendId: `github:${e.id}`, github: { ...(theirs ? { by: theirs } : {}), link: e.url, issue: e.ref, association: e.association } });
      if (mine) await clearRecommends(board.dir, task.key, { source: 'github', at: e.at, repo: e.ref.split('#')[0], pr: e.number, thread: null });
    },
  };
}

// The check's listeners: each board's and each subscribed session's. → [{repos: [owner/repo, lower case], since,
// heard(e, login), mark(at), failed}], failed taking each board whose mark can't be read, which hears nothing this check
export async function githubHearings(boards, failed, now = new Date().toISOString()) {
  const hearings = [];
  await eachBoard(boards, failed, async (board) => {
    const hearing = await boardHearing(board, now);
    if (hearing) hearings.push(hearing);
  });
  return [...hearings, ...subscriberGithubHearings()];
}

// The repos the check's query reads the issue feed of: each listener's, once, from the oldest mark among them.
// → [{repo, since}]
export function issueFeeds(hearings) {
  const since = new Map();
  for (const h of hearings) for (const repo of h.repos) if (!since.has(repo) || h.since < since.get(repo)) since.set(repo, h.since);
  return [...since].map(([repo, at]) => ({ repo, since: at }));
}

// The hearing: each listener gets what came in after its since in its repos, oldest first, heard and then marked, so a
// failure part way writes none twice: each comment {kind: comment, ref, repo, number, id, login, association, body, url,
// at, ours}, and each issue created then {kind: ticket, ref, repo, number, title, login, association, url, at, ours},
// and each change made to one then {kind: change, ref, repo, number, field, from, to, login, opener: its issue's author
// and association, url, at, ours}. A listener one of whose repos the query
// didn't answer hears nothing this check. feeds: fetchPRs's feeds, by repo as issueFeeds named it; login: its viewer.
export async function hearIssueFeeds(hearings, { feeds, login }, failed) {
  for (const h of hearings) {
    const unread = h.repos.filter((repo) => !feeds[repo]);
    if (unread.length) { failed.push(`could not read the GitHub issues of ${unread.join(', ')}`); continue; }
    const news = h.repos.flatMap((repo) => feeds[repo].flatMap((i) => {
      const ref = refOf(i.url, i.number);
      const base = { ref, repo, number: i.number };
      return [
        ...(i.createdAt > h.since ? [{ ...base, kind: 'ticket', title: i.title, login: i.author, association: i.association, url: i.url, at: i.createdAt, ours: i.ours }] : []),
        ...i.comments.filter((c) => c.at > h.since).map((c) => ({ ...base, kind: 'comment', id: String(c.id), login: c.login, association: c.association, body: c.body, url: c.url, at: c.at, ours: c.ours })),
        ...i.changes.filter((c) => c.at > h.since).map((c) => ({ ...base, kind: 'change', ...c, opener: { login: i.author, association: i.association }, url: i.url })),
      ];
    })).sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
    try {
      for (const e of news) {
        await h.heard(e, login);
        await h.mark(e.at);
      }
    } catch (e) { failed.push(`${h.failed} (${e.message})`); }
  }
}

// board's posting: each reply the orchestrator wrote to a woken issue comment, in the order written, as a signed
// comment on its issue. Each goes through the one seam for a task's posts (board/outside-posts.mjs recordPost),
// stamped at now once it went, or a red line on its task once it failed. A failed post stays queued for the next
// check, and holds back the replies after it.
export async function sendIssueReplies(board, now = new Date()) {
  for (const r of await githubIssueOutbox(board.dir)) {
    const [repo, n] = r.issue.split('#');
    const post = { key: r.key, source: 'github', what: 'a reply', ticket: { type: 'issue', project: repo, id: Number(n) }, reply: r.name };
    let link;
    try { link = await postToPR({ repo, pr: Number(n), body: signed(plainSections(r.text)), login: board.githubLogin }); }
    catch (e) { await recordPost(board.dir, { ...post, error: e.message, whole: e.whole }, now); return; }
    await markGithubIssuePosted(board.dir, r.name);
    await recordPost(board.dir, { ...post, link }, now);
  }
}
