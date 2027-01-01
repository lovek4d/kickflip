import fs from 'node:fs';
import path from 'node:path';
import { PR_VIEW_FIELDS } from '../hub/pr-report.mjs';

// n is a PR number, answered in any repo, or owner/repo#n, answered only in that repo and ahead of the bare number.
const write = (dir, folder, n, value) => {
  const file = path.join(dir, folder, `${String(n).replace(/[/#]/g, '__')}.json`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value));
};
export const writePR = (dir, n, value) => write(dir, 'pr', n, value);
export const writeIssueComments = (dir, n, value) => write(dir, 'issue-comments', n, value);
export const writeReviewComments = (dir, n, value) => write(dir, 'review-comments', n, value);
export const writeReviews = (dir, n, value) => write(dir, 'reviews', n, value);
// [{filename, previous_filename?}]: the files PR n changes, as gh api repos/<repo>/pulls/<n>/files lists them.
export const writePRFiles = (dir, n, value) => write(dir, 'pr-files', n, value);
// [{sha}]: the commits on PR n's branch, as gh api repos/<repo>/pulls/<n>/commits lists them.
export const writePRCommits = (dir, n, value) => write(dir, 'pr-commits', n, value);
// {sha}: the merge base gh api repos/<repo>/compare/<base>...<head> answers for PR n's head (keyed by n).
export const writeMergeBase = (dir, n, sha) => write(dir, 'merge-base', n, { sha });
// {status, message}: gh api -X PUT repos/<repo>/pulls/<n>/update-branch is refused with GitHub's answer; null lets it through.
export const writeUpdateBranch = (dir, n, value) => write(dir, 'update-branch', n, value);
// {parents: [{sha}], committer: {login}, commit: {verification: {verified}}}: what gh api repos/<repo>/commits/<sha> answers.
export const writeCommit = (dir, sha, value) => write(dir, 'commit', sha, value);
// {error}: gh pr merge <n> fails, printing error.
export const writeMerge = (dir, n, value) => write(dir, 'merge', n, value);
// What gh pr view <n> --json title,body,commits answers, for a merge's squash message.
const SQUASH_SOURCE = { title: 'feat: the work', body: 'Checked it.', commits: [{ messageBody: 'Refs: A1\nCo-Authored-By: Claude <noreply@anthropic.com>' }] };
// {error}: gh pr ready <n> fails, printing error.
export const writeReady = (dir, n, value) => write(dir, 'ready', n, value);
// [login]: the reviewers PR n asks for now, as gh api repos/<repo>/pulls/<n>/requested_reviewers lists them.
export const writeRequested = (dir, n, value) => write(dir, 'requested', n, value);
// {status, message}: a review request for login, or its withdrawal, fails with GitHub's answer; null lets it go through.
export const writeReviewRequestFail = (dir, login, value) => write(dir, 'review-request-fail', login, value);
// [{number, headRefName, isCrossRepository}]: the PRs opened in repo by someone else as gh pr create runs, which fails
// and leaves them its open PRs (writeOpen).
export const writeOpenedMeanwhile = (dir, repo, value) => write(dir, 'opened-meanwhile', repo, value);
// [{number, headRefName, isCrossRepository}]: the open PRs the GraphQL query lists for repo (owner/name).
export const writeOpen = (dir, repo, value) => write(dir, 'open', repo, value);
// [{number, title, url, createdAt, author: {login}, assignees: {nodes: [{login}]}}]: the open issues the GraphQL query lists
// for repo (owner/name), newest first.
export const writeIssues = (dir, repo, value) => write(dir, 'issues', repo, value);
// [{number, title, url, createdAt, author: {login}, comments: [{id, user: {login}, created_at, body, html_url}], timeline?}]: the
// issues of repo (owner/name) the GraphQL query's feed lists as updated since its mark, each with its comments and
// timeline?: [{__typename, createdAt, actor: {login}, ...}], its title, assignee and state events as GraphQL's
// timelineItems gives them, the last 20 answered; none
// without a fixture, and {fail: true} answers that GitHub can't resolve the repo; {nodes, failAfter: true} answers the
// first page and fails every later one. The query pages them by its first and after.
export const writeIssueFeed = (dir, repo, value) => write(dir, 'issue-feed', repo, value);
// [[run]]: what gh run list --repo <repo> answers, one list per call, the last again for every later call; each run as
// --json ../shared/ci-runs.mjs RUN_FIELDS gives it.
export const writeRuns = (dir, repo, answers) => write(dir, 'runs', repo, answers);
export const writeUser = (dir, value) => write(dir, '', 'user', value);
// error: every comment or reply posted with gh api fails, printing it; null lets them post again.
export const writePostFail = (dir, error) => (error ? write(dir, '', 'post-fail', { error }) : fs.rmSync(path.join(dir, 'post-fail.json'), { force: true }));
// {login}: the GitHub user gh api users/<login> answers with; no file means no such user.
export const writeGithubUser = (dir, login, value = { login }) => write(dir, 'github-users', login, value);
// [{login}]: the collaborators of owner/repo.
export const writeCollaborators = (dir, repo, value) => write(dir, 'collaborators', repo.replace('/', '__'), value);
// [{login}]: the members of the organization org.
export const writeOrgMembers = (dir, org, value) => write(dir, 'org-members', org, value);
// [{login}]: the users gh api search/users answers for the name (the query's text before " in:"), as its items.
export const writeUserSearch = (dir, name, items) => write(dir, 'user-search', name, { items });
// {login: token}: the accounts gh auth token -u answers for.
export const writeAccounts = (dir, value) => write(dir, '', 'accounts', value);
const jsonl = (dir, name) => {
  try { return fs.readFileSync(path.join(dir, name), 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse); } catch { return []; }
};
export const calls = (dir) => jsonl(dir, 'calls.jsonl');
// {remaining, resetAt}: the rate limit the GraphQL query answers, or {fail: true} to fail the whole query.
export const writeRate = (dir, value) => write(dir, '', 'rate', value);
// {prs?: [owner/repo#n], over?: n, cut?: true}: a GraphQL query asking for one of prs, or for more than over PRs, times
// out as GitHub does: an HTTP 504, or with cut a body cut short.
export const writeTimeout = (dir, value) => write(dir, '', 'timeout', value);
// {core?, graphql?: reset ISO time}: GitHub's hourly limit holds those budgets, so a call spending one fails as GitHub
// answers it and gh api rate_limit shows it spent; {secondary: true}: every call that spends a budget hits the
// secondary limit, which rate_limit doesn't show.
export const writeLimit = (dir, value) => write(dir, '', 'limit', value);
// One entry per GraphQL query: the owner/repo#n of each PR it asked for, in order
// (not the repos it listed open PRs of).
export const queried = (dir) => calls(dir).filter((a) => a[0] === 'api' && a[1] === 'graphql')
  .map((a) => [...a[3].matchAll(/repository\(owner: "([^"]+)", name: "([^"]+)"\) \{ pullRequest\(number: (\d+)\)/g)].map(([, o, n, pr]) => `${o}/${n}#${pr}`));
// [{args, token}]: each call with the GH_TOKEN it ran with, or null.
export const tokens = (dir) => jsonl(dir, 'tokens.jsonl');
// GitHub's answer to the two queries of an issue edit kickflip makes (tickets/tickets.mjs): the read of the issue before
// it, and the mutation, which changes issues and adds its event to the issue's timeline unless it changed nothing.
// issues: {<number>: {state, assigned, timeline: [event], lagging?: true for a mutation whose reply lacks its event}}.
// → {data}, or null for any other query. The gh script holds its source, so it uses nothing outside itself.
export function answerIssueEdit(query, issues) {
  const type = /timelineItems\(last: 1, itemTypes: \[(\w+)\]\)/.exec(query)?.[1];
  const typename = { ASSIGNED_EVENT: 'AssignedEvent', CLOSED_EVENT: 'ClosedEvent', REOPENED_EVENT: 'ReopenedEvent' }[type];
  const read = /^query .* \{ issue\(number: (\d+)\) \{ id timelineItems/.exec(query);
  const edit = /^mutation \{ edit: (\w+)\(input: \{\w+: "I_(\d+)"/.exec(query);
  if (!typename || !(read || edit)) return null;
  const number = read ? read[1] : edit[2];
  const issue = issues[number] ||= { state: 'OPEN', timeline: [] };
  const answer = () => ({ id: `I_${number}`, timelineItems: { nodes: issue.timeline.filter((e) => e.__typename === typename).slice(-1).map((e) => ({ id: e.id })) } });
  if (read) return { data: { viewer: { id: 'U_me' }, repository: { issue: answer() } } };
  const before = answer();
  const changes = { addAssigneesToAssignable: !issue.assigned, closeIssue: issue.state !== 'CLOSED', reopenIssue: issue.state === 'CLOSED' }[edit[1]];
  if (changes) {
    if (typename === 'AssignedEvent') issue.assigned = true;
    else issue.state = typename === 'ClosedEvent' ? 'CLOSED' : 'OPEN';
    issue.timeline.push({
      __typename: typename, id: `${typename}_${number}_${issue.timeline.length + 1}`,
      ...(typename === 'AssignedEvent' ? { assignee: { login: 'owner' } } : {}),
      ...(typename === 'ClosedEvent' ? { stateReason: /stateReason: (\w+)/.exec(query)?.[1] ?? 'COMPLETED' } : {}),
    });
  }
  return { data: { edit: { issue: issue.lagging ? before : answer() } } };
}
// The issue edit a gh call makes, as [assign | close | reopen, number, a close's reason when it names one], else null.
export function issueEdit(argv) {
  const [, name, number, reason] = /^query=mutation \{ edit: (\w+)\(input: \{\w+: "I_(\d+)"(?:, stateReason: (\w+))?/.exec(argv[3] ?? '') ?? [];
  return name ? [{ addAssigneesToAssignable: 'assign', closeIssue: 'close', reopenIssue: 'reopen' }[name], Number(number), ...(reason ? [reason] : [])] : null;
}
export const issueEdits = (argvs) => argvs.map(issueEdit).filter(Boolean);
// What an injected gh runner answers to an issue edit's queries, over issues (answerIssueEdit), or null for another call.
export function issueEditRun(argv, issues = {}) {
  const answer = argv[1] === 'graphql' ? answerIssueEdit(argv[3].replace(/^query=/, ''), issues) : null;
  return answer && { status: 0, stdout: JSON.stringify(answer) };
}
// A PR's gh pr view JSON: open, mergeable and awaiting review, with any field overridden by name.
/** @param {{ head?: string, failing?: string[], pending?: number, [field: string]: any }} [view] */
export function prView({ head = 'abc1234567', failing = [], pending = 0, ...over } = {}) {
  return {
    state: 'OPEN', isDraft: false, reviewDecision: 'REVIEW_REQUIRED', mergeable: 'MERGEABLE', mergeStateStatus: 'BLOCKED', headRefOid: head,
    statusCheckRollup: [
      ...failing.map((name) => ({ __typename: 'CheckRun', name, status: 'COMPLETED', conclusion: 'FAILURE' })),
      ...Array.from({ length: pending }, (_, i) => ({ __typename: 'CheckRun', name: `ci-${i}`, status: 'IN_PROGRESS', conclusion: '' })),
    ], ...over,
  };
}
export function fakeGh(dir) {
  const bin = path.join(dir, 'bin');
  fs.mkdirSync(bin, { recursive: true });
  fs.writeFileSync(path.join(bin, 'gh'), `#!${process.execPath}
const fs = require('node:fs');
const path = require('node:path');
const dir = ${JSON.stringify(dir)};
const args = process.argv.slice(2);
fs.appendFileSync(path.join(dir, 'calls.jsonl'), JSON.stringify(args) + '\\n');
fs.appendFileSync(path.join(dir, 'tokens.jsonl'), JSON.stringify({ args, token: process.env.GH_TOKEN || null }) + '\\n');
const fail = () => { console.error('no fixture for: ' + args.join(' ')); process.exit(1); };
let limit = null;
try { limit = JSON.parse(fs.readFileSync(path.join(dir, 'limit.json'), 'utf8')); } catch {}
if (args[0] === 'api' && args[1] === 'rate_limit') {
  const budget = (b) => (limit?.[b] ? { limit: 5000, remaining: 0, reset: Math.floor(Date.parse(limit[b]) / 1000) } : { limit: 5000, remaining: 4990, reset: Math.floor(Date.now() / 1000) + 3600 });
  console.log(JSON.stringify({ resources: { core: budget('core'), graphql: budget('graphql') } }));
  process.exit(0);
}
const spends = args[0] === 'api' ? (args.slice(1).find((a) => !a.startsWith('-')) === 'graphql' ? 'graphql' : 'core')
  : ['pr', 'issue', 'repo'].includes(args[0]) ? 'graphql' : args[0] === 'run' || (args[0] === 'auth' && args[1] !== 'token') ? 'core' : null;
if (spends && limit?.secondary) { console.error('gh: You have exceeded a secondary rate limit. Please wait a few minutes before you try again. (HTTP 403)'); process.exit(1); }
if (spends && limit?.[spends]) {
  if (args[1] === 'graphql') console.log(JSON.stringify({ errors: [{ type: 'RATE_LIMITED', message: 'API rate limit already exceeded for user ID 1.' }] }));
  console.error(spends === 'graphql' ? 'GraphQL: API rate limit already exceeded for user ID 1.' : 'gh: API rate limit exceeded for user ID 1. (HTTP 403)');
  process.exit(1);
}
// The repo's own fixture for PR n, else the one for n in any repo.
const fixture = (folder, repo, n) => {
  const own = path.join(dir, folder, repo.replace('/', '__') + '__' + n + '.json');
  return fs.existsSync(own) ? own : path.join(dir, folder, n + '.json');
};
if (args.length === 4 && args[0] === 'auth' && args[1] === 'token' && args[2] === '-u') {
  let accounts = {};
  try { accounts = JSON.parse(fs.readFileSync(path.join(dir, 'accounts.json'), 'utf8')); } catch {}
  if (!accounts[args[3]]) { console.error('no oauth token found for github.com account ' + args[3]); process.exit(1); }
  console.log(accounts[args[3]]);
  process.exit(0);
}
if (args[0] === 'issue' && args.includes('--repo')) {
  const repo = args[args.indexOf('--repo') + 1];
  if (args[1] === 'create') {
    const n = fs.readFileSync(path.join(dir, 'calls.jsonl'), 'utf8').split('\\n').filter((l) => l.startsWith('["issue","create"')).length;
    console.log('https://github.com/' + repo + '/issues/' + n);
  } else if (args[1] === 'view') console.log(JSON.stringify(args[6] === 'state,assignees' ? { state: 'OPEN', assignees: [] } : { number: Number(args[2]), url: 'https://github.com/' + repo + '/issues/' + args[2], title: 'Issue ' + args[2], body: '' }));
  else if (args[1] !== 'comment') fail();
  process.exit(0);
}
if (args.length >= 6 && args[0] === 'pr' && args[1] === 'merge' && /^\\d+$/.test(args[2]) && args[3] === '--repo' && args[5] === '--squash') {
  let refused = null;
  try { refused = JSON.parse(fs.readFileSync(fixture('merge', args[4], args[2]), 'utf8')).error; } catch {}
  if (refused) { console.error(refused); process.exit(1); }
  process.exit(0);
}
if (args.length === 5 && args[0] === 'pr' && args[1] === 'ready' && /^\\d+$/.test(args[2]) && args[3] === '--repo') {
  let refused = null;
  try { refused = JSON.parse(fs.readFileSync(fixture('ready', args[4], args[2]), 'utf8')).error; } catch {}
  if (refused) { console.error(refused); process.exit(1); }
  console.log('✓ Pull request ' + args[4] + '#' + args[2] + ' is marked as "ready for review"');
  process.exit(0);
}
const updated = args.length === 6 && args[0] === 'api' && args[2] === 'PUT' && args[5].startsWith('expected_head_sha=') ? /^repos\\/([^/]+\\/[^/]+)\\/pulls\\/(\\d+)\\/update-branch$/.exec(args[3]) : null;
if (updated) {
  let refused = null;
  try { refused = JSON.parse(fs.readFileSync(fixture('update-branch', updated[1], updated[2]), 'utf8')); } catch {}
  console.log(JSON.stringify(refused ? { message: refused.message, status: String(refused.status) } : { message: 'Updating pull request branch.' }));
  if (refused) { console.error('gh: ' + refused.message + ' (HTTP ' + refused.status + ')'); process.exit(1); }
  process.exit(0);
}
// gh api repos/<repo>/pulls/<n>/requested_reviewers: writeRequested's logins for PR n.
const reviewersOf = args[0] === 'api' ? /^repos\\/([^/]+\\/[^/]+)\\/pulls\\/(\\d+)\\/requested_reviewers$/.exec(args[1]) : null;
if (reviewersOf && args.length === 2) {
  let logins = [];
  try { logins = JSON.parse(fs.readFileSync(fixture('requested', reviewersOf[1], reviewersOf[2]), 'utf8')); } catch {}
  console.log(JSON.stringify({ users: logins.map((login) => ({ login })), teams: [] }));
  process.exit(0);
}
// A review requested there with -f reviewers[]=<login>, or withdrawn with -X DELETE before it: goes through, or
// answers writeReviewRequestFail's error body as gh does, the body on stdout and its message on stderr.
if (reviewersOf && args.at(-1).startsWith('reviewers[]=') && (args.length === 4 || (args.length === 6 && args[3] === 'DELETE'))) {
  let refused = null;
  try { refused = JSON.parse(fs.readFileSync(path.join(dir, 'review-request-fail', args.at(-1).slice('reviewers[]='.length) + '.json'), 'utf8')); } catch {}
  console.log(JSON.stringify(refused ?? { number: Number(args[1].split('/')[4]) }));
  if (refused) { console.error('gh: ' + refused.message + ' (HTTP ' + refused.status + ')'); process.exit(1); }
  process.exit(0);
}
// A comment or review-comment reply posted with gh api <endpoint> -f body=…: answers the endpoint as its html_url, or
// fails while writePostFail holds an error.
if (args.length === 4 && args[0] === 'api' && args[2] === '-f' && args[3].startsWith('body=') && /^repos\\/[^/]+\\/[^/]+\\/(issues\\/\\d+\\/comments|pulls\\/\\d+\\/comments\\/\\d+\\/replies)$/.test(args[1])) {
  let refusedPost = null;
  try { refusedPost = JSON.parse(fs.readFileSync(path.join(dir, 'post-fail.json'), 'utf8')).error; } catch {}
  if (refusedPost) { console.error(refusedPost); process.exit(1); }
  const posted = fs.readFileSync(path.join(dir, 'calls.jsonl'), 'utf8').split('\\n').filter((l) => l.includes('"body=')).length;
  console.log(JSON.stringify({ html_url: 'https://github.com/' + args[1].slice('repos/'.length), id: 9000 + posted }));
  process.exit(0);
}
// A Comment review posted with gh api repos/<repo>/pulls/<n>/reviews -f body=… -f event=… -f commit_id=…: answers its html_url.
if (args.length === 8 && args[0] === 'api' && args[2] === '-f' && args[4] === '-f' && args[6] === '-f' && /^repos\\/[^/]+\\/[^/]+\\/pulls\\/\\d+\\/reviews$/.test(args[1])) {
  console.log(JSON.stringify({ html_url: 'https://github.com/' + args[1].slice('repos/'.length).replace('/pulls/', '/pull/').replace(/\\/reviews$/, '') + '#pullrequestreview-1' }));
  process.exit(0);
}
// gh run list --repo <repo> …: writeRuns' answers for repo, the nth call the nth answer and every later one the last;
// [] without a fixture.
if (args[0] === 'run' && args[1] === 'list' && args.includes('--repo')) {
  const repo = args[args.indexOf('--repo') + 1];
  let answers = [];
  try { answers = JSON.parse(fs.readFileSync(path.join(dir, 'runs', repo.replace('/', '__') + '.json'), 'utf8')); } catch {}
  const asked = fs.readFileSync(path.join(dir, 'calls.jsonl'), 'utf8').split('\\n').filter((l) => l.startsWith('["run","list"') && l.includes(JSON.stringify(repo))).length;
  console.log(JSON.stringify(answers[Math.min(asked, answers.length) - 1] ?? []));
  process.exit(0);
}
// gh api --paginate --slurp repos/<repo>/issues?state=open&per_page=100: writeIssues' issues as REST pages of 100.
const openList = args[0] === 'api' && args.includes('--paginate') && args.includes('--slurp') ? /^repos\\/([^/]+)\\/([^/]+)\\/issues\\?state=open&per_page=100$/.exec(args.at(-1)) : null;
if (openList) {
  let nodes = [];
  try { nodes = JSON.parse(fs.readFileSync(path.join(dir, 'issues', openList[1] + '__' + openList[2] + '.json'), 'utf8')); } catch {}
  const pages = [];
  for (let i = 0; i < nodes.length; i += 100) pages.push(nodes.slice(i, i + 100).map((n) => ({ number: n.number, title: n.title })));
  console.log(JSON.stringify(pages));
  process.exit(0);
}
// The hub's GraphQL queries (hub/pr-report.mjs fetchPRs), answered from the same fixtures as the REST calls: each
// aliased PR from its pr, issue-comments, review-comments and reviews fixtures, the viewer from user.json and the rate
// limit from rate.json. A PR without a fixture, or {fail: true}, comes back null with an error, as GitHub answers.
if (args.length === 4 && args[0] === 'api' && args[1] === 'graphql' && args[2] === '-f' && args[3].startsWith('query=')) {
  // An issue edit's queries, each over an open issue with no events, as no call here remembers the one before.
  const edited = (${answerIssueEdit})(args[3].slice('query='.length), {});
  if (edited) { console.log(JSON.stringify(edited)); process.exit(0); }
  const read = (file, fallback) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; } };
  const rate = read(path.join(dir, 'rate.json'), { remaining: 4990, resetAt: '2026-10-23T12:00:00Z' });
  if (rate.fail) fail();
  const timeout = read(path.join(dir, 'timeout.json'), null);
  const asked = [...args[3].matchAll(/repository\\(owner: "([^"]+)", name: "([^"]+)"\\) \\{ pullRequest\\(number: (\\d+)\\)/g)].map(([, o, n, pr]) => o + '/' + n + '#' + pr);
  if (timeout && (asked.some((pr) => (timeout.prs || []).includes(pr)) || (timeout.over != null && asked.length > timeout.over))) {
    if (timeout.cut) { process.stdout.write('{"data":{"viewer":{"login"'); console.error('unexpected end of JSON input'); }
    else console.error("HTTP 504: We couldn't respond to your request in time. (https://api.github.com/graphql)");
    process.exit(1);
  }
  const user = read(path.join(dir, 'user.json'), null);
  const author = (u) => (u?.login ? (/\\[bot\\]$/.test(u.login) ? { __typename: 'Bot', login: u.login.replace(/\\[bot\\]$/, '') } : { __typename: 'User', login: u.login }) : null);
  // A fixture that names no author_association reads as a collaborator's; null stands for none given.
  const association = (x) => (x.author_association === undefined ? 'COLLABORATOR' : x.author_association);
  const list = (folder, repo, n) => { const v = read(fixture(folder, repo, n), []); return Array.isArray(v) ? v : []; };
  const data = { viewer: user ? { login: user.login } : null, rateLimit: rate };
  const errors = [];
  for (const [, alias, owner, name] of args[3].matchAll(/(open\\d+): repository\\(owner: "([^"]+)", name: "([^"]+)"\\) \\{ pullRequests\\(/g)) {
    data[alias] = { pullRequests: { nodes: read(path.join(dir, 'open', owner + '__' + name + '.json'), []) } };
  }
  for (const [, alias, owner, name] of args[3].matchAll(/(issues\\d+): repository\\(owner: "([^"]+)", name: "([^"]+)"\\) \\{ issues\\(/g)) {
    const nodes = read(path.join(dir, 'issues', owner + '__' + name + '.json'), []);
    data[alias] = { issues: { totalCount: nodes.length, nodes: nodes.slice(0, 100).map((i) => ({ ...i, authorAssociation: association(i) })) } };
  }
  // A feed alias pages its fixture by first, from the cursor after names (the index of the page's first issue), each
  // issue with its last 50 comments, and an older alias an issue's 50 comments before the cursor (a comment's index).
  const commentPage = (comments, before) => {
    const from = Math.max(0, before - 50);
    return { pageInfo: { hasPreviousPage: from > 0, startCursor: String(from) }, nodes: comments.slice(from, before).map((c) => ({ databaseId: c.id, author: author(c.user), authorAssociation: association(c), createdAt: c.created_at, body: c.body, url: c.html_url })) };
  };
  const feedNodes = (owner, name) => { const f = read(path.join(dir, 'issue-feed', owner + '__' + name + '.json'), []); return Array.isArray(f) ? f : f.nodes || []; };
  for (const [, alias, owner, name, n, before] of args[3].matchAll(/(older\\d+): repository\\(owner: "([^"]+)", name: "([^"]+)"\\) \\{ issue\\(number: (\\d+)\\) \\{ comments\\(last: \\d+, before: "(\\d+)"\\)/g)) {
    const issue = feedNodes(owner, name).find((i) => i.number === Number(n));
    data[alias] = { issue: { comments: commentPage(issue?.comments || [], Number(before)) } };
  }
  for (const [, alias, owner, name, given] of args[3].matchAll(/(feed\\d+): repository\\(owner: "([^"]+)", name: "([^"]+)"\\) \\{ issues\\(([^)]*)\\)/g)) {
    const fixture = read(path.join(dir, 'issue-feed', owner + '__' + name + '.json'), []);
    const after = /after: "(\\d+)"/.exec(given);
    if (fixture.fail || (after && fixture.failAfter)) { data[alias] = null; errors.push({ path: [alias], message: 'Could not resolve to a Repository with the name ' + owner + '/' + name + '.' }); continue; }
    const nodes = Array.isArray(fixture) ? fixture : fixture.nodes;
    const from = after ? Number(after[1]) : 0;
    const to = from + Number(/first: (\\d+)/.exec(given)[1]);
    data[alias] = { issues: { pageInfo: { hasNextPage: to < nodes.length, endCursor: String(to) }, nodes: nodes.slice(from, to).map(({ comments = [], timeline = [], ...i }) => ({ ...i, authorAssociation: association(i), comments:commentPage(comments, comments.length), timelineItems: { nodes: timeline.slice(-20) } })) } };
  }
  for (const [, alias, owner, name, n] of args[3].matchAll(/(\\w+): repository\\(owner: "([^"]+)", name: "([^"]+)"\\) \\{ pullRequest\\(number: (\\d+)\\)/g)) {
    const repo = owner + '/' + name;
    const view = read(fixture('pr', repo, n), null);
    if (!view || view.fail) { data[alias] = { pullRequest: null }; errors.push({ path: [alias, 'pullRequest'], message: 'Could not resolve to a PullRequest with the number of ' + n + '.' }); continue; }
    const { statusCheckRollup = [], ...fields } = view;
    data[alias] = { pullRequest: { ...fields,
      // A fixture's rollup is in gh pr view's shape; GraphQL names a run's workflow through its suite and a status's time createdAt.
      commits: { nodes: [{ commit: { statusCheckRollup: { contexts: { nodes: statusCheckRollup.map(({ workflowName, startedAt, ...c }) => (c.__typename === 'StatusContext'
        ? { ...c, ...(startedAt ? { createdAt: startedAt } : {}) }
        : { ...c, ...(startedAt ? { startedAt } : {}), ...(workflowName ? { checkSuite: { workflowRun: { workflow: { name: workflowName } } } } : {}) })) } } } }] },
      comments: { nodes: list('issue-comments', repo, n).map((c) => ({ databaseId: c.id, author: author(c.user), authorAssociation: association(c), createdAt: c.created_at, body: c.body, url: c.html_url })) },
      reviews: { nodes: list('reviews', repo, n).map((r) => ({ databaseId: r.id, author: author(r.user), authorAssociation: association(r), submittedAt: r.submitted_at, body: r.body, state: r.state, url: r.html_url })) },
      reviewThreads: { nodes: list('review-comments', repo, n).map((c) => ({ comments: { nodes: [{ databaseId: c.id, author: author(c.user), authorAssociation: association(c), createdAt: c.created_at, body: c.body, url: c.html_url, path: c.path, line: c.line, replyTo: c.in_reply_to_id == null ? null : { databaseId: c.in_reply_to_id }, pullRequestReview: c.pull_request_review_id == null ? null : { databaseId: c.pull_request_review_id } }] } })) },
    } };
  }
  console.log(JSON.stringify(errors.length ? { data, errors } : { data }));
  if (errors.length) { console.error('gh: ' + errors[0].message); process.exit(1); }
  process.exit(0);
}
// gh pr create --repo <repo> …: answers the new PR's URL, numbered 100 plus the creates before it.
if (args[0] === 'pr' && args[1] === 'create' && args.includes('--repo')) {
  const at = (folder) => path.join(dir, folder, args[args.indexOf('--repo') + 1].replace(/[/#]/g, '__') + '.json');
  if (fs.existsSync(at('opened-meanwhile'))) {
    fs.mkdirSync(path.dirname(at('open')), { recursive: true });
    fs.renameSync(at('opened-meanwhile'), at('open'));
    console.error('gh refuses the create');
    process.exit(1);
  }
  const n = fs.readFileSync(path.join(dir, 'calls.jsonl'), 'utf8').split('\\n').filter((l) => l.startsWith('["pr","create"')).length;
  console.log('https://github.com/' + args[args.indexOf('--repo') + 1] + '/pull/' + (99 + n));
  process.exit(0);
}
// gh pr view <n> --repo <repo> --json body: pr body's read of the PR fixture's body; no fixture is no such PR.
if (args.length === 7 && args[0] === 'pr' && args[1] === 'view' && /^\\d+$/.test(args[2]) && args[3] === '--repo' && args[5] === '--json' && args[6] === 'body') {
  let own = null;
  try { own = JSON.parse(fs.readFileSync(fixture('pr', args[4], args[2]), 'utf8')); } catch { fail(); }
  console.log(JSON.stringify({ body: own.body ?? '' }));
  process.exit(0);
}
// gh pr edit <n> --repo <repo> [--title <title>] [--body <body>]: a finish or pr body replacing an open PR's title or body.
if ([7, 9].includes(args.length) && args[0] === 'pr' && args[1] === 'edit' && /^\\d+$/.test(args[2]) && args[3] === '--repo' && ['--title --body', '--title', '--body'].includes(args.filter((a, n) => n > 4 && n % 2).join(' '))) process.exit(0);
// gh pr view <n> --repo <repo> --json mergeCommit: the PR fixture's.
if (args.length === 7 && args[0] === 'pr' && args[1] === 'view' && args[5] === '--json' && args[6] === 'mergeCommit') {
  console.log(JSON.stringify({ mergeCommit: JSON.parse(fs.readFileSync(fixture('pr', args[4], args[2]), 'utf8')).mergeCommit ?? null }));
  process.exit(0);
}
// gh pr edit <n> --repo <repo> --base <branch>: a stack's PR retargeted, which its fixture keeps.
if (args.length === 7 && args[0] === 'pr' && args[1] === 'edit' && args[3] === '--repo' && args[5] === '--base') {
  const file = fixture('pr', args[4], args[2]);
  fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf8')), baseRefName: args[6] }));
  process.exit(0);
}
// gh pr list --repo <repo> --head <branch> --state open --json number --jq '.[0].number': the first of writeOpen's
// open PRs for repo from that branch, whatever its base; no fixture lists none.
if (args[0] === 'pr' && args[1] === 'list' && args.includes('--repo') && args.includes('--head')) {
  const repo = args[args.indexOf('--repo') + 1];
  const head = args[args.indexOf('--head') + 1];
  let open = [];
  try { open = JSON.parse(fs.readFileSync(path.join(dir, 'open', repo.replace(/[/#]/g, '__') + '.json'), 'utf8')); } catch {}
  const found = open.find((p) => p.headRefName === head && !p.isCrossRepository);
  if (found) console.log(found.number);
  process.exit(0);
}
if (args.length === 7 && args[0] === 'pr' && args[1] === 'view' && /^\\d+$/.test(args[2]) && args[3] === '--repo' && args[5] === '--json' && args[6] === 'title,body,commits') {
  // A PR fixture's own title and body stand over the squash source's.
  let own = {};
  try { own = JSON.parse(fs.readFileSync(fixture('pr', args[4], args[2]), 'utf8')); } catch {}
  console.log(JSON.stringify({ ...${JSON.stringify(SQUASH_SOURCE)}, ...(own.title ? { title: own.title } : {}), ...(own.body ? { body: own.body } : {}) }));
  process.exit(0);
}
// gh pr view <n> --repo <repo> --json title,author,baseRefName,headRefOid,statusCheckRollup: a review's read of the PR
// fixture, its base main unless the fixture names one.
if (args.length === 7 && args[0] === 'pr' && args[1] === 'view' && /^\\d+$/.test(args[2]) && args[3] === '--repo' && args[5] === '--json' && args[6] === 'title,author,baseRefName,headRefOid,statusCheckRollup') {
  let own = null;
  try { own = JSON.parse(fs.readFileSync(fixture('pr', args[4], args[2]), 'utf8')); } catch { fail(); }
  console.log(JSON.stringify({ title: own.title ?? null, author: own.author ?? null, baseRefName: own.baseRefName || 'main', headRefOid: own.headRefOid, statusCheckRollup: own.statusCheckRollup ?? [] }));
  process.exit(0);
}
// gh api repos/<repo>/compare/<base>...<head> --jq …: the merge base fixture of the PR whose fixture has that head.
if (args.length === 4 && args[0] === 'api' && /^repos\\/[^/]+\\/[^/]+\\/compare\\//.test(args[1]) && args[2] === '--jq') {
  const head = args[1].split('...').at(-1);
  const folder = path.join(dir, 'pr');
  const n = (fs.existsSync(folder) ? fs.readdirSync(folder) : []).find((f) => { try { return JSON.parse(fs.readFileSync(path.join(folder, f), 'utf8')).headRefOid === head; } catch { return false; } });
  if (!n) fail();
  try { console.log(fs.readFileSync(path.join(dir, 'merge-base', n), 'utf8')); } catch { fail(); }
  process.exit(0);
}
// gh pr view <n> --repo <repo> --json state,mergedAt,closedAt: whether a PR a card is blocked by has ended (board/cards.mjs
// blockerList); no fixture is no such PR.
if (args.length === 7 && args[0] === 'pr' && args[1] === 'view' && /^\\d+$/.test(args[2]) && args[3] === '--repo' && args[5] === '--json' && args[6] === 'state,mergedAt,closedAt') {
  let own = null;
  try { own = JSON.parse(fs.readFileSync(fixture('pr', args[4], args[2]), 'utf8')); } catch { fail(); }
  console.log(JSON.stringify({ state: own.state, mergedAt: own.mergedAt ?? null, closedAt: own.closedAt ?? null }));
  process.exit(0);
}
// gh pr view <n> --repo <repo> --json headRefOid: the PR fixture's head.
if (args.length === 7 && args[0] === 'pr' && args[1] === 'view' && /^\\d+$/.test(args[2]) && args[3] === '--repo' && args[5] === '--json' && args[6] === 'headRefOid') {
  let own = null;
  try { own = JSON.parse(fs.readFileSync(fixture('pr', args[4], args[2]), 'utf8')); } catch { fail(); }
  console.log(JSON.stringify({ headRefOid: own.headRefOid }));
  process.exit(0);
}
let file;
let list = false;
if (args.length === 7 && args[0] === 'pr' && args[1] === 'view' && /^\\d+$/.test(args[2]) && args[3] === '--repo' && args[5] === '--json' && args[6] === ${JSON.stringify(PR_VIEW_FIELDS)}) file = fixture('pr', args[4], args[2]);
else if (args.length === 2 && args[0] === 'api' && /^repos\\/[^/]+\\/[^/]+\\/commits\\/\\w+$/.test(args[1])) file = path.join(dir, 'commit', args[1].split('/').at(-1) + '.json');
else if (args.length === 2 && args[0] === 'api' && args[1] === 'user') file = path.join(dir, 'user.json');
else if (args.length === 2 && args[0] === 'api' && /^users\\/[\\w-]+$/.test(args[1])) file = path.join(dir, 'github-users', args[1].slice(6) + '.json');
else if (args.length === 4 && args[0] === 'api' && args[1] === '--paginate' && args[2] === '--slurp' && /^repos\\/[^/]+\\/[^/]+\\/collaborators$/.test(args[3])) {
  file = path.join(dir, 'collaborators', args[3].split('/').slice(1, 3).join('__') + '.json');
  list = true;
}
else if (args.length === 4 && args[0] === 'api' && args[1] === '--paginate' && args[2] === '--slurp' && /^orgs\\/[^/]+\\/members$/.test(args[3])) {
  file = path.join(dir, 'org-members', args[3].split('/')[1] + '.json');
  list = true;
}
else if (args.length === 2 && args[0] === 'api' && args[1].startsWith('search/users?')) {
  const q = new URLSearchParams(args[1].slice(args[1].indexOf('?') + 1)).get('q') || '';
  file = path.join(dir, 'user-search', q.split(' in:')[0] + '.json');
}
else if (args.length === 4 && args[0] === 'api' && args[1] === '--paginate' && args[2] === '--slurp') {
  const match = /^repos\\/([^/]+\\/[^/]+)\\/(issues|pulls)\\/(\\d+)\\/(comments(?:\\?since=.+)?|reviews|files|commits)$/.exec(args[3]);
  if (!match || (match[2] === 'issues' && ['reviews', 'files', 'commits'].includes(match[4]))) process.exit(1);
  file = fixture({ reviews: 'reviews', files: 'pr-files', commits: 'pr-commits' }[match[4]] || (match[2] === 'issues' ? 'issue-comments' : 'review-comments'), match[1], match[3]);
  list = true;
} else process.exit(1);
let value;
try { value = fs.readFileSync(file, 'utf8'); } catch { if (!list) fail(); value = '[]'; }
if (list) {
  value = JSON.parse(value);
  if (value.fail) fail();
  // A PR's comment or review fixture that names no author_association reads as a collaborator's, as the query's does.
  if (/\\/(comments(\\?since=.+)?|reviews)$/.test(args[3])) value = value.map((p) => ({ author_association: 'COLLABORATOR', ...p }));
  const pages = [];
  for (let i = 0; i < value.length; i += 2) pages.push(value.slice(i, i + 2));
  console.log(JSON.stringify(pages));
} else {
  try { if (JSON.parse(value).fail) fail(); } catch {}
  console.log(value);
}
`, { mode: 0o755 });
  return bin;
}
