// GitHub's raw PR data and the session's report (docs/adr/2026-11-01-2314-the-hub-reads-github-itself.md).
import { failureError, firstLine, ghFailure } from '../shared/failure.mjs';
import { gh as ghRun, PRIMARY } from '../shared/gh.mjs';
import { githubSignOffLine, withSignature } from './slack.mjs';
import { CLAUDE_MARK, isOurs } from './our-posts.mjs';

export { CLAUDE_MARK };
export const PR_VIEW_FIELDS = 'state,isDraft,reviewDecision,mergeable,mergeStateStatus,headRefOid,statusCheckRollup';
// The hub runs under the host's service manager, whose PATH may not hold gh.
const GH_PATH = '/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin';
const withPath = (env = process.env) => ({ ...env, PATH: [env.PATH, GH_PATH].filter(Boolean).join(':') });
// The status in the error body a gh api call prints, or null for a call GitHub didn't answer.
const answeredStatus = (r) => { try { return Number(JSON.parse(r.stdout).status) || null; } catch { return null; } };
// A failed gh call's answer as an Error, with GitHub's limit on it when that refused the call, and refused when GitHub
// answered that it won't do it.
const ghError = (r) => {
  const { reason, whole } = ghFailure(r);
  const status = answeredStatus(r);
  return failureError(reason, whole, { limited: r.limited, refused: status >= 400 && status < 500 });
};
// e, an error met reading or posting on place (a PR), naming it.
const onPlace = (place, e) => failureError(`${place}: ${e.message}`, e.whole, { limited: e.limited });

// One gh call through the gate (shared/gh.mjs), as account (its env carrying that account's token). → its JSON
async function gh(args, { env, account } = {}) {
  const r = await ghRun(args, { env: withPath(env), account, timeout: 90_000, maxBuffer: 16 * 1024 * 1024 });
  if (r.status !== 0) throw ghError(r);
  try { return JSON.parse(r.stdout); } catch (e) { throw new Error(firstLine(`unreadable output (${e.message})`)); }
}

// Every GitHub post Claude writes ends with the signature, then the marker (our-posts.mjs CLAUDE_MARK) that every
// reader takes as Claude's own.
// Words posted to GitHub as Claude end with the signature and the hidden marker, so the PR poll never reads them as the
// owner's: they go out through the owner's gh login.
export const signed = (words) => `${withSignature(words, githubSignOffLine())}\n\n${CLAUDE_MARK}`;

// gh as login when given (its token from gh's own store, read each time since it can be rotated), else as gh's active
// account. → {env, account} for gh
async function asLogin(login) {
  if (!login) return { env: process.env, account: PRIMARY };
  const r = await ghRun(['auth', 'token', '-u', login], { env: withPath() });
  const token = r.status === 0 ? r.stdout.trim() : '';
  if (!token) throw new Error(`gh has no ${login} account; run gh auth login`);
  return { env: { ...process.env, GH_TOKEN: token }, account: login };
}

// A PR's head commit, as login, for a review posted at it. → its sha
export async function prHead({ repo, pr, login }) {
  try { return (await gh(['pr', 'view', String(pr), '--repo', repo, '--json', 'headRefOid'], await asLogin(login))).headRefOid; }
  catch (e) { throw new Error(`${repo}#${pr}: ${e.message}`); }
}

// A PR's title and size for its Slack link, as login. → {title, additions, deletions, files}
export async function prSize({ repo, pr, login }) {
  try {
    const v = await gh(['pr', 'view', String(pr), '--repo', repo, '--json', 'title,additions,deletions,changedFiles'], await asLogin(login));
    return { title: v.title, additions: v.additions, deletions: v.deletions, files: v.changedFiles };
  } catch (e) { throw new Error(`${repo}#${pr}: ${e.message}`); }
}

// Posts body on PR pr of repo: a comment, or with replyTo a reply in that review comment's thread, as login. Claude's
// own words go as signed(words), a board template as marked(line). → the post's url
export async function postToPR({ repo, pr, replyTo, body, login }) {
  const as = await asLogin(login);
  const endpoint = replyTo === undefined ? `repos/${repo}/issues/${pr}/comments` : `repos/${repo}/pulls/${pr}/comments/${replyTo}/replies`;
  try { return (await gh(['api', endpoint, '-f', `body=${body}`], as)).html_url; }
  catch (e) { throw Object.assign(onPlace(`${repo}#${pr}`, e), { unsure: !e.limited && !e.refused }); }
}

// [A board post to the outside is a template](../docs/adr/2026-12-08-2345-a-board-post-to-the-outside-is-a-template.md):
// a line the board fills in carries no signature, only the marker that keeps the PR poll from reading it as the owner's.
export const marked = (line) => `${line}\n\n${CLAUDE_MARK}`;
// A commit on PR pr of repo, as a markdown link to it in the PR's commits under its short sha.
export const commitLink = ({ repo, pr, sha }) => `[${sha.slice(0, 7)}](https://github.com/${repo}/pull/${pr}/commits/${sha})`;

