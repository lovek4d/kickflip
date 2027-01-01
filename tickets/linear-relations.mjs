// [Linear's relations and a board's match, both ways](../docs/adr/2026-12-31-2210-linears-relations-and-a-boards-match-both-ways.md)
// The matching of a board's Related to, Blocked by and Parent with its Linear issues' relations, on each of the hub's
// GitHub polls while the board's Mirror Linear issues is on: both sides are read, compared with what they last shared
// (relation-compare.mjs), and each gets what the other gained or lost. The record of what they shared is the mirror's
// (board/linear-store.mjs), so it starts and ends with it, and a mirror that starts again removes nothing.
import { appendEvent, withTasks } from '../hub/boards.mjs';
import { appendStatus, depCards, depKey, parseKey, replyFirst, setItem } from '../board/cards.mjs';
import { BoardError } from '../board/checks.mjs';
import { linearMirror, markRelations, mirrorCovers } from '../board/linear-store.mjs';
import { ticketRef } from '../shared/refs.mjs';
import { isFailedRead, sureRead } from '../shared/sure-read.mjs';
import { issueTasks, linearProject } from './issue-pull.mjs';
import { compareRelations, idOf, relation } from './relation-compare.mjs';

/** @typedef {import('./relation-compare.mjs').Relation} Relation */

const WORDS = { related: 'is related to', blocks: 'blocks', parent: 'is a sub-issue of', duplicate: 'is a duplicate of' };

// The relations between tasks, [{key, ticket, item}], by id, each with the pairs of tasks [from's, to's] that hold it:
// more than one where tasks share a ticket.
function boardRelations(tasks) {
  const ticketOf = new Map(tasks.map((t) => [t.key, t.ticket]));
  const found = new Map();
  const hold = (kind, fromKey, toKey) => {
    const [from, to] = [ticketOf.get(fromKey), ticketOf.get(toKey)];
    if (!from || !to || from === to) return;
    const r = relation({ kind, from, to });
    const id = idOf(r);
    if (!found.has(id)) found.set(id, { relation: r, pairs: [] });
    found.get(id).pairs.push(r.from === from ? [fromKey, toKey] : [toKey, fromKey]);
  };
  for (const { key, item } of tasks) {
    const { file } = parseKey(key);
    for (const other of item.related || []) hold('related', key, depKey(file, other));
    for (const blocker of depCards(file, item.deps)) hold('blocks', blocker, key);
    if (item.parent) hold('parent', key, depKey(file, item.parent));
  }
  return found;
}

// One poll's matching of board, whose open issues readLinear gives (issue-pull.mjs linearReader). A read of Linear that
// fails changes nothing, and the next poll tries again. failed takes what couldn't be read or written here.
// → the keys of the open tasks whose issue Linear marks a duplicate of another task's, which the orchestrator folds or
// keeps: the upstream close leaves them be. null when that couldn't be read, and the close waits for the next poll
/** @param {any} board @param {() => Promise<any>} readLinear @param {string[]} failed @returns {Promise<Set<string> | null>} */
export async function mirrorRelations(board, readLinear, failed) {
  const project = linearProject(board);
  if (!board.linearMirror || !project) return new Set();
  const tasksNow = () => issueTasks(withTasks(board), { source: 'linear', team: project.team });
  try {
    return await sureRead("its tasks' relations wait to be matched with Linear's", async () => {
      const mirror = await linearMirror(board.dir);
      const open = tasksNow().filter(({ item }) => item.lane !== 'done').map((t) => t.ticket);
      if (!mirror || !open.length) return new Set();
      let read, issues;
      try {
        read = await readLinear();
        if (!read) return new Set();
        issues = await readLinks(read, open);
      } catch { return null; }
      // The tasks as they are once Linear has answered.
      return match({ board, linear: read.linear, issues, tasks: tasksNow(), last: mirror.relations ?? { seen: [], said: [] }, failed });
    });
  } catch (e) { failed.push(`${board.route}: ${e.message}`); return null; }
}

// Each issue's links: the open issues', and read by themselves those with more than that read took and those of open tasks
// (tickets) it missed, closed, in another project or past its page.
async function readLinks({ linear, issues }, tickets) {
  const links = new Map(issues.map((i) => [i.identifier, i.links]));
  const more = [...tickets.filter((t) => !links.has(t)), ...[...links].filter(([, l]) => !l.whole).map(([ticket]) => ticket)];
  return new Map([...links, ...await linear.issueRelations([...new Set(more)])]);
}

