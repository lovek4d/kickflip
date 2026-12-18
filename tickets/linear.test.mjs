import { web, write, inProcessHub } from '../hub/hub-fixture.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fakeLinear, linearWorld } from '../shared/test-helpers.mjs';
import { linearClient, linearStatus, readLinearKey, removeLinearKey, saveLinearKey, savedClient, stateFor, stageOf } from './linear.mjs';
import { tempDir } from '../shared/temp-dir.mjs';

function withHome(t) {
  const home = tempDir('linear-');
  const old = process.env.HOME;
  process.env.HOME = home;
  t.after(() => { if (old === undefined) delete process.env.HOME; else process.env.HOME = old; });
  return path.join(home, '.claude', 'kickflip', 'secrets.json');
}
const linearIn = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')).linear; } catch { return undefined; } };

test('the client reads the viewer and teams, creates projects and issues, and finds issues by identifier through the fetch it is given', async (t) => {
  withHome(t);
  const world = linearWorld();
  const linear = fakeLinear(world);
  const client = linearClient(world.key, { fetch: linear.fetch });
  assert.deepEqual(await client.viewer(), { viewer: { id: 'user-me', name: 'Love' }, workspace: 'Acme', url_key: 'acme' });
  assert.deepEqual((await client.teams()).map((t) => [t.key, t.name, t.projects.map((p) => p.name)]), [['ENG', 'Engineering', ['Backend Audit']], ['OPS', 'Ops', []]]);
  const project = await client.createProject('OPS', 'Hub board');
  assert.deepEqual([project.name, project.team], ['Hub board', 'OPS']);
  assert.deepEqual(linear.calls.at(-1).variables.input, { name: 'Hub board', teamIds: ['team-ops'] });
  const byId = await client.createIssue({ team: 'ENG', project: 'proj-audit', title: 'Rate limits', description: 'Why' });
  const byName = await client.createIssue({ team: 'ENG', project: 'backend audit', title: 'Second' });
  const { id, ...input } = world.issues[byId.identifier].input;
  assert.match(id, /^[0-9a-f-]{36}$/, 'under an id of its own making');
  assert.deepEqual([byId.identifier, input], ['ENG-102', { teamId: 'team-eng', projectId: 'proj-audit', title: 'Rate limits', description: 'Why' }]);
  assert.equal(world.issues[byName.identifier].input.projectId, 'proj-audit');
  const sub = await client.createIssue({ team: 'ENG', project: 'proj-audit', title: 'A slice', description: 'Its part', assignee: null, parent: byId.identifier });
  assert.equal(world.issues[sub.identifier].input.parentId, `issue-${byId.identifier}`, "a sub-issue names its parent by the parent's id");
  await assert.rejects(client.createIssue({ team: 'ENG', project: 'Nope', title: 'x' }), /no project Nope/);
  await assert.rejects(client.createIssue({ team: 'ZZZ', project: 'x', title: 'x' }), /no team ZZZ/);
  assert.deepEqual(await client.issue('ENG-102'), { identifier: 'ENG-102', team: 'ENG', assignee: null, state: { id: 's-todo', name: 'Todo', type: 'unstarted' }, project: null });
  assert.equal(await client.issue('ENG-9999'), null);
  await assert.rejects(linearClient('wrong', { fetch: linear.fetch }).viewer(), { message: 'Linear refused the key.', status: 400 });
  await assert.rejects(linearClient(world.key, { fetch: async () => { throw new Error('offline'); } }).viewer(), /Could not reach Linear: offline/);
});