// The full sha of the commit on PR pr of repo's branch that sha (full or a prefix) names, as login, or null when no
// commit there does. GitHub lists at most 250 of a PR's commits.
export async function commitOnPR({ repo, pr, sha, login }) {
  const as = await asLogin(login);
  try {
    const commits = (await gh(['api', '--paginate', '--slurp', `repos/${repo}/pulls/${pr}/commits`], as)).flat();
    return commits.map((c) => c.sha).find((full) => full.startsWith(sha.toLowerCase())) ?? null;
  } catch (e) { throw new Error(`${repo}#${pr}: ${e.message}`); }
}

// Posts body as one Comment review (never an approval or a request for changes) on PR pr of repo at commit head, as
// login. → the review's url
export async function postReview({ repo, pr, head, body, login }) {
  const as = await asLogin(login);
  try { return (await gh(['api', `repos/${repo}/pulls/${pr}/reviews`, '-f', `body=${body}`, '-f', 'event=COMMENT', '-f', `commit_id=${head}`], as)).html_url; }
  catch (e) { throw onPlace(`${repo}#${pr}`, e); }
}

// The logins that collaborate on repo, as gh's active account sees them. Throws with gh's reason.
export async function collaborators(repo) {
  return (await gh(['api', '--paginate', '--slurp', `repos/${repo}/collaborators`])).flat().map((u) => u.login).sort((a, b) => a.localeCompare(b));
}

// The logins of an organization's members, as gh's active account sees them. Throws with gh's reason, as for a
// user account, which has none.
export async function orgMembers(org) {
  return (await gh(['api', '--paginate', '--slurp', `orgs/${org}/members`])).flat().map((u) => u.login);
}

// GitHub's user search for name, matched on login and name, its best matches first. Throws with gh's reason.
export async function searchGithubUsers(name, limit = 10) {
  const q = encodeURIComponent(`${name} in:login in:name type:user`);
  return ((await gh(['api', `search/users?q=${q}&per_page=${limit}`])).items || []).map((u) => u.login);
}

// A GitHub login's own spelling, or null when GitHub has no such user.
export async function githubUser(login) {
  try { return (await gh(['api', `users/${encodeURIComponent(login)}`])).login; } catch { return null; }
}

// [One hub-wide record of our own posts](../docs/adr/2026-12-14-1406-one-hub-wide-record-of-our-own-posts.md): which of
// posts, as REST gives them, are ours: login's, else gh's active account's, with the marker. gh is asked whose account it
// is only when a post carries the marker. → post => whether it is ours
async function oursAmong(posts, login) {
  if (!posts.some((p) => p.body?.includes(CLAUDE_MARK))) return () => false;
  const me = login || await githubLogin();
  return (p) => isOurs({ place: 'github', text: p.body ?? '', mine: p.user?.login === me });
}

// The reviews and comments on PR pr of repo written after the ISO time since: its reviews, and its comments and inline
// review comments written or edited since (a bot's sticky comment is edited in place), ours those kickflip posted as
// login. → [{login, at, kind: review | comment, ours}]
export async function reviewsSince({ repo, pr, since, login = undefined }) {
  const list = async (endpoint) => (await gh(['api', '--paginate', '--slurp', `repos/${repo}/${endpoint}`])).flat();
  const after = (at) => Date.parse(at) > Date.parse(since);
  try {
    const q = `?since=${encodeURIComponent(since)}`;
    const [reviews, comments, inline] = await Promise.all([list(`pulls/${pr}/reviews`), list(`issues/${pr}/comments${q}`), list(`pulls/${pr}/comments${q}`)]);
    const ours = await oursAmong([...reviews, ...comments, ...inline], login);
    return [
      ...reviews.filter((r) => after(r.submitted_at)).map((r) => ({ login: r.user?.login ?? null, at: r.submitted_at, kind: 'review', ours: ours(r) })),
      ...[...comments, ...inline].map((c) => ({ login: c.user?.login ?? null, at: c.updated_at ?? c.created_at, kind: 'comment', ours: ours(c) })).filter((c) => after(c.at)),
    ].sort((a, b) => String(a.at).localeCompare(String(b.at)));
  } catch (e) { throw new Error(`${repo}#${pr}: ${e.message}`); }
}