async function match({ board, linear, issues, tasks, last, failed }) {
  const here = boardRelations(tasks);
  const on = new Map();
  for (const t of tasks) on.set(t.ticket, [...(on.get(t.ticket) ?? []), t]);
  const isDone = (t) => t.item.lane === 'done';
  // A ticket's task: an open one where several share it.
  const taskOn = (ticket) => on.get(ticket).find((t) => !isDone(t)) ?? on.get(ticket)[0];
  const change = compareRelations({
    here: [...here.values()].map((h) => h.relation), issues, seen: last.seen,
    tasks: new Map([...on].map(([ticket, held]) => [ticket, { done: held.every(isDone), parent: held.some((t) => t.item.parent) }])),
  });
  const among = (list, r) => list.some((other) => idOf(other) === idOf(r));
  const seen = [...change.keep];
  const said = [];
  const say = async (r, why, is = WORDS[r.kind]) => {
    for (const ticket of [r.from, r.to]) await appendStatus(board.dir, taskOn(ticket).key, 'linear-relation', { from: ticketRef(r.from), is, to: ticketRef(r.to), why });
  };
  // Runs one change, and gives whether it was made. Every poll tries again one that wasn't; one refused, as a circle of
  // blockers is, says so on both tasks the first time.
  const settle = async (r, where, run) => {
    try { await run(); return true; } catch (e) {
      if (!e.refused && (!(e instanceof BoardError) || isFailedRead(e))) { failed.push(`${board.route}: could not match that ${r.from} ${WORDS[r.kind]} ${r.to} (${e.message})`); return false; }
      if (!among(last.said, r)) await say(r, `, not changed ${where}: ${e.message}`);
      said.push(r);
      return false;
    }
  };
  const covered = async (ticket) => {
    for (const t of on.get(ticket)) if (await mirrorCovers(board.dir, { linear_mirror: board.linearMirror, pull_issues: board.pullIssues }, t.key)) return true;
    return false;
  };
  const mayWrite = async (r) => await covered(r.from) && await covered(r.to);
  // A link's line goes on no task whose owner waits for the orchestrator's reply: the change waits too, for a later poll.
  const mayLink = async (r) => {
    try { await replyFirst(board.dir, [taskOn(r.from).key, taskOn(r.to).key]); return true; } catch (e) {
      if (e instanceof BoardError && !isFailedRead(e)) return false;
      throw e;
    }
  };

  for (const { id, ...r } of change.linear.remove) {
    const gone = await mayWrite(r) && await settle(r, 'in Linear', () => (r.kind === 'parent' ? linear.setParent(r.from, null) : linear.unrelateIssues(id)));
    if (!gone) seen.push(r);
  }
  for (const r of change.board.remove) {
    const gone = await mayLink(r) && await settle(r, 'here', async () => {
      for (const pair of here.get(idOf(r)).pairs) await unlink(board.dir, r.kind, pair);
      if (r.kind === 'parent') await say(r, '', 'is no longer a sub-issue of');
    });
    if (!gone) seen.push(r);
  }
  for (const r of change.board.add) {
    if (await mayLink(r) && await settle(r, 'here', () => link(board.dir, r.kind, taskOn(r.from).key, taskOn(r.to).key))) seen.push(r);
  }
  for (const r of change.linear.add) {
    if (await mayWrite(r) && await settle(r, 'in Linear', () => (r.kind === 'parent' ? linear.setParent(r.from, r.to) : linear.relateIssues(r)))) seen.push(r);
  }

  const waiting = new Set();
  for (const r of change.duplicates) {
    const task = taskOn(r.from);
    if (!isDone(task)) {
      waiting.add(task.key);
      const told = among(last.seen, r) || await settle(r, 'here', async () => {
        await appendEvent(board, 'linear-duplicate', { key: task.key, of: taskOn(r.to).key });
        await say(r, ', for the orchestrator to fold or keep');
      });
      if (!told) continue;
    }
    seen.push(r);
  }
  await markRelations(board.dir, { seen, said });
  return waiting;
}

// The board's own item set makes each change, with the lines, the pause or the block's end that goes with it.
async function link(site, kind, from, to) {
  if (kind === 'related') return setItem(site, from, { relate: to });
  if (kind === 'parent') return setItem(site, from, { parent: to });
  return setItem(site, to, { gainDeps: [parseKey(from).file === parseKey(to).file ? parseKey(from).id : from] });
}
async function unlink(site, kind, [from, to]) {
  if (kind === 'related') return setItem(site, from, { unrelate: to });
  if (kind === 'parent') return setItem(site, from, { parent: '' });
  return setItem(site, to, { loseDeps: [from] });
}