// [One hub-wide record of our own posts](../docs/adr/2026-12-14-1406-one-hub-wide-record-of-our-own-posts.md)
test("each ticket, change and comment the client reads says whether it is kickflip's own, and an edit the owner makes to the same history entry is theirs", async (t) => {
  withHome(t);
  const world = linearWorld();
  const client = linearClient(world.key, /** @type {any} */ ({ fetch: fakeLinear(world).fetch }));
  const since = new Date(Date.now() - 60_000).toISOString();
  const made = (await client.createIssue(/** @type {any} */ ({ team: 'ENG', project: 'proj-audit', title: 'Ours' }))).identifier;
  const createdAt = new Date().toISOString();
  Object.assign(world.issues[made], { project: 'proj-audit', createdAt });
  world.issues['ENG-1'] = { team: 'ENG', project: 'proj-audit', state: 's-todo', assignee: null, createdAt };
  const news = async () => Object.fromEntries((await client.ticketNews({ projects: ['Backend Audit'] }, { since })).map((i) => [i.identifier, i]));
  const changes = async () => (await news())['ENG-1'].changes.map((c) => [c.field, c.to, c.ours]);
  assert.deepEqual([(await news())[made].ours, (await news())['ENG-1'].ours], [true, false]);

  await client.assignIssue('ENG-1', 'user-me');
  await client.moveIssue(await client.issue('ENG-1'), 'started');
  assert.deepEqual((await changes()).sort(), [['assignee', 'Love', true], ['state', 'In Progress', true]]);
  // Linear groups a nearby edit into the same entry: the owner moves it on and retitles it.
  Object.assign(world.issues['ENG-1'].history[0], { toState: { id: 's-done', name: 'Done' }, fromTitle: 'One', toTitle: 'Two' });
  assert.deepEqual((await changes()).sort(), [['assignee', 'Love', true], ['state', 'Done', false], ['title', 'Two', false]]);

  // An entry missing from the edit's own answer is read once more.
  Object.assign(world, { lateHistory: true });
  world.issues['ENG-1'].history = [];
  await client.reopenIssue(await client.issue('ENG-1'));
  assert.deepEqual(await changes(), [['state', 'In Review', true]]);

  const { id } = await client.postComment('ENG-1', 'Ours');
  world.issueComments.push({ id: 'theirs', issue: 'ENG-1', body: 'Theirs', createdAt: new Date().toISOString(), user: world.viewer });
  const comments = await client.issueComments({ tickets: ['ENG-1'] }, { since });
  assert.deepEqual(Object.fromEntries(comments.map((c) => [c.id, c.ours])), { [id]: true, theirs: false });
});

test("a card's target maps to the team's workflow state by type and name, and a closed issue never reopens", async (t) => {
  withHome(t);
  const world = linearWorld();
  const [eng, ops] = world.teams;
  assert.deepEqual(['started', 'review', 'done', 'planned'].map((t) => stateFor(eng.states, t)?.name ?? null), ['In Progress', 'In Review', 'Done', null]);
  assert.deepEqual(['started', 'review', 'done'].map((t) => stateFor(ops.states, t)?.name ?? null), ['Doing', null, 'Shipped']);
  const reviewFirst = [{ id: 'r', name: 'Code Review', type: 'started', position: 1 }, { id: 'w', name: 'Working', type: 'started', position: 2 }];
  assert.deepEqual([stateFor(reviewFirst, 'started').id, stateFor(reviewFirst, 'review').id], ['w', 'r']);
  world.issues['ENG-1'] = { team: 'ENG', assignee: 'user-me', state: 's-todo' };
  world.issues['OPS-2'] = { team: 'OPS', assignee: 'user-me', state: 'o-todo' };
  const client = linearClient(world.key, { fetch: fakeLinear(world).fetch });
  const move = async (id, target) => client.moveIssue(await client.issue(id), target);
  assert.equal(await move('ENG-1', 'started'), 'In Progress');
  assert.equal(await move('ENG-1', 'started'), null);
  assert.equal(await move('ENG-1', 'review'), 'In Review');
  assert.equal(await move('ENG-1', 'done'), 'Done');
  assert.equal(await move('ENG-1', 'started'), null);
  assert.equal(world.issues['ENG-1'].state, 's-done');
  assert.equal(await move('OPS-2', 'review'), null);
  assert.equal(world.issues['OPS-2'].state, 'o-todo');
  assert.equal(await client.issue('ENG-404'), null);
});

test('the stage order treats review as later than started and completed or canceled as done', () => {
  const states = [
    { type: 'backlog', name: 'Backlog' }, { type: 'triage', name: 'Triage' }, { type: 'unstarted', name: 'Todo' },
    { type: 'started', name: 'Working' }, { type: 'started', name: 'Code REVIEW' },
    { type: 'completed', name: 'Shipped' }, { type: 'canceled', name: 'Canceled' },
  ];
  assert.deepEqual(states.map(stageOf), [0, 0, 0, 1, 2, 3, 3]);
});