// docs/adr/2026-11-25-0000-an-incoming-review-leads-with-the-boards-overlap.md
// What a review of PR pr of repo reads first, as login: its title, author, head, base branch and the commit it branched
// from main at (GitHub's merge base), every file it changes (a rename's old path too), its CI still running, and every
// review, comment and inline comment already on it, each marked bot when an app wrote it and ours when kickflip did.
// → {title, author, head, base, mergeBase, files, pending, said: [{kind, login, bot, ours, at, state?, path?, line?, body, url}]}
export async function prForReview({ repo, pr, login }) {
  const as = await asLogin(login);
  const list = async (endpoint) => (await gh(['api', '--paginate', '--slurp', `repos/${repo}/${endpoint}`], as)).flat();
  try {
    const view = await gh(['pr', 'view', String(pr), '--repo', repo, '--json', 'title,author,baseRefName,headRefOid,statusCheckRollup'], as);
    const [changed, reviews, comments, inline, compare] = await Promise.all([
      list(`pulls/${pr}/files`), list(`pulls/${pr}/reviews`), list(`issues/${pr}/comments`), list(`pulls/${pr}/comments`),
      gh(['api', `repos/${repo}/compare/${encodeURIComponent(view.baseRefName)}...${view.headRefOid}`, '--jq', '{sha: .merge_base_commit.sha}'], as),
    ]);
    const ours = await oursAmong([...reviews, ...comments, ...inline], login);
    const by = (post) => ({ login: post.user?.login ?? null, bot: post.user?.type === 'Bot' || /\[bot\]$/.test(post.user?.login ?? ''), ours: ours(post) });
    return {
      title: view.title, author: view.author?.login ?? null, head: view.headRefOid, base: view.baseRefName, mergeBase: compare.sha,
      files: [...new Set(changed.flatMap((f) => [f.filename, f.previous_filename].filter(Boolean)))],
      pending: checksOf(view.statusCheckRollup ?? []).pending,
      said: [
        ...reviews.map((r) => ({ kind: 'review', ...by(r), at: r.submitted_at, state: r.state, body: r.body ?? '', url: r.html_url })),
        ...comments.map((c) => ({ kind: 'comment', ...by(c), at: c.updated_at ?? c.created_at, body: c.body ?? '', url: c.html_url })),
        ...inline.map((c) => ({ kind: 'inline', ...by(c), at: c.updated_at ?? c.created_at, path: c.path, line: c.line ?? null, body: c.body ?? '', url: c.html_url })),
      ].sort((a, b) => String(a.at).localeCompare(String(b.at))),
    };
  } catch (e) { throw new Error(`${repo}#${pr}: ${e.message}`); }
}

// Marks a draft PR ready for review as gh's active account, the one the finish opened it with (board/finish.mjs).
// Throws with gh's reason when GitHub refuses.
export async function markReady({ repo, pr }) {
  const r = await ghRun(['pr', 'ready', String(pr), '--repo', repo], { env: withPath(), timeout: 90_000 });
  if (r.status !== 0) throw ghError(r);
}

// Brings PR pr of repo, whose head is head, up to date with its base by GitHub's own update, a merge commit GitHub makes
// on its branch once it has answered. Throws with gh's reason, refused when GitHub won't (ghError).
export async function updateBranch({ repo, pr, head }) {
  await gh(['api', '-X', 'PUT', `repos/${repo}/pulls/${pr}/update-branch`, '-f', `expected_head_sha=${head}`]);
}

// Commit sha of repo: its parents' shas, and whether GitHub made it itself, as its branch update does: signed by GitHub
// as its own committer. → {parents, byGitHub}
export async function commitOf({ repo, sha }) {
  const { parents, committer, commit } = await gh(['api', `repos/${repo}/commits/${sha}`]);
  return { parents: parents.map((p) => p.sha), byGitHub: committer?.login === 'web-flow' && commit.verification.verified };
}

// Requests login's review on PR pr of repo, as gh's active account. A failure throws with GitHub's reason, refused when
// GitHub answered that this request can't be made (the status its error body carries), rather than failing to answer it.
export const requestReview = ({ repo, pr, login }) => reviewersCall(repo, pr, ['-f', `reviewers[]=${login}`]);
// Withdraws the request for login's review. A failure throws as requestReview's does.
export const withdrawReview = ({ repo, pr, login }) => reviewersCall(repo, pr, ['-X', 'DELETE', '-f', `reviewers[]=${login}`]);
// The logins whose review PR pr of repo asks for now, in lower case. GitHub takes one off as they review.
export const requestedLogins = async ({ repo, pr }) => JSON.parse(await reviewersCall(repo, pr, [])).users.map((u) => u.login.toLowerCase());

async function reviewersCall(repo, pr, args) {
  const r = await ghRun(['api', `repos/${repo}/pulls/${pr}/requested_reviewers`, ...args], { env: withPath(), timeout: 90_000 });
  if (r.status === 0) return r.stdout;
  let answer = null;
  try { answer = JSON.parse(r.stdout); } catch {}
  const { reason, whole } = ghFailure(r);
  throw failureError(firstLine(answer?.message) || reason, [whole?.trim(), answer && r.stdout.trim()].filter(Boolean).join('\n'), { refused: !r.limited && [403, 404, 422].includes(Number(answer?.status)) });
}

// docs/adr/2026-11-28-0128-a-check-is-its-newest-run.md: a status check rollup lists every run on the head commit, a
// rerun's replaced ones too, and a check is only its newest run, as GitHub's checks view reads it. A check run is its
// workflow and name, a status its context; the newest is the latest startedAt, a run not yet started newest of all.
const startOf = (c) => (c.startedAt ? Date.parse(c.startedAt) : Infinity);
function latestRuns(rollup) {
  const newest = new Map();
  for (const c of rollup) {
    const check = JSON.stringify([c.workflowName ?? '', c.name || c.context || '']);
    if (!newest.has(check) || startOf(c) >= startOf(newest.get(check))) newest.set(check, c);
  }
  return [...newest.values()];
}
// A check's run read one way by every reader of the rollup: failed, pending, or else passed or skipped.
const FAILED = ['FAILURE', 'ERROR', 'CANCELLED', 'TIMED_OUT', 'ACTION_REQUIRED', 'STARTUP_FAILURE'];
const conclusionOf = (c) => (c.conclusion || c.state || '').toUpperCase();
const failed = (c) => FAILED.includes(conclusionOf(c));
const pendingRun = (c) => !failed(c) && ((c.status && c.status.toUpperCase() !== 'COMPLETED') || ['PENDING', 'EXPECTED'].includes(conclusionOf(c)));

