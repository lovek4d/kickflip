import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { AsyncLocalStorage } from 'node:async_hooks';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { before, after } from 'node:test';
import { setTimeout } from 'node:timers/promises';
import { lockWaits, withFileLock } from '../hub/locks.mjs';
import { chromePath, openTab, startChrome } from './chrome.mjs';
import { pidAlive } from './process-tree.mjs';
import { tempDir } from './temp-dir.mjs';
import { logParts } from './retention.mjs';

// A board's event log as text, or its waits records' with log 'waits-history.jsonl': the single file it was, then its
// day files, oldest first (board/files.mjs appendEvents), each line ending in a newline; '' when it has none.
export const eventLogText = (site, log = 'events.jsonl') => logParts(path.join(site, 'data', log)).flatMap((p) => p.lines).map((l) => `${l}\n`).join('');
// Those lines parsed.
export const eventLog = (site, log) => eventLogText(site, log).split('\n').filter(Boolean).map((l) => JSON.parse(l));

// Lists the board at dir in this HOME's manifest, on a session whose folder is repo, dir unless given, where its agents
// and scripts then work: an unlisted board has no repo (board/worktree.mjs builderRepo).
export function listBoard(dir, repo = dir) {
  const file = path.join(process.env.HOME, '.claude', 'kickflip', 'manifest.json');
  const { sites } = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : { sites: {} };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ sites: { ...sites, [path.basename(dir).toLowerCase()]: { dir, port: 1, cmd: ['node', '/x/board/server.mjs'], owner: { repo } } } }));
}

export async function freePorts(count = 1) {
  const servers = [];
  try {
    const ports = [];
    for (let i = 0; i < count; i++) {
      const server = net.createServer();
      servers.push(server);
      await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
      ports.push(server.address().port);
    }
    return ports;
  } finally {
    await Promise.all(servers.map((server) => new Promise((resolve) => server.close(resolve))));
  }
}

// Resolves once the board server child prints its listening line. A line it logs before that, such as a startup
// migration's, comes while it still writes its files under lock, so a test that stopped it there would leave the lock
// behind. Rejects with its stderr if it exits first.
export function boardListening(child) {
  return new Promise((resolve, reject) => {
    let out = '';
    let errors = '';
    const read = (chunk) => {
      out += chunk;
      if (/^site on /m.test(out)) { child.stdout.off('data', read); resolve(); }
    };
    child.stdout.on('data', read);
    child.stderr?.on('data', (chunk) => { errors += chunk; });
    child.once('error', reject);
    child.once('exit', (code) => reject(new Error(`Server exited ${code}: ${errors}`)));
  });
}

// docs/adr/2026-11-18-1200-the-owner-signs-in-with-a-link-that-sets-a-device-cookie.md
// Signs a device in on home, for a test whose board servers run as their own processes and check the sign-in for real:
// from then on every fetch that sends no Cookie of its own sends that device's. → the Cookie header's value
export async function signInFetches(home) {
  const { SIGN_IN_COOKIE, makePin, redeemPin } = await import('./owner-sign-in.mjs');
  const cookie = `${SIGN_IN_COOKIE}=${(await redeemPin((await makePin({ home })).pin, { key: 'ip:test' }, { home })).device}`;
  const plain = globalThis.fetch;
  globalThis.fetch = (input, init = {}) => {
    const headers = new Headers(init.headers);
    if (!headers.has('cookie')) headers.set('cookie', cookie);
    return plain(input, { ...init, headers });
  };
  return cookie;
}

// docs/adr/2026-11-12-1110-a-test-waits-on-state-and-fails-only-at-5x-its-budget.md
// Polls predicate every 20 ms until it holds. budget is how long the wait should take: past it the wait warns and goes
// on, since a loaded host is slow, not wrong, and only past 5× the budget does it fail with message.
export async function until(predicate, message, budget = 30000) {
  const started = Date.now();
  while (!await predicate()) {
    assert.ok(Date.now() - started < 5 * budget, message);
    await setTimeout(20);
  }
  const took = Date.now() - started;
  if (took > budget) console.warn(`${message}: took ${took} ms, past its ${budget} ms budget`);
}

// A promise a test settles itself, as what one run waits for in another. One nobody settles rejects after 5× until's
// budget, so what it holds, such as the host's turn, is let go and its test fails instead of hanging.
export function gate(ms = 5 * 30000) {
  const made = /** @type {PromiseWithResolvers<void>} */ (Promise.withResolvers());
  const late = globalThis.setTimeout(() => made.reject(new Error(`nothing let this gate go in ${ms / 1000} seconds`)), ms).unref();
  made.promise.catch(() => {}).finally(() => clearTimeout(late));
  return made;
}