test('moveIssue skips an issue already there or past the target without a call, and a team with no such state before mutating', async () => {
  const world = linearWorld();
  const linear = fakeLinear(world);
  const client = linearClient(world.key, { fetch: linear.fetch });
  world.issues['ENG-2'] = { team: 'ENG', assignee: 'user-me', state: 's-rev' };
  world.issues['ENG-3'] = { team: 'ENG', assignee: 'user-me', state: 's-cancel' };
  for (const id of ['ENG-2', 'ENG-3']) {
    const issue = await client.issue(id);
    linear.calls.length = 0;
    assert.equal(await client.moveIssue(issue, 'started'), null);
    assert.equal(linear.calls.length, 0);
  }
  world.issues['OPS-1'] = { team: 'OPS', assignee: 'user-me', state: 'o-todo' };
  const issue = await client.issue('OPS-1');
  linear.calls.length = 0;
  assert.equal(await client.moveIssue(issue, 'review'), null);
  assert.equal(linear.calls.length, 1);
  assert.ok(!linear.calls.some((c) => c.query.includes('issueUpdate')));
});

test('the key is saved once Linear answers, as refused when Linear refuses it, in a mode 600 file, and its status names the workspace without the key', async (t) => {
  const file = withHome(t);
  const world = linearWorld();
  const { fetch } = fakeLinear(world);
  assert.deepEqual(linearStatus(), { set: false });
  for (const bad of ['', '   ', 'two words']) await assert.rejects(saveLinearKey(bad, { fetch }), { status: 400 });
  await assert.rejects(saveLinearKey(world.key, { fetch: async () => { throw new Error('offline'); } }), { status: 502 });
  assert.equal(fs.existsSync(file), false);
  assert.deepEqual(await saveLinearKey('lin_api_wrong', { fetch }), { set: true, refused: true });
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.deepEqual(await saveLinearKey(` ${world.key} `, { fetch }), { set: true, workspace: 'Acme', url_key: 'acme' });
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.deepEqual([readLinearKey().key, readLinearKey().viewer], [world.key, { id: 'user-me', name: 'Love' }]);
  assert.doesNotMatch(JSON.stringify(linearStatus()), /lin_api/);
  const key = world.key;
  world.key = 'lin_api_rotated';
  await assert.rejects(savedClient({ fetch }).teams(), { message: 'Linear refused the key.' });
  assert.deepEqual(linearStatus(), { set: true, refused: true, workspace: 'Acme', url_key: 'acme' });
  world.key = key;
  await savedClient({ fetch }).teams();
  assert.deepEqual(linearStatus(), { set: true, workspace: 'Acme', url_key: 'acme' });
  assert.deepEqual(removeLinearKey(), { set: false });
  assert.equal(linearIn(file), undefined);
});