// Whether a PR's checks all passed: each check's newest run completed as a success, neutral or skip, and each status
// context's a success. A PR with no checks has nothing to fail.
export const checksPassed = (rollup) => latestRuns(rollup).every((c) => (c.__typename === 'StatusContext'
  ? c.state === 'SUCCESS' : c.status === 'COMPLETED' && ['SUCCESS', 'NEUTRAL', 'SKIPPED'].includes(c.conclusion)));

// The PR's view, its reviews, and unless comments is false its comments since the ISO time since, each review and comment
// as REST gives it with ours: whether kickflip posted it as login.
export async function fetchPR({ repo, pr, since, comments = true, login = undefined }) {
  let view;
  try { view = await gh(['pr', 'view', String(pr), '--repo', repo, '--json', PR_VIEW_FIELDS]); }
  catch (e) { throw onPlace(`${repo}#${pr}`, e); }
  // A list GitHub can't give throws like the view does, so no caller reads a PR's reviews as none.
  const list = (endpoint) => gh(['api', '--paginate', '--slurp', `repos/${repo}/${endpoint}`]).then((pages) => pages.flat())
    .catch((e) => { throw onPlace(`${repo}#${pr}`, e); });
  const none = Promise.resolve([]);
  const [issueComments, reviewComments, reviews] = await Promise.all([
    comments ? list(`issues/${pr}/comments?since=${encodeURIComponent(since)}`) : none,
    comments ? list(`pulls/${pr}/comments?since=${encodeURIComponent(since)}`) : none,
    list(`pulls/${pr}/reviews`),
  ]);
  const ours = await oursAmong([...issueComments, ...reviewComments, ...reviews], login);
  const tagged = (posts) => posts.map((p) => ({ ...p, ours: ours(p) }));
  return { view, issueComments: tagged(issueComments), reviewComments: tagged(reviewComments), reviews: tagged(reviews) };
}

// The hub's check reads every PR in GraphQL queries of PR_BATCH, about half a point a PR, with no REST call
// (docs/adr/2026-11-04-0226-the-hub-checks-every-minute-while-youre-here-and-every-5-when-away.md). GraphQL has no `since`,
// so each PR brings its last 50 comments, reviews and review threads of 20 comments, and reportOf filters them by time.
const AUTHOR = 'author { __typename login }';
// A post's author, and who they are to its repo.
const POSTER = `${AUTHOR} authorAssociation`;
// Title, size and whether anyone approved are for the PR's Slack link and its reactions; url, merge
// time, branch, update time and each reviewer's latest state are for the board's badges, and its base and its tip for its fix runs
// (docs/adr/2026-11-09-1556-boards-read-pr-state-from-the-hubs-check.md). Each inline comment's review folds it into that review's one wait
// ([A review and its inline comments are one wait](../docs/adr/2026-12-10-0254-a-review-and-its-inline-comments-are-one-wait.md)).
// The PR's author is for review-requests.mjs, which never asks them.
const PR_QUERY_FIELDS = `state isDraft reviewDecision mergeable mergeStateStatus headRefOid title additions deletions changedFiles url mergedAt headRefName baseRefName baseRef { target { oid } } updatedAt ${AUTHOR}`
  + ` latestReviews(first: 50) { nodes { state ${AUTHOR} } }`
  + ' commits(last: 1) { nodes { commit { statusCheckRollup { contexts(first: 50) { nodes { __typename ... on CheckRun { name status conclusion startedAt checkSuite { workflowRun { workflow { name } } } } ... on StatusContext { context state createdAt } } } } } } }'
  + ` comments(last: 50) { nodes { databaseId ${POSTER} createdAt body url } }`
  + ` reviews(last: 50) { nodes { databaseId ${POSTER} submittedAt body state url } }`
  + ` reviewThreads(last: 50) { nodes { comments(first: 20) { nodes { databaseId ${POSTER} createdAt body url path line replyTo { databaseId } pullRequestReview { databaseId } } } } }`;

// gh api graphql answers a query that partly failed with its data and errors on stdout and a non-zero exit. A query
// with no data throws, its reason gh's first line, for the board's GitHub link to name.
async function graphql(query) {
  const r = await ghRun(['api', 'graphql', '-f', `query=${query}`], { env: withPath(), timeout: 90_000, maxBuffer: 64 * 1024 * 1024 });
  let body = null;
  try { body = JSON.parse(r.stdout); } catch {}
  if (body?.data) return body;
  const reason = r.status !== 0 ? ghFailure(r).reason : 'unreadable output';
  throw Object.assign(new Error(`GitHub query: ${reason}`), { reason });
}

// REST's login for a GraphQL author: a bot's ends in [bot], as reportOf reads it.
const user = (a) => (a?.login ? { login: a.__typename === 'Bot' ? `${a.login}[bot]` : a.login } : null);