// [A test takes a value from a whole file, never from a pipe](../docs/adr/2026-12-24-0443-a-test-takes-a-value-from-a-whole-file.md)
// A value passed between a test and a process it starts goes in a file written whole: under another name first, then
// renamed. The process's side is script text: shWrites and shAwaits for sh, a file's path free of single quotes;
// nodeWrites (value: an expression) and nodeReads (an expression, which blocks) for node. A process waiting for a file
// ends once the test's process is gone.
export function writeWhole(file, text) {
  fs.writeFileSync(`${file}.part`, text);
  fs.renameSync(`${file}.part`, file);
}
// The file's text, once it is there. done, if given, is the end of the process that writes it, with its exit code and
// stderr: one that ends without the file fails at once, with what it said.
/** @param {string} file @param {Promise<{code: number | null, err: string}>} [done] */
export async function written(file, done) {
  /** @type {{code: number | null, err: string} | null} */
  let over = null;
  done?.then((end) => { over = end; });
  await until(() => {
    if (fs.existsSync(file)) return true;
    if (over) assert.fail(`${file} was never written, as its process ended with ${over.code}: ${over.err}`);
    return false;
  }, `${file} was never written`);
  return fs.readFileSync(file, 'utf8');
}
export const shWrites = (file, words) => `echo ${words} > '${file}.part' && mv '${file}.part' '${file}'`;
export const shAwaits = (file) => `while [ ! -e '${file}' ]; do kill -0 ${process.pid} || exit 1; sleep 0.05; done`;
export const nodeWrites = (file, value) => `{ const fs = process.getBuiltinModule('node:fs'); fs.writeFileSync(${JSON.stringify(`${file}.part`)}, String(${value})); fs.renameSync(${JSON.stringify(`${file}.part`)}, ${JSON.stringify(file)}); }`;
export const nodeReads = (file) => `(() => {
  const fs = process.getBuiltinModule('node:fs');
  while (!fs.existsSync(${JSON.stringify(file)})) { process.kill(${process.pid}, 0); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20); }
  return fs.readFileSync(${JSON.stringify(file)}, 'utf8');
})()`;
// Resolves once every process of pids has ended.
export const ended = (pids) => until(() => !pids.some(pidAlive), `one of ${pids.join(', ')} never ended`);