test("the hub saves the Linear key from its settings form, serves only the workspace, lists teams and projects, and creates a project", async (t) => {
  fs.rmSync(web, { recursive: true, force: true });
  write(path.join(web, 'manifest.json'), { version: 1, sites: {} });
  const world = linearWorld();
  const linear = fakeLinear(world);
  const server = await linear.serve();
  t.after(() => server.close());
  process.env.KICKFLIP_LINEAR_URL = server.url;
  const { base } = await inProcessHub(t);
  const form = (body) => fetch(`${base}/_hub/settings/linear`, { method: 'POST', headers: { accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded' }, body });
  assert.deepEqual(await (await fetch(`${base}/_hub/api/linear`)).json(), { set: false });
  assert.equal((await (await fetch(`${base}/_hub/api/settings`)).json()).linear.summary, 'No key');
  assert.equal((await form('key=two%20words')).status, 400);
  const refused = await form('key=wrong');
  assert.equal(refused.status, 200);
  assert.deepEqual((await refused.json()).linear, { set: true, refused: true, title: 'Linear key', down: 'doesn’t work',
    sub: 'Linear refused the key. Make a new one in Linear › Settings › Security & access › Personal API keys and paste it here.',
    keys: { url: 'https://linear.app/settings/account/security', label: 'Linear › Settings › Security & access › Personal API keys' }, summary: 'Key doesn’t work' });
  assert.deepEqual(await (await fetch(`${base}/_hub/api/linear`)).json(), { set: true, refused: true });
  const saved = await form(`key=${world.key}`);
  assert.equal(saved.status, 200);
  const text = await saved.text();
  assert.doesNotMatch(text, /lin_api/);
  assert.deepEqual(JSON.parse(text).linear, { set: true, title: 'Acme workspace', sub: 'Key ••••••••', summary: 'Key set · Acme workspace' });
  assert.equal(fs.statSync(path.join(web, 'secrets.json')).mode & 0o777, 0o600);
  const listed = await (await fetch(`${base}/_hub/api/linear`)).text();
  assert.doesNotMatch(listed, /lin_api/);
  assert.deepEqual(JSON.parse(listed), { set: true, workspace: 'Acme', url_key: 'acme', teams: [{ key: 'ENG', name: 'Engineering' }, { key: 'OPS', name: 'Ops' }],
    projects: [{ id: 'proj-audit', name: 'Backend Audit', team: 'ENG' }] });
  const create = (body, type = 'application/json') => fetch(`${base}/_hub/linear/projects`, { method: 'POST', headers: { 'content-type': type }, body: JSON.stringify(body) });
  assert.equal((await create({ team: 'eng', name: 'x' })).status, 400);
  assert.equal((await create({ team: 'OPS', name: 'Hub' }, 'text/plain')).status, 403);
  assert.deepEqual(await (await create({ team: 'OPS', name: 'Hub board' })).json(), { id: 'proj-101', name: 'Hub board', team: 'OPS' });
  world.key = 'lin_api_revoked';
  assert.deepEqual(await (await fetch(`${base}/_hub/api/linear`)).json(), { set: true, refused: true, workspace: 'Acme', url_key: 'acme', error: 'Linear refused the key.' });
  assert.equal((await (await fetch(`${base}/_hub/api/settings`)).json()).linear.summary, 'Key doesn’t work · Acme workspace');
  const calls = linear.calls.length;
  assert.deepEqual(await (await fetch(`${base}/_hub/api/linear`)).json(), { set: true, refused: true, workspace: 'Acme', url_key: 'acme' });
  assert.equal(linear.calls.length, calls);
  assert.equal((await form('remove=1')).status, 200);
  assert.equal(JSON.parse(fs.readFileSync(path.join(web, 'secrets.json'), 'utf8')).linear, undefined);
  assert.equal((await create({ team: 'OPS', name: 'Again' })).status, 400);
});

test('a board on Linear falls back to no ticket source when the hub starts with no Linear key, and when Hub settings removes the key', async (t) => {
  fs.rmSync(web, { recursive: true, force: true });
  const site = path.join(web, 'sites', 'app');
  const linearTickets = { source: 'linear', workspace: 'acme', team: 'ENG', project: 'proj-audit' };
  const config = path.join(site, 'board.json');
  const wave = path.join(site, 'data', 'items.json');
  write(config, { title: 'App', items: 'data/items.json', slug: 'app', tickets: linearTickets });
  write(wave, { title: 'App', items: [{ id: 'ENG-9', title: 'Old', ticket: 'ENG-9' }] });
  const cards = fs.readFileSync(wave, 'utf8');
  write(path.join(web, 'manifest.json'), { version: 1, sites: { app: { dir: site, cmd: ['/usr/bin/false', 'board/server.mjs'] } } });
  const world = linearWorld();
  const linear = fakeLinear(world);
  const server = await linear.serve();
  t.after(() => server.close());
  process.env.KICKFLIP_LINEAR_URL = server.url;
  const hub = await inProcessHub(t);
  const tickets = () => JSON.parse(fs.readFileSync(config, 'utf8')).tickets;
  assert.equal(tickets(), undefined);
  assert.ok(hub.lines.includes('linear: /app fell back to no ticket source: Hub has no Linear key'), hub.lines.join('\n'));
  const form = (body) => fetch(`${hub.base}/_hub/settings/linear`, { method: 'POST', headers: { accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded' }, body });
  assert.equal((await form(`key=${world.key}`)).status, 200);
  fs.writeFileSync(config, JSON.stringify({ ...JSON.parse(fs.readFileSync(config, 'utf8')), tickets: linearTickets }));
  assert.equal((await form('remove=1')).status, 200);
  assert.equal(tickets(), undefined);
  assert.equal(fs.readFileSync(wave, 'utf8'), cards);
});

test('teams come A–Z by key and each team lists only its open projects A–Z by name, numbers by value', async () => {
  const world = linearWorld();
  world.teams.reverse();
  world.teams.find((t) => t.key === 'ENG').projects = [
    { id: 'a', name: 'zeta', status: { type: 'started' } }, { id: 'b', name: 'Alpha 10', status: { type: 'planned' } },
    { id: 'c', name: 'Alpha 2' }, { id: 'd', name: 'Beta', status: { type: 'completed' } }, { id: 'e', name: 'Gamma', status: { type: 'canceled' } },
    { id: 'f', name: 'beta two', status: { type: 'paused' } },
  ];
  const teams = await linearClient(world.key, { fetch: fakeLinear(world).fetch }).teams();
  assert.deepEqual(teams.map((t) => t.key), ['ENG', 'OPS']);
  assert.deepEqual(teams[0].projects.map((p) => p.name), ['Alpha 2', 'Alpha 10', 'beta two', 'zeta']);
});

// [Any session subscribes to a Linear project or ticket](../docs/adr/2026-12-09-0130-any-session-subscribes-to-a-linear-project-or-ticket.md)
test("one comments query covers projects and single tickets, and one issues query reads their new issues and changes, each oldest first", async () => {
  const world = linearWorld();
  world.teams[0].projects.push({ id: 'proj-web', name: 'Web' });
  const open = (id, project, createdAt) => { world.issues[id] = { team: 'ENG', project, state: 's-todo', createdAt, title: `${id} title` }; };
  open('ENG-1', 'proj-audit', '2026-12-01T00:00:00Z');
  open('ENG-2', 'proj-web', '2026-12-02T00:00:00Z');
  open('ENG-3', 'proj-web', '2026-12-03T00:00:00Z');
  open('ENG-4', 'proj-other', '2026-12-04T00:00:00Z');
  const say = (issue, at) => (world.issueComments ||= []).push({ id: `c-${issue}-${at}`, issue, body: `on ${issue}`, createdAt: `2026-12-0${at}T00:00:00Z`, user: { id: 'u', name: 'Ann' } });
  say('ENG-3', 6); say('ENG-1', 5); say('ENG-2', 7); say('ENG-4', 8); say('ENG-1', 1);
  const linear = fakeLinear(world);
  const client = linearClient(world.key, { fetch: linear.fetch });
  const heard = await client.issueComments({ projects: ['backend audit'], tickets: ['ENG-2'] }, { since: '2026-12-02T00:00:00Z' });
  assert.deepEqual(heard.map((c) => c.issue), ['ENG-1', 'ENG-2'], "the project's issues and the one ticket, after since, never another issue of its project");
  assert.equal(linear.calls.filter((c) => c.query.includes('comments(first')).length, 1);
  world.issues['ENG-1'].history = [
    { createdAt: '2026-12-05T00:00:00Z', actor: { name: 'Ann' }, fromState: { name: 'Todo' }, toState: { name: 'Done' }, fromAssignee: { name: 'Bo' }, toAssignee: null },
    { createdAt: '2026-12-01T06:00:00Z', actor: { name: 'Ann' }, fromTitle: 'old', toTitle: 'ENG-1 title' },
  ];
  world.issues['ENG-4'].history = [{ createdAt: '2026-12-06T00:00:00Z', actor: null, fromTitle: 'a', toTitle: 'b' }];
  const news = await client.ticketNews({ projects: ['web'], tickets: ['ENG-1'] }, { since: '2026-12-01T12:00:00Z' });
  assert.deepEqual(news, [
    { identifier: 'ENG-1', title: 'ENG-1 title', url: 'https://linear.app/acme/issue/ENG-1', createdAt: '2026-12-01T00:00:00Z', project: 'proj-audit', creator: 'Reporter', ours: false, changes: [
      { field: 'state', from: 'Todo', to: 'Done', by: 'Ann', at: '2026-12-05T00:00:00Z', ours: false },
      { field: 'assignee', from: 'Bo', to: null, by: 'Ann', at: '2026-12-05T00:00:00Z', ours: false },
    ] },
    { identifier: 'ENG-2', title: 'ENG-2 title', url: 'https://linear.app/acme/issue/ENG-2', createdAt: '2026-12-02T00:00:00Z', project: 'proj-web', creator: 'Reporter', ours: false, changes: [] },
    { identifier: 'ENG-3', title: 'ENG-3 title', url: 'https://linear.app/acme/issue/ENG-3', createdAt: '2026-12-03T00:00:00Z', project: 'proj-web', creator: 'Reporter', ours: false, changes: [] },
  ], "the issues updated since in the projects and among the tickets, oldest created first, each with its changes since, oldest first; never another project's");
  assert.equal(linear.calls.filter((c) => c.query.includes('history(first')).length, 1);
  assert.deepEqual(await client.ticketView('ENG-2'), { ticket: 'ENG-2', title: 'ENG-2 title', state: 'Todo', assignee: null, url: 'https://linear.app/acme/issue/ENG-2' });
  assert.equal(await client.ticketView('ENG-404'), null);
  assert.deepEqual((await client.issue('ENG-2')).project, { id: 'proj-web', name: 'Web' });
});
