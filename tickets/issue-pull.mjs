// docs/adr/2026-11-27-2345-a-board-pulls-in-open-github-issues-no-task-names.md
// Pull in issues: on a board whose Pull in issues is assigned or all (board/settings.mjs settingsOf pull_issues), the hub's
// GitHub poll files each open issue on the board's repo that no task names as a backlog GH-<n> task, and wakes the
// orchestrator to sort it. The issues ride the poll's one GraphQL query (hub/pr-report.mjs fetchPRs), its newest
// ISSUES_LISTED per repo. A board on Linear pulls the open issues of its Linear project the same way, read by the same
// poll through Hub's Linear key (linear.mjs openIssues), filed as a backlog task keyed by the issue's identifier
// (docs/adr/2026-11-28-0330-a-linear-board-pulls-in-open-issues-of-its-project.md).
import { authorName, fetchPRs, fromOutside, ISSUES_LISTED, openIssueNumbers } from '../hub/pr-report.mjs';
import { appendEvent, listBoards } from '../hub/boards.mjs';
import { appendStatus, fileIssues, issueClosedUpstream } from '../board/cards.mjs';
import { namedTickets } from '../board/named-tickets.mjs';
import { cardIdOf, trackedTicket } from './tickets.mjs';
import { linearWorks, savedClient } from './linear.mjs';
import { placeTask } from './ticket-phase.mjs';
import { ticketRef } from '../shared/refs.mjs';
import { overridesOf, readBoardJSON, storedTickets } from '../board/settings.mjs';

// The repo a board can pull issues from: its own, while its ticket source is GitHub and its tasks live in one item file.
// → owner/name, or null
export function issueRepo(board) {
  if (board.kind !== 'file' || storedTickets(board.tickets)?.source !== 'github') return null;
  return board.github || board.files[0]?.itemFile.repo || null;
}
// The repo the poll lists issues of for board: issueRepo while its Pull in issues is on. → owner/name, or null
const pullRepo = (board) => (board.pullIssues === 'off' ? null : issueRepo(board));

// The tasks of board, Done ones included, whose ticket is an issue of source (github, or a linear {source, team}):
// [{key, ticket, item}].
export const issueTasks = (board, source) => board.files.flatMap(({ slug, itemFile }) => itemFile.items
  .filter((item) => trackedTicket(source, item))
  .map((item) => ({ key: `${slug}/${item.id}`, ticket: item.ticket, item })));
// issueTasks whose work hasn't landed, which their issue's close upstream can still close.
export const openIssueTasks = (board, source = { source: 'github' }) => issueTasks(board, source).filter(({ item }) => item.lane !== 'done');
// The repo the poll lists open issues of for board: pullRepo, else issueRepo while a task of the board is open on one of
// its issues, to see it closed. → owner/name, or null
export const listedRepo = (board) => pullRepo(board) || (issueRepo(board) && openIssueTasks(board).length ? issueRepo(board) : null);

// docs/adr/2026-11-28-0400-a-pulled-tasks-wont-do-closes-its-issue-and-an-issue-closed-upstream-closes-its-task.md
// The tasks of board whose issue is no longer open: GitHub's by the repo's open issues, the poll's newest ISSUES_LISTED
// when they are all of them, else every open issue paged; Linear's by asking Linear for each task the project's open
// issues miss, since that one may be open in another project. → [{key, ticket}]
async function goneTasks(board, listed, readLinear) {
  const repo = listedRepo(board);
  if (repo) {
    if (!listed[repo]) return [];
    const open = listed[repo].total > ISSUES_LISTED ? await openIssueNumbers(repo) : new Set(listed[repo].nodes.map((issue) => `#${issue.number}`));
    return openIssueTasks(board).filter((task) => !open.has(task.ticket));
  }
  const project = linearProject(board);
  const tasks = project ? openIssueTasks(board, { source: 'linear', team: project.team }) : [];
  const read = tasks.length ? await readLinear() : null;
  if (!read) return [];
  const open = new Set(read.issues.map((issue) => issue.identifier));
  const gone = [];
  for (const task of tasks) {
    if (open.has(task.ticket)) continue;
    if (await read.linear.issueClosed(task.ticket)) gone.push(task);
  }
  return gone;
}

// docs/adr/2026-11-28-0400-a-pulled-tasks-wont-do-closes-its-issue-and-an-issue-closed-upstream-closes-its-task.md
// One poll's closing on board: each open task whose issue is no longer open is closed Done when no build has started it,
// else gets a thread line (board/cards.mjs issueClosedUpstream)
// (docs/adr/2026-11-28-0600-an-issue-closed-on-linear-closes-its-task-and-github-s-open-issues-are-paged.md).
// waiting: the keys of the tasks the orchestrator decides on, their issues closed as duplicates (linear-relations.mjs).
// → the keys closed
export async function closeGone(board, listed, failed, { readLinear = linearReader(board), waiting = new Set() } = {}) {
  let gone;
  // A Linear read that fails is retried by the next poll; the ticket mover reports a refused key (hub/github.mjs tickets.failed).
  try { gone = (await goneTasks(board, listed, readLinear)).filter(({ key }) => !waiting.has(key)); } catch (e) { if (issueRepo(board)) failed.push(`${board.route}: could not read the open issues (${e.message})`); return []; }
  const closed = [];
  for (const { key, ticket } of gone) {
    try { if (await issueClosedUpstream(board.dir, key, ticket) === 'closed') closed.push(key); }
    catch (e) { failed.push(`${board.route}: could not close ${key} for its closed issue (${e.message})`); }
  }
  return closed;
}

