// [One stored mark keeps a task off the tracker](../docs/adr/2026-12-25-1340-one-stored-mark-keeps-a-task-off-the-tracker.md)
// A task marked no_ticket stays on the board: no ticket, and nothing said to GitHub or Linear.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fakeGh, writeUser } from '../shared/fake-gh.mjs';
import { tempDir } from '../shared/temp-dir.mjs';
import { fakeLinear, linearWorld } from '../shared/test-helpers.mjs';
import { STARTED, withNotes } from './board-fixture.mjs';

const home = fs.realpathSync(tempDir('onboarding-internal-'));
process.env.HOME = home;
process.env.PATH = `${fakeGh(home)}:${process.env.PATH}`;
writeUser(home, { login: 'owner' });
const { main } = await import('./bin/board.mjs');
const { saveBoardSettings, commitRefs } = await import('./store.mjs');
const { pollLinearComments } = await import('../tickets/linear-comments.mjs');
const { commentTicket, followPRs, moveTicket, reopenTicket } = await import('../tickets/tickets.mjs');
const { listBoards } = await import('../hub/boards.mjs');

const kickflip = path.join(home, '.claude', 'kickflip');
const write = (file, value) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value)); };
const read = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const LINEAR = { source: 'linear', workspace: 'acme', team: 'ENG', project: 'proj-audit' };
const here = path.dirname(new URL(import.meta.url).pathname);

const world = linearWorld();
const linear = fakeLinear(world);
const server = await linear.serve();
process.env.KICKFLIP_LINEAR_URL = server.url;
test.after(() => server.close());
write(path.join(kickflip, 'secrets.json'), { linear: { key: world.key, workspace: 'Acme', url_key: 'acme', viewer: world.viewer } });

const gh = [];
const run = async (cmd, argv) => {
  gh.push(argv.join(' '));
  if (argv[1] === 'create') return { status: 0, stdout: `https://github.com/${argv[argv.indexOf('--repo') + 1]}/issues/${gh.length}\n` };
  return { status: 1, stderr: `no fake for gh ${argv.join(' ')}` };
};
const cli = (route, ...args) => main(withNotes(['--site', route, ...args]), { run, linearFetch: linear.fetch });
const manifest = { sites: {} };
const staged = (id, title, fields = {}) => ({ id, title, lane: 'todo', phase: 'staging', size: 'small', plan: 'notes.md', ...STARTED, ...fields });

async function board(route, tickets, items, settings = {}) {
  const site = path.join(kickflip, 'sites', route);
  write(path.join(site, 'board.json'), { title: route, items: 'data/items.json', slug: route, ...settings });
  write(path.join(site, 'data', 'items.json'), { title: route, repo: `o/${route}`, items });
  write(path.join(site, 'data', 'owner.json'), { topics: [], items: [] });
  write(path.join(site, 'data', 'notes.md'), '# Notes\n\nWrite the script.\n');
  write(path.join(site, 'data', 'events.jsonl'), '');
  manifest.sites[route] = { dir: site, port: 1, cmd: ['node', path.join(here, 'server.mjs')], github: `o/${route}`, branch: 'main' };
  write(path.join(kickflip, 'manifest.json'), manifest);
  await saveBoardSettings(site, { tickets });
  return { site, item: (id) => read(path.join(site, 'data', 'items.json')).items.find((it) => it.id === id) };
}
const poll = async () => { const failed = []; await pollLinearComments(listBoards(manifest), failed); assert.deepEqual(failed, []); };
const quiet = (t) => { const errors = []; t.mock.method(console, 'log', () => {}); t.mock.method(console, 'error', (...a) => errors.push(a.join(' '))); return errors; };

