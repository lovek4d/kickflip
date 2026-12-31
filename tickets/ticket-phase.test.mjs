// [A Linear ticket and its task follow each other between Backlog and Todo](../docs/adr/2026-12-22-0510-a-linear-ticket-and-its-task-follow-each-other-between-backlog-and-todo.md)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fakeGh, writeUser } from '../shared/fake-gh.mjs';
import { tempDir } from '../shared/temp-dir.mjs';
import { fillRefs } from '../shared/refs.mjs';
import { fakeLinear, linearWorld } from '../shared/test-helpers.mjs';

const home = tempDir('ticket-phase-');
process.env.HOME = home;
process.env.PATH = `${fakeGh(home)}:${process.env.PATH}`;
writeUser(home, { login: 'owner' });
const { pollLinearComments } = await import('./linear-comments.mjs');
const { stateFor } = await import('./linear.mjs');
const { listBoards } = await import('../hub/boards.mjs');
const { runTicketRetries } = await import('../hub/ticket-retry.mjs');
const { recordEvents } = await import('../board/talked.mjs');
const { addItem, setItem } = await import('../board/cards.mjs');

const AT = '2026-12-21T10:00:00.000Z';
const write = (file, value) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(value)); };

// One board holding items, on Linear's ENG team unless tickets says otherwise, whose states gain a Backlog and a second
// unstarted state, each named unlike its type.
/** @param {any} t @param {string} route @param {any[]} items @param {{tickets?: Record<string, string>}} [options] */
async function ticketBoard(t, route, items, { tickets = { source: 'linear', workspace: 'acme', team: 'ENG', project: 'proj-audit' } } = {}) {
  const world = linearWorld();
  world.teams[0].states.unshift({ id: 's-back', name: 'Icebox', type: 'backlog', position: 0 });
  world.teams[0].states.push({ id: 's-next', name: 'Backlog of the week', type: 'unstarted', position: 1.5 });
  const linear = fakeLinear(world);
  const server = await linear.serve();
  process.env.KICKFLIP_LINEAR_URL = server.url;
  t.after(() => server.close());
  write(path.join(home, '.claude', 'kickflip', 'secrets.json'), { linear: { key: world.key, workspace: 'Acme', url_key: 'acme', viewer: world.viewer } });
  const dir = path.join(home, route);
  const file = path.join(dir, 'data/items.json');
  write(path.join(dir, 'board.json'), { items: 'data/items.json', slug: route, tickets });
  write(file, { repo: 'o/r', items: items.map((it) => ({ title: `feat: ${it.id}`, lane: 'todo', ...it })) });
  const boards = () => listBoards({ sites: { [route]: { dir, port: 1, github: 'o/r', cmd: [process.execPath, new URL('../board/server.mjs', import.meta.url).pathname] } } });
  const threadFile = (id) => path.join(dir, 'data/threads', `${route}__${id}.jsonl`);
  return {
    world, linear, dir, boards,
    ticket: (id, state, assignee = world.viewer.id) => { world.issues[id] = { team: 'ENG', project: 'proj-audit', state, assignee }; },
    poll: async () => { const failed = []; await pollLinearComments(boards(), failed); return failed; },
    item: (id) => JSON.parse(fs.readFileSync(file, 'utf8')).items.find((it) => it.id === id),
    set: (id, fields) => { const all = JSON.parse(fs.readFileSync(file, 'utf8')); Object.assign(all.items.find((it) => it.id === id), fields); write(file, all); },
    say: (id) => recordEvents(dir, [['item-message', { key: `${route}/${id}`, text: 'What about phones?' }]]),
    lines: (id) => (fs.existsSync(threadFile(id)) ? fs.readFileSync(threadFile(id), 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []).filter((m) => m.line?.startsWith('ticket-')).map((m) => fillRefs(m.text, m.refs)),
    moves: () => linear.calls.filter((c) => c.query.includes('issueUpdate')).length,
  };
}

test('Backlog and Todo are found by the state type, first in the team order, never by the name', () => {
  const states = [{ id: 'n', name: 'Backlog', type: 'unstarted', position: 2 }, { id: 'u', name: 'Up next', type: 'unstarted', position: 1 }, { id: 'i', name: 'Todo', type: 'backlog', position: 0 }];
  assert.deepEqual(['backlog', 'todo'].map((to) => stateFor(states, to)?.id), ['i', 'u']);
  assert.equal(stateFor([states[0]], 'backlog'), null, 'a team with no Backlog state');
});

test("the owner's first words move the task's ticket to Todo once, and the board's own move is not echoed back", async (t) => {
  const b = await ticketBoard(t, 'out', [{ id: 'T-1', phase: 'backlog', ticket: 'ENG-1' }]);
  b.ticket('ENG-1', 's-back');
  assert.deepEqual(await b.poll(), []);
  assert.deepEqual([b.world.issues['ENG-1'].state, b.item('T-1').phase, b.moves()], ['s-back', 'backlog', 0]);
  await b.say('T-1');
  assert.deepEqual(await b.poll(), []);
  assert.equal(b.world.issues['ENG-1'].state, 's-todo');
  await b.poll();
  await b.poll();
  assert.deepEqual([b.item('T-1').phase, b.moves(), b.lines('T-1')], ['discussing', 1, ['Moved ENG-1 to Todo on Linear']]);
});

test('a ticket moved in Linear moves its task, both ways, and the owner writing again moves it on', async (t) => {
  const b = await ticketBoard(t, 'in', [{ id: 'T-1', phase: 'backlog', ticket: 'ENG-1', waits_on_owner: { on: 'close', at: AT } }]);
  b.ticket('ENG-1', 's-back');
  await b.poll();
  b.world.issues['ENG-1'].state = 's-next';
  await b.poll();
  assert.deepEqual([b.item('T-1').phase, Boolean(b.item('T-1').talked_at), b.item('T-1').waits_on_owner.on], ['discussing', true, 'close']);
  b.world.issues['ENG-1'].state = 's-back';
  await b.poll();
  await b.poll();
  assert.deepEqual([b.item('T-1').phase, b.item('T-1').talked_at, b.item('T-1').waits_on_owner.on], ['backlog', undefined, 'close']);
  assert.equal(b.moves(), 0, 'the board moved nothing in Linear');
  await b.say('T-1');
  await b.poll();
  assert.equal(b.world.issues['ENG-1'].state, 's-todo');
  assert.deepEqual(b.lines('T-1'), ['Moved to Discussing: ENG-1 is in Backlog of the week on Linear', 'Moved to Backlog: ENG-1 is in Icebox on Linear', 'Moved ENG-1 to Todo on Linear']);
});

test('a ticket already in Todo takes its Backlog task to Discussing the first time it is read', async (t) => {
  const b = await ticketBoard(t, 'placed', [{ id: 'T-1', phase: 'backlog', ticket: 'ENG-1' }]);
  b.ticket('ENG-1', 's-todo', 'someone-else');
  await b.poll();
  assert.deepEqual([b.item('T-1').phase, b.world.issues['ENG-1'].state], ['discussing', 's-todo']);
});

test('a ticket put back in Backlog leaves a task past Discussing where it is, and is left there itself', async (t) => {
  const b = await ticketBoard(t, 'past', [{ id: 'T-1', phase: 'ready', ticket: 'ENG-1' }]);
  b.ticket('ENG-1', 's-todo');
  await b.poll();
  b.world.issues['ENG-1'].state = 's-back';
  await b.poll();
  await b.poll();
  assert.deepEqual([b.item('T-1').phase, b.world.issues['ENG-1'].state, b.moves()], ['ready', 's-back', 0]);
});

test('only Backlog and Todo move: a ticket in any other state, and a task not sorted or past Todo, stay', async (t) => {
  const b = await ticketBoard(t, 'only', [
    { id: 'T-1', phase: 'discussing', ticket: 'ENG-1' }, { id: 'T-2', phase: 'backlog', ticket: 'ENG-2' }, { id: 'T-3', phase: 'staging', ticket: 'ENG-3' },
    { id: 'T-4', ticket: 'ENG-4' }, { id: 'T-5', lane: 'progress', phase: 'building', ticket: 'ENG-5' }, { id: 'T-6', phase: 'discussing', ticket: 'ENG-6' }]);
  const states = { 'ENG-1': 's-prog', 'ENG-2': 's-rev', 'ENG-3': 's-done', 'ENG-4': 's-todo', 'ENG-5': 's-back', 'ENG-6': 's-triage' };
  b.world.teams[0].states.push({ id: 's-triage', name: 'Triage', type: 'triage', position: -1 });
  for (const [id, state] of Object.entries(states)) b.ticket(id, state);
  assert.deepEqual(await b.poll(), []);
  assert.deepEqual(Object.fromEntries(Object.keys(states).map((id) => [id, b.world.issues[id].state])), states);
  assert.deepEqual(['T-1', 'T-2', 'T-3', 'T-4', 'T-5', 'T-6'].map((id) => b.item(id).phase), ['discussing', 'backlog', 'staging', undefined, 'building', 'discussing']);
});

test("an unassigned ticket moves and stays unassigned; someone else's is left, said once", async (t) => {
  const b = await ticketBoard(t, 'whose', [{ id: 'T-1', phase: 'discussing', talked_at: AT, ticket: 'ENG-1' },{ id: 'T-2', phase: 'discussing', talked_at: AT, ticket: 'ENG-2' }]);
  b.ticket('ENG-1', 's-back', null);
  b.ticket('ENG-2', 's-back', 'someone-else');
  await b.poll();
  await b.poll();
  assert.deepEqual([b.world.issues['ENG-1'].state, b.world.issues['ENG-1'].assignee, b.world.issues['ENG-2'].state], ['s-todo', null, 's-back']);
  assert.deepEqual([b.item('T-2').phase, b.lines('T-2')], ['discussing', ['Left ENG-2 as it is on Linear: assigned to someone else']]);
});

test("a failed move is said once and retried by the hub's check, and dropped once the task is back in Backlog", async (t) => {
  const b = await ticketBoard(t, 'fails', [{ id: 'T-1', phase: 'discussing', talked_at: AT, ticket: 'ENG-1' }]);
  b.ticket('ENG-1', 's-back');
  // The team can't be read, so the move fails after the ticket's own read.
  const real = globalThis.fetch;
  globalThis.fetch = async (url, init) => (String(init?.body).includes('teams(filter') ? new Response(JSON.stringify({ errors: [{ message: 'down' }] })) : real(url, init));
  t.after(() => { globalThis.fetch = real; });
  await b.poll();
  await b.poll();
  assert.deepEqual([b.item('T-1').ticket_retry, b.lines('T-1')], ['todo', ["Couldn't move ENG-1 to Todo on Linear: Linear: down"]]);
  b.set('T-1', { phase: 'backlog' });
  await runTicketRetries(b.boards(), []);
  assert.equal(b.item('T-1').ticket_retry, undefined);
});

test('a ticket kickflip makes starts in the place its task stands for', async (t) => {
  const b = await ticketBoard(t, 'made', [{ id: 'T-1', phase: 'staging' }]);
  const { key } = await addItem(b.dir, 'made', { title: 'feat: a task to talk about', phase: 'discussing', newTicket: true, notes: 'Why.' });
  await setItem(b.dir, 'made/T-1', { newTicket: true });
  const stateOf = (id) => b.world.issues[b.item(id).ticket].state;
  assert.deepEqual([stateOf(key.split('/')[1]), stateOf('T-1')], ['s-back', 's-todo']);
});

test('a GitHub board asks Linear nothing and moves nothing', async (t) => {
  const b = await ticketBoard(t, 'gh', [{ id: 'T-1', phase: 'backlog', ticket: '#7' }, { id: 'T-2', phase: 'discussing', ticket: '#8' }], { tickets: { source: 'github' } });
  assert.deepEqual(await b.poll(), []);
  assert.deepEqual([b.linear.calls.length, b.item('T-1'), b.item('T-2').ticket_placed], [0, { title: 'feat: T-1', lane: 'todo', id: 'T-1', phase: 'backlog', ticket: '#7' }, undefined]);
});
