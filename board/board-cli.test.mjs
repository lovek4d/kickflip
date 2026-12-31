import { test } from 'node:test';
import assert from 'node:assert/strict';
import { board as printed, run, read, at, launched } from './board-fixture.mjs';
import { ticketSource } from '../tickets/tickets.mjs';

// board runs board.mjs as its own node process, for what only a process shows: the exit code of a success, a refusal (1)
// and a usage error (2), and --help with no board named. printed runs its main in this process, for what a command prints
// and the code it answers.
const board = (...args) => run('board.mjs', args);
const usage = /\(kickflip board --site <route> --help lists the commands\)\n$/;
// A refusal of a known command prints its message, then that command's own usage lines.
const own = (command) => new RegExp(`\\n\\n  ${command} `);

test('board.mjs --help and no arguments print a one-line-per-command index, and exit 2 naming an unknown command', () => {
  for (const args of [['--help'], [], ['help']]) {
    const r = board(...args);
    assert.equal(r.code, 0, r.err);
    assert.match(r.out, /^usage: kickflip board --site <route> <command>/);
    assert.match(r.out, /kickflip board --site <route> <command> --help/);
    for (const command of ['inbox read', 'reply', 'item set', 'builder done', 'settings set', 'push']) assert.match(r.out, new RegExp(`^  ${command}( |$)`, 'm'));
    assert.ok(r.out.length < 12000, `the index is ${r.out.length} characters`);
    assert.doesNotMatch(r.out, /^ {3}/m, 'the index has no continuation lines');
  }
  const unknown = board('nope', 'please');
  assert.equal(unknown.code, 2);
  assert.match(unknown.err, /^unknown command "nope please"/);
  assert.match(unknown.err, usage);
});

test('<command> --help prints only that command\'s usage block, and a group lists its subcommands', () => {
  const set = board('--site', 'orch', 'item', 'set', '--help');
  assert.equal(set.code, 0, set.err);
  assert.match(set.out, /^  item set <file>\/<id>/);
  assert.doesNotMatch(set.out, /^  (item add|reply|builder done) /m);
  const reply = board('reply', 'abc', '--help');
  assert.equal(reply.code, 0, reply.err);
  assert.match(reply.out, /^  reply <eventId>\|<file>\/<id> /);
  assert.doesNotMatch(reply.out, /^  thread /m);
  const builder = board('builder', '--help');
  assert.equal(builder.code, 0, builder.err);
  for (const sub of ['start', 'progress', 'done', 'call']) assert.match(builder.out, new RegExp(`^  builder ${sub} `, 'm'));
  assert.doesNotMatch(builder.out, /^ {3}/m, 'a group prints its index lines, not their blocks');
  const nope = board('nope', '--help');
  assert.equal(nope.code, 2);
  assert.match(nope.err, /^unknown command "nope"/);
});

// docs/adr/2026-12-04-2330-what-only-the-skill-carried-moves-into-its-moments-words.md: help says what only SKILL.md did.
test('question add help asks for the existing option on a change to behaviour, and agent launch help says board work and code writers are board agents, an Agent-tool subagent only reads', async () => {
  const unspace = (text) => text.replace(/\s+/g, ' ');
  assert.match(unspace((await printed('question', 'add', '--help')).out), /A question about changing behaviour that exists today includes one existing: true option, worded as what happens now\./);
  assert.match(unspace((await printed('agent', 'launch', '--help')).out), /Launch board work and code writers this way; an Agent-tool subagent shares your folder, so it only reads\./);
});

// A command's help as one line of words, so a claim reads the same however it wraps.
const words = async (...command) => {
  const r = await printed(...command, '--help');
  assert.equal(r.code, 0, r.err);
  return r.out.replace(/\s+/g, ' ');
};