test('a marked task goes from staged to done with no ticket and nothing posted, on Linear with the mirror on and on GitHub, while an ordinary task beside it gets one', async (t) => {
  quiet(t);
  for (const { route, tickets, pattern } of [{ route: 'on-linear', tickets: LINEAR, pattern: /^ENG-\d+$/ }, { route: 'on-github', tickets: { source: 'github' }, pattern: /^#\d+$/ }]) {
    const b = await board(route, tickets, [staged('T-1', 'chore: write the test script', { no_ticket: true }), staged('T-2', 'feat: ordinary')], { linear_mirror: true, auto_close: true });
    await poll();
    const before = Object.keys(world.issues).length;
    const calls = gh.length;
    assert.equal(await cli(route, 'item', 'set', `${route}/T-1`, '--phase', 'ready', '--text', 'checked'), 0);
    assert.deepEqual([b.item('T-1').phase, b.item('T-1').ticket], ['ready', undefined]);
    assert.equal(await cli(route, 'thread', `${route}/T-1`, '--text', 'Working on it.'), 0);
    await poll();
    assert.equal(await cli(route, 'item', 'set', `${route}/T-1`, '--done', '--text', 'Written.'), 0);
    await poll();
    assert.deepEqual([Object.keys(world.issues).length, gh.length, b.item('T-1').ticket], [before, calls, undefined]);
    assert.equal(await cli(route, 'item', 'set', `${route}/T-2`,'--phase', 'ready', '--text', 'checked'), 0);
    assert.match(b.item('T-2').ticket, pattern);
  }
});

const REFUSED = 'this task is marked to get no ticket; item set <key> --allow-ticket takes the mark off';

test('--ticket and --new-ticket are refused on a marked task', async (t) => {
  const errors = quiet(t);
  const b = await board('refused', LINEAR, [staged('T-1', 'chore: onboard', { no_ticket: true })]);
  for (const flags of [['--ticket', 'ENG-7'], ['--new-ticket']]) {
    assert.equal(await cli('refused', 'item', 'set', 'refused/T-1', ...flags), 1);
    assert.equal(errors.at(-1), REFUSED);
  }
  assert.equal(b.item('T-1').ticket, undefined);
});

test('--phase ready --no-ticket marks and readies in one command, and --allow-ticket lets the next ready make one', async (t) => {
  const errors = quiet(t);
  const b = await board('mark', { source: 'github' }, [staged('T-1', 'feat: quiet one')]);
  const before = gh.length;
  assert.equal(await cli('mark', 'item', 'set', 'mark/T-1', '--phase', 'ready', '--text', 'checked', '--no-ticket'), 0, errors.at(-1));
  assert.deepEqual([b.item('T-1').phase, b.item('T-1').no_ticket, b.item('T-1').ticket, gh.length], ['ready', true, undefined, before]);
  assert.deepEqual(await commitRefs(b.site, 'mark/T-1').then((r) => [r.ticket, r.refs]), [null, []]);
  assert.equal(await cli('mark', 'item', 'set', 'mark/T-1', '--no-ticket', '--allow-ticket'), 2);
  assert.equal(await cli('mark', 'item', 'set', 'mark/T-1', '--allow-ticket'), 0, errors.at(-1));
  assert.deepEqual([b.item('T-1').no_ticket, b.item('T-1').ticket], [undefined, undefined]);
  assert.equal(await cli('mark', 'item', 'set', 'mark/T-1', '--phase', 'ready'), 0, errors.at(-1));
  assert.match(b.item('T-1').ticket, /^#\d+$/);
});

test('item add --no-ticket files a marked task, and refuses one that would make or link a ticket', async (t) => {
  const errors = quiet(t);
  const b = await board('added', { source: 'github' }, [staged('T-1', 'feat: first')]);
  assert.equal(await cli('added', 'item', 'add', 'added/quiet', '--phase', 'discussing', '--text', 'First.', '--parent', 'T-1', '--title', 'chore(kickflip): settings', '--no-ticket'), 0, errors.at(-1));
  assert.equal(b.item('quiet').no_ticket, true);
  assert.equal(await cli('added', 'item', 'add', 'added/loud', '--phase', 'discussing', '--text', 'First.', '--parent', 'T-1', '--title', 'chore(kickflip): more', '--no-ticket', '--new-ticket'), 1);
  assert.equal(errors.at(-1), REFUSED);
  assert.equal(b.item('loud'), undefined);
});

test("a split's part takes its Parent's mark, and a follow-up doesn't", async (t) => {
  quiet(t);
  const b = await board('parts', { source: 'github' }, [staged('T-1', 'chore: onboard', { no_ticket: true })]);
  assert.equal(await cli('parts', 'item', 'add', 'parts/part', '--phase', 'discussing', '--text', 'First.', '--parent', 'T-1', '--split', '--title', 'chore: part'), 0);
  assert.equal(await cli('parts', 'item', 'add', 'parts/after', '--phase', 'discussing', '--text', 'First.', '--parent', 'T-1', '--title', 'chore: follow-up'), 0);
  assert.deepEqual(['part', 'after'].map((id) => b.item(id).no_ticket), [true, undefined]);
});

test('a marked task that already has a ticket is left alone on it: nothing mirrored, heard, moved or commented, and no commit names it', async (t) => {
  quiet(t);
  const b = await board('old', LINEAR, [{ id: 'T-1', title: 'chore: onboard', ticket: 'ENG-900', ticket_created: true, no_ticket: true, lane: 'todo' }], { linear_mirror: true });
  world.issues['ENG-900'] = { team: 'ENG', project: 'proj-audit', state: 's-todo', assignee: null };
  await poll();
  assert.equal(await cli('old', 'thread', 'old/T-1', '--text', 'Working on it.'), 0);
  (world.issueComments ||= []).push({ id: 'c-old', issue: 'ENG-900', body: 'kickflip, hello', createdAt: new Date(Date.now() + 60_000).toISOString(), user: { id: 'user-ann', name: 'Ann' } });
  await poll();
  assert.deepEqual(world.issues['ENG-900'].comments ?? [], []);
  assert.equal(read(path.join(b.site, 'board.json')).linear_mirror, true);
  assert.deepEqual(fs.readFileSync(path.join(b.site, 'data', 'events.jsonl'), 'utf8'), '');
  const item = b.item('T-1');
  for (const source of [LINEAR, { source: 'github' }]) {
    const stored = { ...item, ticket: source.source === 'linear' ? 'ENG-900' : '#900' };
    assert.equal(await moveTicket(source, stored, 'done', { run }), null);
    assert.equal(await reopenTicket(source, stored, { run }), null);
    assert.equal(await commentTicket(source, stored, { lead: 'PR opened', title: 't', url: 'https://example.com' }, { run }), null);
    assert.deepEqual(await followPRs([{ source, item: stored, key: 'k', card: 'old:T-1', thread: { site: b.site, key: 'old/T-1' }, scoped: true, merged: true }], { run }), { moved: [], failed: [] });
  }
  assert.deepEqual(await commitRefs(b.site, 'old/T-1').then((r) => [r.ticket, r.refs]), [null, []]);
});