// The project a Linear board can pull issues from: its ticket source's, while its tasks live in one item file. → {team, project}, or null
export function linearProject(board) {
  const source = board.kind === 'file' ? storedTickets(board.tickets) : null;
  return source?.source === 'linear' ? { team: source.team, project: source.project } : null;
}

// The one read of the open issues of board's Linear project that a poll's steps share: the first to ask makes it, with the
// issues' relations while the board mirrors its Linear issues (linear-relations.mjs).
// → a function giving {linear: the client, issues, more: linear.mjs openIssues'}, or null for a board not on Linear or a
// Hub without a working Linear key. Linear's refusal throws, for each step that asks
export function linearReader(board) {
  const read = async () => {
    const project = linearProject(board);
    const linear = project && linearWorks() ? savedClient() : null;
    return linear && { linear, ...await linear.openIssues(project, { relations: board.linearMirror }) };
  };
  /** @type {ReturnType<typeof read> | undefined} */
  let reading;
  return () => (reading ??= read());
}

// The owner, whose issues Assigned only keeps: the ticket source's gh account, else the board's GitHub login, else
// login, the account the poll's query ran as; the ticket layer's assignee rule reads the same one (tickets.mjs).
const ownerOf = (board, login) => storedTickets(board.tickets)?.account || board.githubLogin || login || null;

// The one ticket shape, whichever source a ticket is in: {id: TEAM-n, or owner/repo#n for a GitHub issue, title, state:
// its Linear state's name, or open on GitHub, assignee: mine, other or none, by whether the owner is among its assignees
// (the ticket layer's assignee policy reads the same three, tickets.mjs arbitrate), url}. An open issue as the pull reads
// it adds ticket, the id as a task stores it (TEAM-n, or #n), createdAt and author, and on Linear place, backlog, todo or
// null for any other state (linear.mjs placeOf).
const assigneeOf = (assignees, isOwner) => (!assignees.length ? 'none' : assignees.some(isOwner) ? 'mine' : 'other');
// issue: a node of fetchPRs's issues; me: the owner's GitHub login, or null
export const githubIssue = (issue, me) => ({
  id: `${/^https:\/\/github\.com\/([^/]+\/[^/]+)\/issues\//.exec(issue.url)[1]}#${issue.number}`, title: issue.title, state: 'open',
  assignee: assigneeOf(issue.assignees?.nodes || [], (a) => Boolean(me) && a.login?.toLowerCase() === me.toLowerCase()), url: issue.url,
  ticket: `#${issue.number}`, createdAt: issue.createdAt, author: issue.author?.login,
});
// issue: one of linear.mjs openIssues'; me: the id of Linear's viewer, the owner of the Linear key
export const linearIssue = (issue, me) => ({
  id: issue.identifier, title: issue.title, state: issue.state, assignee: assigneeOf(issue.assignee ? [issue.assignee] : [], (a) => Boolean(me) && a === me), url: issue.url,
  ticket: issue.identifier, createdAt: issue.createdAt, author: issue.creator, place: issue.place,
});

// The open issues of board's source, newest first, as githubIssue and linearIssue make them, for a board that can pull
// from one: GitHub's from listed (fetchPRs's issues; login: the query's viewer), Linear's asked of Linear. A source that
// can't be read gives null: no GitHub list, or Hub without a working Linear key. Linear's refusal throws.
// → {issues, more: whether the source holds more than were listed}, or null
async function openIssues(board, listed, login, readLinear = linearReader(board)) {
  const repo = issueRepo(board);
  if (repo) {
    const found = listed[repo];
    const me = ownerOf(board, login);
    // [A stranger's new issue waits for your tap](../docs/adr/2027-01-01-1540-a-strangers-new-issue-waits-for-your-tap.md):
    // the author an outsider's issue is held for, null for one from inside: the owner's own accounts, a member or a
    // collaborator, and any issue assigned to the owner.
    const mine = new Set([me, board.githubLogin, login].filter(Boolean).map((l) => l.toLowerCase()));
    const outsiderOf = (node, { assignee }) => (assignee === 'mine' || !fromOutside(node.authorAssociation) || mine.has(node.author?.login?.toLowerCase())
      ? null : authorName(node.author?.login ?? 'a deleted account'));
    const issues = () => found.nodes.map((node) => { const issue = githubIssue(node, me); return { ...issue, outsider: outsiderOf(node, issue) }; });
    return found ? { issues: issues(), more: found.total > ISSUES_LISTED } : null;
  }
  const read = await readLinear();
  return read && { issues: read.issues.map((i) => linearIssue(i, read.linear.saved.viewer?.id)), more: read.more };
}