test('settings set --help names only ticket sources the board accepts', async () => {
  const sources = [...(await words('settings', 'set')).matchAll(/\{"source":"([a-z]+)"/g)].map((m) => m[1]);
  assert.deepEqual(sources, ['none', 'github', 'linear']);
  assert.equal(ticketSource({ source: 'none' }), null);
});

// docs/adr/2026-12-24-0900-the-release-script-is-set-up-only-when-a-release-is-asked-for.md: no setup task carries the
// release script's contract, so the command that saves one does.
test("script set --help carries the release script's contract", async () => {
  const help = await words('script', 'set');
  assert.match(help, /<release> check <version> <commit>.*before landing/);
  assert.match(help, /<release> ship <version> <commit>.*once main reached origin, while Run release script is on/);
  assert.match(help, /<release> status <version> <commit>.*settings set release-status on/);
});

test('item set --help says what a block, ready, an agent and a New task do', async () => {
  const help = await words('item', 'set');
  assert.match(help, /Every block says what ends it: this, or blocked-by\. On a task In Progress it asks the running build to pause at its next stopping point/);
  assert.doesNotMatch(help, /sends it back to Todo|each answered question in that file|on the owner's Send|which reply on a New task also sets/);
  assert.match(help, /a New task is refused until item triage sorts it/);
  assert.match(help, /No phase says which agent a task is with: for a grill, prototype or reader write its brief \(item_brief\), a staging or ready task going to discussing first/);
});

test('reply --help says a New task is triaged before it takes a reply', async () => {
  const help = await words('reply');
  assert.doesNotMatch(help, /New or discussing/);
  assert.match(help, /a New task is refused until item triage sorts it/);
});

test('item: a write exits 0, an unknown card 1, and missing arguments 2', () => {
  const held = board('item', 'set', 'w/A1', '--site', 'orch', '--blocked-until', 'the API ships');
  assert.equal(held.code, 0, held.err);
  assert.equal(read(at('waves', 'w', 'wave.json')).items[0].blocked_until, 'the API ships');
  assert.deepEqual(board('item', 'set', 'w/Z9', '--site', 'orch', '--blocked-until', 'the API ships'), { code: 1, out: '', err: 'item file "w" has no item "Z9"\n' });
  const bare = board('item', 'add');
  assert.equal(bare.code, 2);
  assert.match(bare.err, /^item add takes <file\[\/id\]>\n/);
  assert.match(bare.err, own('item add'));
  assert.doesNotMatch(bare.err, /^  item set /m);
});

test('builder: a start exits 0, an unknown card 1, and missing arguments 2', async () => {
  launched('orch', 'w/A1');
  const start = await printed('builder', 'start', 'w/A1', '--site', 'orch', '--kind', 'claude');
  assert.equal(start.code, 0, start.err);
  assert.match(start.out, /^A1: builder started\n/);
  assert.equal((await printed('builder', 'start', 'w/Z9', '--site', 'orch')).code, 1);
  const bare = await printed('builder', 'progress');
  assert.equal(bare.code, 2);
  assert.match(bare.err, own('builder progress'));
  const valueless = await printed('--site', 'orch', 'builder', 'progress', 'w/A1', '--text');
  assert.equal(valueless.code, 2);
  assert.match(valueless.err, /^--text needs a value\n/);
  assert.match(valueless.err, own('builder progress'), 'a refusal before the command is matched still names its lines');
});

test('land: missing arguments and a land without --text exit 2', async () => {
  const bare = await printed('land');
  assert.equal(bare.code, 2);
  assert.match(bare.err, /^land takes <file\/id>\n/);
  const untold = await printed('land', 'w/A1', '--site', 'orch');
  assert.equal(untold.code, 2);
  assert.match(untold.err, /^land needs --text/);
  assert.match(untold.err, own('land'));
  assert.doesNotMatch(untold.err, /^  land (stop|queue)/m);
});

test('settings: reading them exits 0 with JSON, an unknown setting 1, and a set without a value 2', async () => {
  const r = await printed('--site', 'orch', 'settings');
  assert.equal(r.code, 0, r.err);
  assert.equal(typeof JSON.parse(r.out).auto_merge, 'boolean');
  const unknown = await printed('--site', 'orch', 'settings', 'set', 'nope', 'on');
  assert.equal(unknown.code, 1);
  assert.match(unknown.err, /^no board setting "nope"/);
  const bare = await printed('--site', 'orch', 'settings', 'set', 'prs');
  assert.equal(bare.code, 2);
  assert.match(bare.err, /^settings set takes <name> <value>\n/);
  assert.match(bare.err, own('settings set'), 'the refusal prints settings set\'s lines in place of the --help pointer');
});

test('the CLI refuses item brief, naming the item_brief MCP tool, and its --help says the same', async () => {
  const r = board('--site', 'orch', 'item', 'brief', 'orch/T-1', '--kind', 'grill', '--file', '/nonexistent.md');
  assert.equal(r.code, 1);
  assert.match(r.err, /item_brief MCP tool/);
  const h = await printed('--site', 'orch', 'item', 'brief', '--help');
  assert.equal(h.code, 0, h.err);
  assert.match(h.out, /item_brief MCP tool/);
});