// A GraphQL rollup entry in gh pr view's shape, as fetchPR reads it: a check run's workflow name and a status's time
// as its startedAt.
function restRun({ checkSuite, createdAt, ...c }) {
  if (c.__typename === 'StatusContext') return { ...c, startedAt: createdAt ?? null };
  return { ...c, startedAt: c.startedAt ?? null, workflowName: checkSuite?.workflowRun?.workflow?.name ?? '' };
}

// A PR's CI for the board's badges, from each check's newest run: {total, fail, pending, state: fail | pending | pass | none}.
function checksOf(rollup) {
  const latest = latestRuns(rollup);
  const fail = latest.filter(failed).length, pending = latest.filter(pendingRun).length;
  return { total: latest.length, fail, pending, state: fail ? 'fail' : pending ? 'pending' : latest.length ? 'pass' : 'none' };
}

// docs/adr/2026-11-05-1000-the-poll-links-a-pr-opened-by-hand-on-a-cards-branch.md: each repo also lists its newest 100 open PRs'
// head branches, for the poll to link a PR opened by hand on a card's branch.
const OPEN_QUERY_FIELDS = 'pullRequests(states: OPEN, first: 100, orderBy: {field: CREATED_AT, direction: DESC}) { nodes { number headRefName isCrossRepository } }';

// docs/adr/2026-11-27-2345-a-board-pulls-in-open-github-issues-no-task-names.md: a repo a board pulls issues from also lists
// its newest 100 open issues, for tickets/issue-pull.mjs, with how many are open in all.
export const ISSUES_LISTED = 100;
// Every open issue of repo, paged: the tickets "#n" of its open issues, pull requests left out. Throws with gh's reason.
export async function openIssueNumbers(repo) {
  const pages = await gh(['api', '--paginate', '--slurp', `repos/${repo}/issues?state=open&per_page=100`]);
  return new Set(pages.flat().filter((issue) => !issue.pull_request).map((issue) => `#${issue.number}`));
}
const ISSUE_QUERY_FIELDS = `issues(states: OPEN, first: ${ISSUES_LISTED}, orderBy: {field: CREATED_AT, direction: DESC}) { totalCount nodes { number title url createdAt author { login } authorAssociation assignees(first: 10) { nodes { login } } } }`;

// [GitHub issues join the ticket feed](../docs/adr/2026-12-09-0152-github-issues-join-the-ticket-feed.md): a repo whose
// issues someone listens to (tickets/github-comments.mjs) lists its issues updated since the oldest listener's mark,
// newest first, each with its last FEED_COMMENTS comments; a comment updates its issue, so a new comment's issue is
// among them. The issues connection holds no PR, whose comments stay with the PR flow. Nothing updated since the mark is
// dropped: a page of FEED_ISSUES with more after it is read on by its cursor, and an issue whose comments go on before
// the oldest it brought, that oldest still after the mark, has its earlier comments read, one more query a round for
// every repo and issue still short.
// [The ticket feed carries state, assignee and title changes](../docs/adr/2026-12-09-0224-the-ticket-feed-carries-state-assignee-and-title-changes.md):
// each issue brings its last FEED_EVENTS title, assignee and state events too, read on no further.
export const FEED_ISSUES = 50;
export const FEED_COMMENTS = 50;
export const FEED_EVENTS = 20;
const COMMENT_FIELDS = `pageInfo { hasPreviousPage startCursor } nodes { databaseId ${POSTER} createdAt body url }`;
const ASSIGNEE = 'assignee { ... on User { login } ... on Bot { login } ... on Mannequin { login } ... on Organization { login } }';
const EVENT_FIELDS = `timelineItems(last: ${FEED_EVENTS}, itemTypes: [RENAMED_TITLE_EVENT, ASSIGNED_EVENT, UNASSIGNED_EVENT, CLOSED_EVENT, REOPENED_EVENT]) { nodes { __typename ... on Node { id }`
  + ' ... on RenamedTitleEvent { createdAt actor { login } previousTitle currentTitle }'
  + ` ... on AssignedEvent { createdAt actor { login } ${ASSIGNEE} } ... on UnassignedEvent { createdAt actor { login } ${ASSIGNEE} }`
  + ' ... on ClosedEvent { createdAt actor { login } stateReason } ... on ReopenedEvent { createdAt actor { login } } } }';
const feedFields = (since, after) => `issues(first: ${FEED_ISSUES}, orderBy: {field: UPDATED_AT, direction: DESC}, filterBy: {since: ${JSON.stringify(since)}}${after ? `, after: ${JSON.stringify(after)}` : ''}) { pageInfo { hasNextPage endCursor } nodes { number title url createdAt author { login } authorAssociation body comments(last: ${FEED_COMMENTS}) { ${COMMENT_FIELDS} } ${EVENT_FIELDS} } }`;
// A timeline event as the feed's change: {field: title | assignee | state, from, to, login: its actor's or null, at,
// ours: whether kickflip made it, by the event's noted id (our-posts.mjs)}, a state open, closed, or closed as the reason
// GitHub gives when it isn't completed (closed as not planned).
const changeOf = (e) => {
  const closed = e.stateReason && e.stateReason !== 'COMPLETED' ? `closed as ${e.stateReason.toLowerCase().replace(/_/g, ' ')}` : 'closed';
  const [field, from, to] = {
    RenamedTitleEvent: ['title', e.previousTitle, e.currentTitle],
    AssignedEvent: ['assignee', null, e.assignee?.login],
    UnassignedEvent: ['assignee', e.assignee?.login, null],
    ClosedEvent: ['state', 'open', closed],
    ReopenedEvent: ['state', 'closed', 'open'],
  }[e.__typename];
  return { field, from: from ?? null, to: to ?? null, login: e.actor?.login ?? null, at: e.createdAt, ours: isOurs({ place: 'github', id: e.id }) };
};
const repoAlias = (alias, repo, fields) => {
  const [owner, name] = repo.split('/');
  return `${alias}: repository(owner: ${JSON.stringify(owner)}, name: ${JSON.stringify(name)}) { ${fields} }`;
};
const feedAlias = ({ repo, since, after }, i) => repoAlias(`feed${i}`, repo, feedFields(since, after));
const olderAlias = ({ repo, number, before }, i) => repoAlias(`older${i}`, repo, `issue(number: ${Number(number)}) { comments(last: ${FEED_COMMENTS}, before: ${JSON.stringify(before)}) { ${COMMENT_FIELDS} } }`);