// issues: openIssues'; mode: off | assigned | all; since: an ISO time, or null; named: the tickets tasks name
// (board/named-tickets.mjs). → the issues to file, oldest first: each no task names, created after since, and with
// assigned, assigned to the owner.
export function issuesToPull(issues, { mode, since, named }) {
  if (mode === 'off') return [];
  return issues.filter((issue) => !named.has(issue.ticket) && (!since || issue.createdAt > since) && (mode === 'all' || issue.assignee === 'mine')).reverse();
}

const SOURCE_WORDS = { github: 'GitHub', linear: 'Linear' };
// One poll's pull onto board. listed: fetchPRs's issues; login: the query's viewer. Each task it files gets a
// first line and an issue-pulled event; one whose Linear issue is in Todo goes on to Discussing
// ([A Linear ticket and its task follow each other between Backlog and Todo](../docs/adr/2026-12-22-0510-a-linear-ticket-and-its-task-follow-each-other-between-backlog-and-todo.md)).
// → the keys filed
export async function pullIssues(board, listed, login, failed, readLinear = linearReader(board)) {
  if (board.pullIssues === 'off') return [];
  const source = issueRepo(board) ? 'github' : 'linear';
  let open;
  try { open = await openIssues(board, listed, login, readLinear); } catch (e) { failed.push(`${board.route}: could not read the open issues (${e.message})`); return []; }
  if (!open) return [];
  const pick = (named) => issuesToPull(open.issues, { mode: board.pullIssues, since: board.pullSince, named }).map((issue) => {
    const opened = [issue.author && `by ${issue.author}`, issue.createdAt && `on ${issue.createdAt.slice(0, 10)}`].filter(Boolean).join(' ');
    const { outsider } = issue;
    return { id: cardIdOf(issue.ticket), ticket: issue.ticket, title: issue.title, url: issue.url, place: issue.place, notes: `Pulled in from ${SOURCE_WORDS[source]} issue ${issue.ticket}${opened ? `, opened ${opened}` : ''}: ${issue.url}`,
      ...(outsider && { outsider, marks: { outsider_wait: { by: outsider, url: issue.url } } }) };
  });
  // It throws when a task file can't be read: this board's pull files nothing, and the next poll tries again.
  let pulled;
  try { pulled = await fileIssues(board.dir, board.files[0].slug, pick); } catch (e) { failed.push(`${board.route}: could not pull in issues (${e.message})`); return []; }
  const { filed, failed: refused } = pulled;
  for (const why of refused) failed.push(`${board.route}: ${why}`);
  for (const { key, entry } of filed) {
    try {
      if (entry.place) await placeTask(board.dir, key, entry.ticket, entry.place);
      await appendStatus(board.dir, key, 'issue-pulled', { ticket: ticketRef(entry.ticket, issueRepo(board)) ?? entry.ticket, ...(source === 'linear' ? { from: 'Linear' } : {}), ...(entry.outsider && { by: entry.outsider }) });
      // An outsider's wakes no one: handing it over sends the event (board/outsider.mjs).
      if (!entry.outsider) await appendEvent(board, 'issue-pulled', { key, ticket: entry.ticket, title: entry.title, url: entry.url, ...(source === 'linear' ? { source } : {}) });
    } catch (e) { failed.push(`${board.route}: could not tell the orchestrator of ${key} (${e.message})`); }
  }
  return filed.map((f) => f.key);
}

// The backlog ask's count: how many open issues turning board's pull on in mode would file now, of the newest
// ISSUES_LISTED (Linear's first 100). → {count, more: whether the source holds more open issues than were listed}, or
// null for a board that can't pull. Throws when the source can't be read.
export async function issueBacklog(board, mode) {
  const repo = issueRepo(board);
  if (!repo && !linearProject(board)) return null;
  const query = repo ? await fetchPRs([], [], [repo]) : null;
  const open = await openIssues(board, query?.issues ?? {}, query?.login ?? null);
  if (!open) throw new Error(repo ? `GitHub did not list ${repo}'s issues` : 'Hub has no working Linear key');
  return { count: issuesToPull(open.issues, { mode, since: null, named: await namedTickets(board.dir) }).length, more: open.more };
}

// Hub settings' backlog ask, for Pull in issues' Board default turned on in mode: issueBacklog summed over each board that
// takes the default and can pull. → {count, more, boards: [route]}, or null when no such board.
export async function defaultBacklog(mode, boards = listBoards()) {
  const out = { count: 0, more: false, boards: [] };
  for (const board of boards) {
    if ('pull_issues' in overridesOf(await readBoardJSON(board.dir))) continue;
    const backlog = await issueBacklog(board, mode);
    if (!backlog) continue;
    out.count += backlog.count;
    out.more ||= backlog.more;
    out.boards.push(board.route);
  }
  return out.boards.length ? out : null;
}