// A stand-in for Linear's GraphQL API over world {key, viewer, org, teams: [{id, key, name, states, projects}], issues:
// {<identifier>: {team, assignee, state, project?, title?, createdAt?, creator?, comments?: the bodies posted on it,
// history?: [{createdAt, actor: {name} or null, fromState?, toState?, fromAssignee?, toAssignee?: {name}, fromTitle?,
// toTitle?}], its changes as Linear's issue history records them}},
// comments?: [{id, project, body, createdAt, user}], issueComments?: [{id, issue, body, createdAt, parent?, user: {id, name} or
// null}], every comment on an issue, the posted ones included, uploads?: [{filename, bytes, headers}], each picture put,
// loseAnswer?: make the next comment and fail its answer, now?: the createdAt a new comment gets, historyOrder?:
// 'oldest' to list each issue's history oldest first, else newest first, failLaterPages?: fail every page of updated
// issues or of history after the first, failComments?: refuse every issue comment with that message, failStates?:
// refuse the read of issues' states and assignees with that message, lateHistory?: leave an edit's own history entry out
// of its answer, for the next read to find, relations?: [{id, type, from, to}], the issues' relations by identifier, as an
// issue's own parent? is, failRelations?: refuse every read of relations with that message}, answering by the operation each query names.
// A page of issues or of history goes by its first, from the cursor after names (the index it starts at). fetch replaces the global
// one; serve() puts the same API on a loopback port for a hub's KICKFLIP_LINEAR_URL.
export function fakeLinear(world) {
  const calls = [];
  let next = 100;
  const teamOf = (match) => world.teams.find(match);
  const stateOf = (team, id) => team.states.find((s) => s.id === id);
  const projectNamed = (id) => world.teams.flatMap((t) => t.projects).find((p) => p.id === id) || null;
  // Whether a project filter ({id: {eq}} or {name: {eqIgnoreCase}}) names the project of that id.
  const named = (project, id) => (project.id ? id === project.id.eq : projectNamed(id)?.name.toLowerCase() === project.name.eqIgnoreCase.toLowerCase());
  function answer({ query, variables = {} }, auth) {
    calls.push({ query, variables });
    if (auth !== world.key) return [401, { errors: [{ message: 'Authentication required', extensions: { type: 'authentication error' } }] }];
    const ok = (data) => [200, { data }];
    const missing = (what) => [200, { errors: [{ message: `Entity not found: ${what}`, extensions: { type: 'not found' } }] }];
    if (query.includes('viewer')) return ok({ viewer: world.viewer, organization: world.org });
    if (query.includes('projectCreate')) {
      const team = teamOf((t) => t.id === variables.input.teamIds[0]);
      const project = { id: `proj-${++next}`, name: variables.input.name };
      team.projects.push(project);
      return ok({ projectCreate: { success: true, project } });
    }
    if (query.includes('issueCreate')) {
      const { input } = /** @type {any} */ (variables);
      const team = teamOf((t) => t.id === input.teamId);
      const identifier = `${team.key}-${++next}`;
      world.issues[identifier] = { team: team.key, assignee: input.assigneeId ?? null, state: input.stateId ?? team.states[0].id, input };
      return ok({ issueCreate: { success: true, issue: { identifier, url: `https://linear.app/${world.org.urlKey}/issue/${identifier}` } } });
    }
    if (query.includes('commentCreate') && variables.input.projectId) {
      const id = `comment-${++next}`;
      const at = world.now || new Date().toISOString();
      (world.comments ||= []).push({ id, project: variables.input.projectId, body: variables.input.body, createdAt: at, user: world.viewer.name });
      return ok({ commentCreate: { success: true, comment: { url: `https://linear.app/${world.org.urlKey}/project/${variables.input.projectId}#comment-${id}` } } });
    }
    if (query.includes('commentCreate')) {
      if (world.failComments) return [200, { errors: [{ message: world.failComments }] }];
      const { id = crypto.randomUUID(), issueId, body, parentId } = variables.input;
      const held = world.issueComments ||= [];
      if (held.some((c) => c.id === id)) return [200, { errors: [{ message: `A comment with the id ${id} exists` }] }];
      if (parentId && !held.some((c) => c.id === parentId && !c.parent)) return missing('Comment');
      (world.issues[issueId].comments ||= []).push(body);
      held.push({ id, issue: issueId, body, createdAt: world.now || new Date().toISOString(), user: world.viewer, ...(parentId ? { parent: parentId } : {}) });
      if (world.loseAnswer) { delete world.loseAnswer; return [502, null]; }
      return ok({ commentCreate: { success: true, comment: { id, url: `https://linear.app/${world.org.urlKey}/issue/${issueId}#comment-${id}` } } });
    }
    if (query.includes('commentUpdate') || query.includes('comment(id')) {
      const { id, input } = /** @type {any} */ (variables);
      const comment = (world.issueComments || []).find((c) => c.id === id);
      if (!comment) return missing('Comment');
      if (!input) return ok({ comment: { id, url: `https://linear.app/${world.org.urlKey}/issue/${comment.issue}#comment-${id}` } });
      if (world.failComments) return [200, { errors: [{ message: world.failComments }] }];
      const { comments } = world.issues[comment.issue];
      comments[comments.indexOf(comment.body)] = input.body;
      comment.body = input.body;
      return ok({ commentUpdate: { success: true } });
    }
    if (query.includes('fileUpload')) {
      const { filename } = /** @type {any} */ (variables);
      return ok({ fileUpload: { success: true, uploadFile: { uploadUrl: `${process.env.KICKFLIP_LINEAR_URL}/upload/${filename}`, assetUrl: `https://uploads.linear.app/${filename}`, headers: [{ key: 'x-signed', value: 'yes' }] } } });
    }
    if (query.includes('comments(first') && variables.filter.issue) {
      const { issue: { or: matches }, createdAt } = variables.filter;
      const matching = (identifier) => matches.some((m) => (m.project ? named(m.project, world.issues[identifier]?.project)
        : identifier === `${m.team.key.eq}-${m.number.eq}`));
      const nodes = (world.issueComments || []).filter((c) => matching(c.issue) && c.createdAt > createdAt.gt)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .map((c) => ({ id: c.id, body: c.body, createdAt: c.createdAt, url: `https://linear.app/${world.org.urlKey}/issue/${c.issue}#comment-${c.id}`, parent: c.parent ? { id: c.parent } : null, user: c.user, issue: { identifier: c.issue, project: world.issues[c.issue]?.project ? { id: world.issues[c.issue].project } : null } }));
      const from = Number(/** @type {any} */ (variables).after ?? 0);
      return ok({ comments: { nodes: nodes.slice(from, from + 100), pageInfo: { hasNextPage: from + 100 < nodes.length, endCursor: String(from + 100) } } });
    }
    if (query.includes('comments(first')) {
      const { project, body, createdAt } = variables.filter;
      const projectNamed = (c) => (project.id ? c.project === project.id.eq
        : world.teams.some((t) => t.projects.some((p) => p.id === c.project && p.name.toLowerCase() === project.name.eqIgnoreCase.toLowerCase())));
      const nodes = (world.comments || []).filter((c) => projectNamed(c) && c.body.startsWith(body.startsWith) && c.createdAt > createdAt.gt)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .map((c) => ({ id: c.id, body: c.body, createdAt: c.createdAt, url: `https://linear.app/${world.org.urlKey}/project/${c.project}#comment-${c.id}`, user: c.user ? { name: c.user } : null }));
      return ok({ comments: { nodes: nodes.slice(0, 100), pageInfo: { hasNextPage: nodes.length > 100 } } });
    }
    // An issue's history, in world.historyOrder, as a page of first from the index after names.
    const historyPage = (i, first, after) => {
      const all = [...(i.history || [])].sort((a, b) => (world.historyOrder === 'oldest' ? a.createdAt.localeCompare(b.createdAt) : b.createdAt.localeCompare(a.createdAt)));
      const from = after ? Number(after) : 0;
      return { nodes: all.slice(from, from + first), pageInfo: { hasNextPage: from + first < all.length, endCursor: String(from + first) } };
    };
    // Linear puts a new relation in the place of any other between the same two issues.
    if (query.includes('issueRelationCreate')) {
      const { issueId: from, relatedIssueId: to, type } = /** @type {any} */ (variables).input;
      world.relations = (world.relations || []).filter((r) => !([r.from, r.to].includes(from) && [r.from, r.to].includes(to)));
      world.relations.push({ id: `relation-${++next}`, type, from, to });
      return ok({ issueRelationCreate: { success: true } });
    }
    if (query.includes('issueRelationDelete')) {
      const { id } = /** @type {any} */ (variables);
      const held = world.relations || [];
      if (!held.some((r) => r.id === id)) return missing('IssueRelation');
      world.relations = held.filter((r) => r.id !== id);
      return ok({ issueRelationDelete: { success: true } });
    }
    if (query.includes('parentId: $parentId')) {
      const { id, parentId } = /** @type {any} */ (variables);
      world.issues[id].parent = parentId;
      return ok({ issueUpdate: { success: true } });
    }
    // What a query that asks for relations reads of issue identifier, each way a page of the count it names.
    if (world.failRelations && query.includes('inverseRelations')) return [200, { errors: [{ message: world.failRelations }] }];
    const relationsIn = (identifier) => {
      if (!query.includes('inverseRelations')) return {};
      const count = Number(/inverseRelations\(first: (\d+)/.exec(query)[1]);
      const page = (mine, other, as) => {
        const held = (world.relations || []).filter((r) => r[mine] === identifier);
        return { nodes: held.slice(0, count).map((r) => ({ id: r.id, type: r.type, [as]: { identifier: r[other] } })), pageInfo: { hasNextPage: held.length > count } };
      };
      const { parent } = world.issues[identifier];
      return { parent: parent ? { identifier: parent } : null, relations: page('from', 'to', 'relatedIssue'), inverseRelations: page('to', 'from', 'issue') };
    };
    if (query.includes('issueUpdate')) {
      const { id, stateId, assigneeId } = /** @type {any} */ (variables);
      const issue = world.issues[id];
      const before = historyPage(issue, 10);
      const entry = { id: `history-${crypto.randomUUID()}`, createdAt: world.now || new Date().toISOString(), actor: world.viewer };
      if (stateId) {
        const team = teamOf((t) => t.key === issue.team);
        Object.assign(entry, { fromState: stateOf(team, issue.state), toState: stateOf(team, stateId) });
        issue.state = stateId;
      }
      if (assigneeId) {
        const person = (who) => (who ? { id: who, name: who === world.viewer.id ? world.viewer.name : who } : null);
        Object.assign(entry, { fromAssignee: person(issue.assignee), toAssignee: person(assigneeId) });
        issue.assignee = assigneeId;
      }
      // First in the list, so edits made in one millisecond still read newest first.
      (issue.history ||= []).unshift(entry);
      return ok({ issueUpdate: { success: true, issue: { history: world.lateHistory ? before : historyPage(issue, 10) } } });
    }
    if (world.failLaterPages && query.includes('history(first') && (variables.after || /after: "/.test(query))) return [200, { errors: [{ message: 'Linear could not answer the page' }] }];
    const reads = [...query.matchAll(/(h\d+): issue\(id: "([^"]+)"\) \{ history\(first: (\d+), after: "(\d+)"\)/g)];
    if (reads.length) return ok(Object.fromEntries(reads.map(([, alias, id, first, after]) => [alias, { history: historyPage(world.issues[id], Number(first), after) }])));
    if (query.includes('issue(id')) {
      const identifier = variables.id;
      const issue = world.issues[identifier];
      if (!issue) return [200, { errors: [{ message: 'Entity not found: Issue', extensions: { type: 'not found' } }] }];
      const team = teamOf((t) => t.key === issue.team);
      const { id, name, type } = stateOf(team, issue.state);
      return ok({ issue: { id: `issue-${identifier}`, identifier, history: historyPage(issue, 10), title: issue.title || identifier, description: issue.description ?? null, url: `https://linear.app/${world.org.urlKey}/issue/${identifier}`, team: { key: team.key }, assignee: issue.assignee ? { id: issue.assignee, name: issue.assigneeName || issue.assignee } : null, state: { id, name, type }, project: projectNamed(issue.project) } });
    }
    if (query.includes('history(first')) {
      // An issue's updatedAt: its newest creation, change or comment.
      const updated = (identifier, i) => [i.createdAt || '', ...(i.history || []).map((h) => h.createdAt), ...(world.issueComments || []).filter((c) => c.issue === identifier).map((c) => c.createdAt)].sort().at(-1);
      const { or: matches, updatedAt } = variables.filter;
      const matching = (identifier, i) => matches.some((m) => (m.project ? named(m.project, i.project) : identifier === `${m.team.key.eq}-${m.number.eq}`));
      const nodes = Object.entries(world.issues)
        .filter(([identifier, i]) => matching(identifier, i) && updated(identifier, i) > updatedAt.gt)
        .sort(([ia, a], [ib, b]) => updated(ib, b).localeCompare(updated(ia, a)))
        .map(([identifier, i]) => ({ id: i.input?.id ?? `issue-${identifier}`, identifier, title: i.title || identifier, url: `https://linear.app/${world.org.urlKey}/issue/${identifier}`, createdAt: i.createdAt, project: i.project ? { id: i.project } : null, creator: { name: i.creator || 'Reporter' },
          history: historyPage(i, Number(/history\(first: (\d+)/.exec(query)[1])) }));
      const first = Number(/issues\(first: (\d+)/.exec(query)[1]);
      const from = variables.after ? Number(variables.after) : 0;
      return ok({ issues: { nodes: nodes.slice(from, from + first), pageInfo: { hasNextPage: from + first < nodes.length, endCursor: String(from + first) } } });
    }
    if (query.includes('issues(first: $count')) {
      if (world.failStates) return [200, { errors: [{ message: world.failStates }] }];
      const { filter, count } = /** @type {any} */ (variables);
      const assignee = (id) => (world.issues[id].assignee ? { id: world.issues[id].assignee } : null);
      const asked = filter.or.map((m) => `${m.team.key.eq}-${m.number.eq}`).filter((id) => world.issues[id]);
      return ok({ issues: { nodes: asked.slice(0, count).map((identifier) => ({ identifier, state: stateOf(teamOf((t) => t.key === world.issues[identifier].team), world.issues[identifier].state), assignee: assignee(identifier), ...relationsIn(identifier) })) } });
    }
    if (query.includes('issues(first')) {
      const open = (i) => !['completed', 'canceled'].includes(stateOf(teamOf((t) => t.key === i.team), i.state).type);
      const nodes = Object.entries(world.issues)
        .filter(([, i]) => i.team === variables.team && i.project === variables.project && open(i))
        .sort(([, a], [, b]) => (b.createdAt || '').localeCompare(a.createdAt || ''))
        .map(([identifier, i]) => ({ identifier, title: i.title || identifier, url: `https://linear.app/${world.org.urlKey}/issue/${identifier}`, createdAt: i.createdAt || '2026-11-20T10:00:00Z', state: stateOf(teamOf((t) => t.key === i.team), i.state), assignee: i.assignee ? { id: i.assignee } : null, creator: { name: i.creator || 'Reporter' }, ...relationsIn(identifier) }));
      return ok({ issues: { nodes: nodes.slice(0, 100), pageInfo: { hasNextPage: nodes.length > 100 } } });
    }
    const shape = (t) => ({ id: t.id, key: t.key, name: t.name, states: { nodes: t.states }, projects: { nodes: t.projects } });
    if (query.includes('teams(filter')) return ok({ teams: { nodes: world.teams.filter((t) => t.key === variables.key).map(shape) } });
    if (query.includes('teams(first') && query.includes('projects(first')) return [400, { errors: [{ message: 'Query too complex' }] }];
    if (query.includes('teams(first')) return ok({ teams: { nodes: world.teams.map(shape) } });
    if (query.includes('team(id')) return ok({ team: shape(teamOf((t) => t.id === variables.id)) });
    return [400, { errors: [{ message: `unknown query ${query}` }] }];
  }
  return {
    calls,
    async fetch(url, init) {
      const [status, body] = answer(JSON.parse(init.body), init.headers.authorization);
      return { ok: status === 200, status, json: async () => body };
    },
    async serve() {
      const http = await import('node:http');
      const server = http.createServer(async (req, res) => {
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        const bytes = Buffer.concat(chunks);
        if (req.method === 'PUT') {
          (world.uploads ||= []).push({ filename: req.url.split('/').pop(), bytes, headers: req.headers });
          res.writeHead(200).end();
          return;
        }
        const [status, out] = answer(JSON.parse(bytes.toString()), req.headers.authorization);
        res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(out));
      });
      await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
      return { url: `http://127.0.0.1:${server.address().port}/graphql`, close: () => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); }) };
    },
  };
}

export const linearWorld = () => ({
  key: 'lin_api_test_key',
  viewer: { id: 'user-me', name: 'Love' },
  org: { name: 'Acme', urlKey: 'acme' },
  teams: [
    { id: 'team-eng', key: 'ENG', name: 'Engineering', projects: [{ id: 'proj-audit', name: 'Backend Audit' }], states: [
      { id: 's-todo', name: 'Todo', type: 'unstarted', position: 1 }, { id: 's-prog', name: 'In Progress', type: 'started', position: 2 },
      { id: 's-rev', name: 'In Review', type: 'started', position: 3 }, { id: 's-done', name: 'Done', type: 'completed', position: 4 },
      { id: 's-cancel', name: 'Canceled', type: 'canceled', position: 5 }] },
    { id: 'team-ops', key: 'OPS', name: 'Ops', projects: [], states: [
      { id: 'o-todo', name: 'Todo', type: 'unstarted', position: 1 }, { id: 'o-doing', name: 'Doing', type: 'started', position: 2 },
      { id: 'o-shipped', name: 'Shipped', type: 'completed', position: 3 }] },
  ],
  issues: {},
});

// A stand-in process's keep-alive, as script text: an interval that exits the stand-in once the test process that wrote
// it (pid) is gone, so a test file that is killed or times out leaves no stand-in running. It replaces
// setInterval(() => {}, 1000); a stand-in that ends on its own sooner adds it with .unref().
export const untilTestEnds = (pid = process.pid) => `setInterval(() => { try { process.kill(${pid}, 0); } catch { process.exit(0); } }, 1000)`;

// Records the test process as Claude Code session `session` under home, so a bin/wait-events.mjs it spawns there
// has a live owning session (hub/live.mjs sessionGone).
export function ownSession(home, session, pid = process.pid) {
  const procStart = execFileSync('ps', ['-o', 'lstart=', '-p', String(pid)], { encoding: 'utf8', env: { ...process.env, TZ: 'UTC' } }).trim();
  fs.mkdirSync(path.join(home, '.claude', 'sessions'), { recursive: true });
  fs.writeFileSync(path.join(home, '.claude', 'sessions', `${pid}-${session}.json`), JSON.stringify({ pid, sessionId: session, cwd: home, procStart, kind: 'bg' }));
}

// A ps on a PATH of its own, for code a test runs in another process, that answers as /bin/ps does, and while
// stall(true) gives no answer at once (it kills itself), which live.mjs's ps() reads as it reads a ps that timed out on
// a heavily loaded Mac. Given standIn {lstart, ppid}, it answers live.mjs's start-time and parent queries itself,
// without ps: every running pid started at lstart (ps -o lstart= text) with parent ppid, so a test's own load can't
// push a real ps past that timeout, and gives that start in ps's table of every process. → {bin: the folder to put first on PATH, stall(on), stalls(): how many calls have
// given no answer so far}
export function stallingPs(dir, standIn = null) {
  const bin = path.join(dir, 'stalling-ps');
  const flag = path.join(dir, 'ps-stalls');
  fs.mkdirSync(bin, { recursive: true });
  const answers = standIn ? [
    'if [ "$1" = -o ] && [ "$3" = -p ]; then',
    '  case "$2" in',
    `    lstart=) kill -0 "$4" 2>/dev/null || exit 1; echo '${standIn.lstart}'; exit 0 ;;`,
    `    ppid=) kill -0 "$4" 2>/dev/null || exit 1; echo ${standIn.ppid}; exit 0 ;;`,
    `    pid=,lstart=) IFS=,; for p in $4; do kill -0 "$p" 2>/dev/null && echo "$p ${standIn.lstart}"; done; exit 0 ;;`,
    '  esac',
    'fi',
    // The hub's table of every process (hub/live.mjs psOnce): ps's own, with each lstart, its seventh column, made standIn's.
    `case "$1 $2" in "-axo "*lstart=*) /bin/ps "$@" | sed -E 's/^( *([^ ]+ +){6})([^ ]+ +){4}[^ ]+/\\1${standIn.lstart}/'; exit 0 ;; esac`,
  ] : [];
  const stalled = path.join(dir, 'ps-stalled');
  fs.writeFileSync(path.join(bin, 'ps'), ['#!/bin/sh', `[ -e '${flag}' ] && { echo >> '${stalled}'; kill -9 $$; }`, ...answers, 'exec /bin/ps "$@"', ''].join('\n'), { mode: 0o755 });
  return {
    bin,
    stall: (on) => (on ? fs.writeFileSync(flag, '') : fs.rmSync(flag, { force: true })),
    stalls: () => (fs.existsSync(stalled) ? fs.readFileSync(stalled, 'utf8').length : 0),
  };
}

// Runs fn while file, or a folder, can't be read, and gives it back as it was. → fn's answer
export async function unreadable(file, fn) {
  const { mode } = fs.statSync(file);
  fs.chmodSync(file, 0o000);
  try { return await fn(); } finally { fs.chmodSync(file, mode); }
}

// Resolves the next time a withFileLock in this process finds file's lock held and waits for it (hub/locks.mjs
// lockWaits). Call it before the step that makes the writer wait.
export const lockWaited = (file) => new Promise((resolve) => {
  const heard = (waited) => { if (waited === file) { lockWaits.off('wait', heard); resolve(); } };
  lockWaits.on('wait', heard);
});
// Runs writers while file's lock is held, releasing it once each waits at it, so each has made any read it makes
// outside the lock. held runs just before the release. → their answers
export async function atOnce(file, writers, held = () => {}) {
  const writer = new AsyncLocalStorage();
  const waiting = new Set();
  let all;
  const allWait = new Promise((resolve) => { all = resolve; });
  const seen = (waited) => {
    if (waited !== file || writer.getStore() === undefined) return;
    waiting.add(writer.getStore());
    if (waiting.size === writers.length) all();
  };
  lockWaits.on('wait', seen);
  let done;
  try {
    await withFileLock(file, async () => {
      done = Promise.all(writers.map((run, i) => writer.run(i, run)));
      await Promise.race([allWait, done]);
      held();
    });
    return await done;
  } finally { lockWaits.off('wait', seen); }
}

// A ps for the ps option of hub/live.mjs and process-tree.mjs stopAll, answering from rows, each {pid, ppid, pgid,
// args, start (ms)}, as /bin/ps answers with TZ=UTC: the rows -p names (every row for -A), one line each holding the
// -o fields asked for. rows is read at each call, so a test can add to it as it starts processes.
export function fakePs(rows) {
  const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const lstart = (ms) => {
    const d = new Date(ms);
    return `${DAYS[d.getUTCDay()]} ${MONTHS[d.getUTCMonth()]} ${String(d.getUTCDate()).padStart(2)} ${d.toISOString().slice(11, 19)} ${d.getUTCFullYear()}`;
  };
  const field = (row, name) => (name === 'lstart' ? lstart(row.start) : name === 'command' ? row.args : row[name]);
  return (argv) => {
    const fields = argv[argv.indexOf('-o') + 1].split(',').map((f) => f.replace(/=$/, ''));
    const pids = argv.includes('-A') ? null : argv[argv.indexOf('-p') + 1].split(',').map(Number);
    return rows.filter((r) => !pids || pids.includes(r.pid)).map((r) => `${fields.map((f) => field(r, f)).join(' ')}\n`).join('');
  };
}

// docs/adr/2026-12-04-0800-slack-goes-through-claudes-slack-connector-once-a-minute.md
// Claude's Slack connector as the hub's Slack call (hub/slack-connector.mjs slackConnector) uses it, over a world of
// messages and reactions: world {owner: the owner's user id, dms: {user id: DM channel}, url, messages: [{channel,
// user, name, text, thread_ts?, ts, files?, bot?}], reactions: [{channel, ts, name}]}. call(batch) posts each send as
// the owner, in order, a send to a user id in their DM and a thread_of reply in the thread of that send's message; adds
// each reaction; then answers asks and threads from the world. world.unreachable makes the call throw as one with no
// working Slack tools does; world.failing [ids] fails those sends, with world.error and world.reason. say(message) adds another person's message → its ts.
// calls: each batch handed to it.
export function fakeConnector(world) {
  const calls = [];
  let next = 1000;
  const say = ({ channel, user, name, text, thread_ts, files, bot }) => {
    const ts = `${1792800000 + ++next}.000100`;
    world.messages.push({ channel, user, ...(name ? { name } : {}), text, ...(thread_ts ? { thread_ts } : {}), ts, ...(files ? { files } : {}), ...(bot ? { bot } : {}) });
    return ts;
  };
  const top = (m) => !m.thread_ts || m.thread_ts === m.ts;
  const permalink = (m) => `${world.url}archives/${m.channel}/p${m.ts.replace('.', '')}${top(m) ? '' : `?thread_ts=${m.thread_ts}&cid=${m.channel}`}`;
  const shape = ({ ts, user, name, text, files, bot }) => ({ ts, user, name: name || user, text, ...(files ? { files } : {}), ...(bot ? { bot } : {}) });
  async function call(batch) {
    calls.push(structuredClone(batch));
    // world.unreachable answers with its word, as a call whose Slack tools fail; with world.postsFirst they fail only after
    // the sends have gone.
    if (world.unreachable && !world.postsFirst) return { sent: [], failed: [], asks: [], threads: [], unreachable: world.unreachable };
    const sent = [];
    const failed = [];
    const posted = new Map();
    for (const s of batch.sends) {
      if (world.failing?.includes(s.id)) { failed.push({ id: s.id, error: world.error || 'channel_not_found', ...(world.reason ? { reason: world.reason } : {}) }); continue; }
      if (s.react) {
        if (!world.reactions.some((r) => r.channel === s.react.channel && r.ts === s.react.ts && r.name === s.react.name)) world.reactions.push({ ...s.react });
        sent.push({ id: s.id, channel: s.react.channel, ts: s.react.ts });
        continue;
      }
      const parent = s.thread_of && posted.get(s.thread_of);
      if (s.thread_of && !parent) { failed.push({ id: s.id, error: 'its thread failed' }); continue; }
      const channel = parent?.channel || world.dms[s.channel] || s.channel;
      const thread_ts = parent?.ts || s.thread_ts;
      const there = s.since && world.messages.find((m) => m.channel === channel && m.user === world.owner && (m.thread_ts || undefined) === thread_ts
        && Number(m.ts) >= Number(s.since) && m.text.trim() === s.text.trim());
      if (there) { posted.set(s.id, { channel, ts: there.ts }); sent.push({ id: s.id, channel, ts: there.ts }); continue; }
      const ts = say({ channel, user: world.owner, text: s.text, thread_ts });
      posted.set(s.id, { channel, ts });
      sent.push({ id: s.id, channel, ts });
    }
    if (world.unreachable) return { sent, failed, asks: [], threads: [], unreachable: world.unreachable };
    // world.lost: the call posted, then timed out, so its answer is lost.
    if (world.lost) throw new Error('timed out');
    const asks = batch.reads.asks_since === null ? [] : world.messages.filter((m) => m.channel.startsWith('D') && /kickflip/i.test(m.text || '') && Number(m.ts) > Number(batch.reads.asks_since)).map((m) => ({
      channel: m.channel, ts: m.ts, thread_ts: m.thread_ts || m.ts, user: m.user, name: m.name || m.user, text: m.text, permalink: permalink(m), ...(m.bot ? { bot: true } : {}),
      ...(top(m) ? {} : { before: world.messages.filter((x) => x.channel === m.channel && (x.ts === m.thread_ts || x.thread_ts === m.thread_ts) && Number(x.ts) < Number(m.ts)).map((x) => ({ name: x.name || x.user, text: x.text })) }),
    }));
    const threads = batch.reads.threads.map((t) => ({ channel: t.channel, thread_ts: t.thread_ts,
      messages: world.messages.filter((m) => m.channel === t.channel && m.thread_ts === t.thread_ts && m.ts !== t.thread_ts && Number(m.ts) > Number(t.after)).map(shape) }));
    return { sent, failed, asks, threads };
  }
  return { call, calls, say };
}

// Replaces an item file's text under the file's lock, by a rename, as the server writes it, so a write the server makes
// from an earlier read of the file can't land half over this one (docs/adr/2026-11-09-2230-a-settle-move-checks-its-snapshot-under-the-item-files-lock.md).
export async function putWave(file, text) {
  await withFileLock(file, () => {
    fs.writeFileSync(`${file}.test.tmp`, text);
    fs.renameSync(`${file}.test.tmp`, file);
  });
}

// [A land leaves the browser tests it didn't edit to the nightly](../docs/adr/2026-12-25-2330-a-land-leaves-the-browser-tests-it-didnt-edit-to-the-nightly.md)
// Whether this run runs browser tests: Chrome is there, and the run doesn't leave them to the nightly. Every test that
// starts a Chrome skips by it, imported by this name, which board/test-map.json gives as browser.
export const chromeInstalled = fs.existsSync(chromePath()) && process.env.KICKFLIP_BROWSER_TESTS !== 'off';

/**
 * Gives a tab a screen of this size, and with touch a finger, or that many; a later call without touch turns or resizes
 * the same phone. A phone's scrollbars take no width. Never Chrome's mobile emulation, whose viewport can go back to the
 * page's top by itself just after a script's scroll.
 * @param {{cdp: (method: string, params?: object) => Promise<any>}} tab
 * @param {{width: number, height: number, scale?: number, touch?: boolean | number}} screen
 */
export async function setScreen(tab, { width, height, scale = 1, touch = false }) {
  await tab.cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile: false });
  if (!touch) return;
  await tab.cdp('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: Number(touch) });
  await tab.cdp('Emulation.setScrollbarsHidden', { hidden: true });
}

/**
 * Opens url in a tab and waits for that page's own load event: a tab's blank page sends one too, and so does the error
 * page of a navigation that failed, which throws here with Chrome's reason.
 * @param {{cdp: (method: string, params?: object) => Promise<any>, on: (listener: (m: any) => void) => () => void}} tab
 * @param {string} url
 */
export async function goTo(tab, url) {
  const loaded = new Set();
  let heard = () => {};
  const off = tab.on(({ method, params }) => {
    if (method !== 'Page.lifecycleEvent' || params.name !== 'load') return;
    loaded.add(params.loaderId);
    heard();
  });
  await tab.cdp('Page.enable');
  await tab.cdp('Page.setLifecycleEventsEnabled', { enabled: true });
  const { loaderId, errorText } = await tab.cdp('Page.navigate', { url });
  assert.ok(!errorText, `Chrome could not open ${url}: ${errorText}`);
  await /** @type {Promise<void>} */ (new Promise((resolve) => {
    heard = () => { if (loaded.has(loaderId)) resolve(); };
    heard();
  }));
  off();
}

/**
 * Empties what a file's tabs, which share one Chrome's storage, have saved at origin: the boards' copies, and what the
 * test before changed. Call it before the tab opens its page.
 * @param {{cdp: (method: string, params?: object) => Promise<any>}} tab @param {string} origin
 */
export const emptyStorage = (tab, origin) => tab.cdp('Storage.clearDataForOrigin', { origin, storageTypes: 'local_storage,indexeddb' });

// docs/adr/2026-11-13-1030-render-and-layout-tests-share-one-chrome-per-file.md
// One headless Chrome for the calling test file, started before its tests and stopped after them; each page a test loads
// gets a tab of its own. → {probe(url, width), port}
export function sharedChrome() {
  let chrome;
  const result = { get port() { return chrome.port; } };
  before(async () => {
    if (!chromeInstalled) return;
    chrome = await startChrome(tempDir('shared-chrome-'), ['--allow-file-access-from-files']);
  });
  after(async () => { await chrome?.stop(); });
  // Loads url at `width`px and returns the JSON the page writes into <pre id="probe">, once it is there. A page that
  // throws or rejects without reporting fails it at once with the page's error.
  result.probe = async (url, width, deviceScaleFactor = 1) => {
    const tab = await openTab(chrome.port);
    try {
      const thrown = [];
      tab.on((m) => { if (m.method === 'Runtime.exceptionThrown') thrown.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text); });
      await tab.cdp('Runtime.enable');
      await setScreen(tab, { width, height: 900, scale: deviceScaleFactor });
      await tab.cdp('Page.navigate', { url });
      let posted;
      await until(async () => {
        posted = (await tab.cdp('Runtime.evaluate', { expression: `document.getElementById('probe')?.textContent`, returnByValue: true })).result.value;
        assert.ok(posted || !thrown.length, `the page threw before it reported its layout:\n${thrown.join('\n')}`);
        return posted;
      }, 'the page reported its layout');
      return JSON.parse(posted);
    } finally { await tab.close(); }
  };
  return result;
}