// [The hub reads PRs in batches](../docs/adr/2026-12-17-1154-the-hub-reads-prs-in-batches.md): the most PRs one query
// asks for. Every board's PRs in one query ran past GitHub's time limit, and its 504 missed them all.
export const PR_BATCH = 10;
const prAlias = ({ repo, pr }, i) => repoAlias(`pr${i}`, repo, `pullRequest(number: ${Number(pr)}) { ${PR_QUERY_FIELDS} }`);

// prs: [{repo, pr}], each once; repos: [owner/name], each once; issueRepos: [owner/name], each once, the repos to list open
// issues of; feeds: [{repo, since}], each repo once, the repos to read the issue feed of; logins: the boards' own, whose
// marked posts are ours beside those of the account the query runs as. → {login: the account's, rate:
// {remaining, resetAt} after the last query, results, open, issues, feeds}, results lined up with prs, each fetchPR's
// shape {view, issueComments, reviewComments, reviews}, or {error, reason: GitHub's} for a PR GitHub didn't answer;
// open maps each repo GitHub answered
// to its open PRs [{number, headRefName, isCrossRepository}]; issues maps each issue repo GitHub answered to {total,
// nodes: [{number, title, url, createdAt, author, assignees}]}, newest first; feeds maps each feed repo GitHub answered
// to its issues [{number, title, url, createdAt, author: login, ours, comments: [{id, login, at, body, url, ours}],
// changes: [{field, from, to, login, at, ours}] (changeOf)}], every page of
// them: a repo whose later page GitHub didn't answer is left out, as unread.
// The repos' reads go in a query of their own, which throws when it fails as a whole; the PRs follow, PR_BATCH a query.
// A batch that fails as a whole is asked again once as two halves (a one-PR batch as itself), and each PR of a half that
// fails again gets the query's reason, as one error the batch's PRs share.
export async function fetchPRs(prs, repos = [], issueRepos = [], feeds = [], logins = []) {
  const aliases = [];
  repos.forEach((repo, i) => {
    const [owner, name] = repo.split('/');
    aliases.push(`open${i}: repository(owner: ${JSON.stringify(owner)}, name: ${JSON.stringify(name)}) { ${OPEN_QUERY_FIELDS} }`);
  });
  issueRepos.forEach((repo, i) => {
    const [owner, name] = repo.split('/');
    aliases.push(`issues${i}: repository(owner: ${JSON.stringify(owner)}, name: ${JSON.stringify(name)}) { ${ISSUE_QUERY_FIELDS} }`);
  });
  feeds.forEach((feed, i) => aliases.push(feedAlias(feed, i)));
  const { data } = await graphql(`query { viewer { login } rateLimit { remaining resetAt } ${aliases.join(' ')} }`);
  let rate = data.rateLimit ?? null;
  const open = Object.fromEntries(repos.flatMap((repo, i) => (data[`open${i}`]?.pullRequests ? [[repo, data[`open${i}`].pullRequests.nodes]] : [])));
  const issues = Object.fromEntries(issueRepos.flatMap((repo, i) => (data[`issues${i}`]?.issues ? [[repo, { total: data[`issues${i}`].issues.totalCount, nodes: data[`issues${i}`].issues.nodes }]] : [])));
  const mine = new Set([data.viewer?.login, ...logins].filter(Boolean));
  const ours = (post) => isOurs({ place: 'github', text: post.body ?? '', mine: mine.has(post.author?.login) });
  const commentsOf = (page) => (page?.nodes ?? []).map((c) => ({ id: c.databaseId ?? null, login: user(c.author)?.login ?? null, association: c.authorAssociation ?? null, at: c.createdAt ?? null, body: c.body ?? '', url: c.url ?? null, ours: ours(c) }));
  // An issue's comments still short: a page that goes on before its oldest, which is after the mark. → the next read, or none
  const shortOf = (feed, issue, page) => (page?.pageInfo?.hasPreviousPage && issue.comments[0]?.at > feed.since ? [{ ...feed, issue, before: page.pageInfo.startCursor }] : []);
  const fed = {};
  // Reads asked by alias(read, i) in one query a round, take(read, answer) giving the reads that follow, until none
  // does; a read GitHub doesn't answer leaves its repo out, as unread.
  const rounds = async (reads, alias, take) => {
    while (reads.length) {
      let answer;
      try { answer = (await graphql(`query { ${reads.map(alias).join(' ')} }`)).data; } catch { answer = {}; }
      reads = reads.flatMap((read, i) => take(read, answer, i));
    }
  };
  // Each answered page's issues, and the feeds with a page after it, and the issues short of comments.
  const short = [];
  const takePage = (feed, answer, i) => {
    const page = answer[`feed${i}`]?.issues;
    if (!page) { delete fed[feed.repo]; return []; }
    const got = page.nodes.map((n) => ({ number: n.number, title: n.title, url: n.url, createdAt: n.createdAt, author: n.author?.login ?? null, association: n.authorAssociation ?? null, ours: ours(n), comments: commentsOf(n.comments), changes: (n.timelineItems?.nodes ?? []).map(changeOf) }));
    page.nodes.forEach((n, k) => short.push(...shortOf(feed, got[k], n.comments)));
    fed[feed.repo] = [...(fed[feed.repo] || []), ...got];
    return page.pageInfo?.hasNextPage ? [{ ...feed, after: page.pageInfo.endCursor }] : [];
  };
  const firstPages = feeds.flatMap((feed, i) => takePage(feed, data, i));
  await rounds(firstPages, feedAlias, takePage);
  await rounds(short.filter((read) => fed[read.repo]), (read, i) => olderAlias({ ...read, number: read.issue.number }, i), (read, answer, i) => {
    const page = answer[`older${i}`]?.issue?.comments;
    if (!page) { delete fed[read.repo]; return []; }
    read.issue.comments.unshift(...commentsOf(page));
    return fed[read.repo] ? shortOf(read, read.issue, page) : [];
  });
  // Each PR of batch as GitHub answered it, a pullRequest node or {error, reason}; throws when the query fails as a whole.
  const ask = async (batch) => {
    const { data, errors = [] } = await graphql(`query { rateLimit { remaining resetAt } ${batch.map(prAlias).join(' ')} }`);
    rate = data.rateLimit ?? rate;
    return batch.map(({ repo, pr }, i) => {
      if (data[`pr${i}`]?.pullRequest) return data[`pr${i}`].pullRequest;
      const reason = errors.find((e) => e.path?.[0] === `pr${i}`)?.message || 'GitHub did not answer for it';
      return { error: `${repo}#${pr}: ${reason}`, reason };
    });
  };
  const unanswered = (batch, e) => {
    const reason = e.reason ?? e.message;
    const error = `GitHub didn't answer for ${batch.map(({ repo, pr }) => `${repo}#${pr}`).join(', ')}: ${reason}`;
    return batch.map(() => ({ error, reason }));
  };
  const nodes = [];
  for (let from = 0; from < prs.length; from += PR_BATCH) {
    const batch = prs.slice(from, from + PR_BATCH);
    try { nodes.push(...await ask(batch)); continue; } catch {}
    const half = Math.ceil(batch.length / 2);
    for (const part of batch.length > 1 ? [batch.slice(0, half), batch.slice(half)] : [batch]) {
      try { nodes.push(...await ask(part)); } catch (e) { nodes.push(...unanswered(part, e)); }
    }
  }
  const results = nodes.map((p) => {
    if (p.error) return p;
    const comment = (c) => ({ id: c.databaseId ?? null, user: user(c.author), author_association: c.authorAssociation ?? null, created_at: c.createdAt ?? null, body: c.body ?? null, html_url: c.url ?? null, ours: ours(c) });
    const reviewComments = (p.reviewThreads?.nodes ?? []).flatMap((t) => t.comments?.nodes ?? []).map((c) => ({ ...comment(c), path: c.path ?? null, line: c.line ?? null, in_reply_to_id: c.replyTo?.databaseId ?? null, pull_request_review_id: c.pullRequestReview?.databaseId ?? null }));
    return {
      view: { state: p.state, isDraft: p.isDraft, reviewDecision: p.reviewDecision, mergeable: p.mergeable, mergeStateStatus: p.mergeStateStatus, headRefOid: p.headRefOid,
        statusCheckRollup: (p.commits?.nodes?.[0]?.commit?.statusCheckRollup?.contexts?.nodes ?? []).map(restRun),
        title: p.title ?? null, additions: p.additions ?? null, deletions: p.deletions ?? null, changedFiles: p.changedFiles ?? null,
        author: user(p.author)?.login ?? null,
        approved: (p.latestReviews?.nodes ?? []).some((r) => r.state === 'APPROVED' && r.author?.__typename !== 'Bot'),
        url: p.url ?? null, mergedAt: p.mergedAt ?? null, headRefName: p.headRefName ?? null, baseRefName: p.baseRefName ?? null, baseTip: p.baseRef?.target?.oid ?? null, updatedAt: p.updatedAt ?? null,
        reviews: Object.fromEntries((p.latestReviews?.nodes ?? []).filter((r) => r.author?.login).map((r) => [r.author.login, r.state])) },
      issueComments: (p.comments?.nodes ?? []).map(comment),
      reviewComments,
      reviews: (p.reviews?.nodes ?? []).map((r) => ({ id: r.databaseId ?? null, user: user(r.author), author_association: r.authorAssociation ?? null, submitted_at: r.submittedAt ?? null, body: r.body ?? null, state: r.state ?? null, html_url: r.url ?? null, ours: ours(r) })),
    };
  });
  return { login: data.viewer?.login ?? null, rate, results, open, issues, feeds: fed };
}

// [Only a repo's owner, members and collaborators wake an agent from GitHub](../docs/adr/2027-01-01-1445-only-a-repos-own-people-wake-an-agent-from-github.md)
// Whether GitHub's authorAssociation puts a post's author outside its repo, one GitHub gives none for with them. The
// owner's own login and Codex's bot are never asked about.
const INSIDE = ['OWNER', 'MEMBER', 'COLLABORATOR'];
export const fromOutside = (association) => !INSIDE.includes(association);
// A GitHub login as a thread line's author: one that spells the owner's or an agent's own name takes an @, so it never
// reads as them.
export const authorName = (login) => (['love', 'claude', 'builder', 'external'].includes(login.toLowerCase()) ? `@${login}` : login);

// The report of a PR as fetchPR or fetchPRs read it, for a board whose login is me: ours under another login reads as
// that login's. An outsider's comment or review carries outsider.
export function reportOf({ view, issueComments, reviewComments, reviews }, { pr, since, me }) {
  const comment = (c, kind) => ({ kind, id: c.id ?? null, login: c.user?.login ?? null, at: c.created_at ?? null, body: c.body ?? null, ours: c.ours, association: c.author_association });
  const events = [
    ...issueComments.map((c) => ({ ...comment(c, 'issue_comment'), url: c.html_url ?? null })),
    ...reviewComments.map((c) => ({ ...comment(c, 'review_comment'), path: c.path ?? null, line: c.line ?? null, in_reply_to: c.in_reply_to_id ?? null, review_id: c.pull_request_review_id ?? null, url: c.html_url ?? null })),
    ...reviews.map((r) => ({ kind: 'review', id: r.id ?? null, login: r.user?.login ?? null, at: r.submitted_at ?? null, body: r.body ?? null, state: r.state ?? null, url: r.html_url ?? null, ours: r.ours, association: r.author_association })),
  ].filter((e) => e.at != null && e.at > since).map(({ ours, association, ...e }) => {
    const who = e.login === me ? (ours ? 'me' : 'user')
      : /codex.*\[bot\]$/.test(e.login) ? 'codex' : /\[bot\]$|^linear/.test(e.login) ? 'bot' : 'reviewer';
    return { ...e, who, ...(who === 'reviewer' && fromOutside(association) ? { outsider: true } : {}) };
  }).filter((e) => e.who !== 'me' && e.who !== 'bot').sort((a, b) => a.at < b.at ? -1 : a.at > b.at ? 1 : 0);
  const checks = view.statusCheckRollup ?? [];
  const latest = latestRuns(checks);
  return {
    pr: Number(pr), state: view.state ?? null, isDraft: view.isDraft ?? null, reviewDecision: view.reviewDecision ?? null,
    mergeable: view.mergeable ?? null, mergeStateStatus: view.mergeStateStatus ?? null, head: view.headRefOid?.slice(0, 10) ?? null,
    failing: latest.filter(failed).map((c) => c.name || c.context || null),
    pending: latest.filter(pendingRun).length, events,
    title: view.title ?? null, additions: view.additions ?? null, deletions: view.deletions ?? null, files: view.changedFiles ?? null,
    approved: Boolean(view.approved),
    // The board's badges (fetchPRs; a REST fetchPR view has none but the CI and the full head).
    url: view.url ?? null, mergedAt: view.mergedAt ?? null, headRefName: view.headRefName ?? null, headRefOid: view.headRefOid ?? null,
    baseRefName: view.baseRefName ?? null, baseTip: view.baseTip ?? null, updatedAt: view.updatedAt ?? null, checks: checksOf(checks), reviews: view.reviews ?? {},
  };
}

// The GitHub reads and the one write a session following issues makes (tickets/subscriptions.mjs), through gh's active
// account: whether repo exists, its issue n as it is now ({pull: whether it is a PR's number, title, state: open or
// closed, assignees: [login], url}, or null for none), and a comment on issue n of repo. → for comment, the comment's id
export const githubIssues = {
  repo: async (repo) => { try { await gh(['api', `repos/${repo}`]); return true; } catch { return false; } },
  issue: async (repo, n) => {
    let i;
    try { i = await gh(['api', `repos/${repo}/issues/${n}`]); } catch { return null; }
    return { pull: Boolean(i.pull_request), title: i.title, state: i.state, assignees: (i.assignees || []).map((a) => a.login), url: i.html_url };
  },
  comment: async (repo, n, body) => {
    try { return String((await gh(['api', `repos/${repo}/issues/${n}/comments`, '-f', `body=${body}`])).id); }
    catch (e) { throw new Error(`${repo}#${n}: ${e.message}`); }
  },
};

export async function githubLogin({ env } = {}) {
  const user = await gh(['api', 'user'], { env });
  if (typeof user?.login !== 'string' || !user.login) throw new Error('gh api user: missing login');
  return user.login;
}
