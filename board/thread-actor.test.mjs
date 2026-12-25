import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { boardWith, board, boardWorktree, commit, lines, onOrch, scratchRepo, site } from './board-fixture.mjs';
import { EXTERNAL, ORCHESTRATOR, actorFromEnv, actorWord, mcpActor, stampEnv } from './actor.mjs';
import { askedBy, threadOf } from './domain.mjs';
import { fixedDate } from '../shared/fixed-clock.mjs';

// docs/adr/2026-12-07-2300-each-thread-line-names-who-acted.md
const thread = () => lines(site('orch', 'data', 'threads', 'w__A1.jsonl'));
const lander = { key: 'w/A1', agent: 'main', label: 'Lander' };

test('a command acts as the run its launch stamped, and as the orchestrator with no stamp', () => {
  assert.deepEqual(actorFromEnv({}), ORCHESTRATOR);
  assert.deepEqual(actorFromEnv(stampEnv('builder', lander)), { role: 'builder', run: lander });
  assert.throws(() => actorFromEnv({ KICKFLIP_ACTOR: 'builder' }), /not JSON/);
  assert.throws(() => actorFromEnv(stampEnv('orchestrator', lander)), /names role "orchestrator"/, 'a stamp claims no role but an agent\'s');
  assert.throws(() => actorFromEnv(stampEnv('builder', { key: 'w/A1' })), /names no run/);
});

test("an MCP call acts as its URL's run, the orchestrator's tools as the orchestrator, and an agent's with no run as its role", () => {
  assert.deepEqual(mcpActor('builder', JSON.stringify(lander)), { role: 'builder', run: lander });
  assert.deepEqual(mcpActor('orchestrator', JSON.stringify(lander)), ORCHESTRATOR);
  assert.deepEqual(mcpActor('planner', null), { role: 'planner' });
  assert.throws(() => mcpActor('builder', '{'), /not JSON/);
});

test("an actor reads you for the owner, its role, or its run's name with its card's id when the run was another card's", () => {
  assert.equal(actorWord({ role: 'owner' }, 'w/A1'), 'you');
  assert.equal(actorWord(ORCHESTRATOR, 'w/A1'), 'orchestrator');
  assert.equal(actorWord({ role: 'board' }, 'w/A1'), 'board');
  assert.equal(actorWord({ role: 'builder', run: lander }, 'w/A1'), 'lander');
  assert.equal(actorWord({ role: 'planner', run: { key: 'w/B2', agent: 'main', label: 'Grill planner' } }, 'w/A1'), 'B2 grill planner');
});

test("a thread line from the CLI names the orchestrator, or the stamped run, as its actor beside who", async () => {
  assert.equal((await board('thread', 'w/A1', '--site', 'orch', '--text', 'Looked at it.')).code, 0);
  assert.equal((await boardWith(['thread', 'w/A1', '--site', 'orch', '--text', 'Rebased it.'], stampEnv('builder', lander))).code, 0);
  assert.deepEqual(thread().map((m) => [m.who, m.actor]), [['claude', ORCHESTRATOR], ['claude', { role: 'builder', run: lander }]]);
  const forged = await boardWith(['thread', 'w/A1', '--site', 'orch', '--text', 'x'], { KICKFLIP_ACTOR: '{"role":"owner"}' });
  assert.equal(forged.code, 1);
  assert.match(forged.err, /names role "owner"/);
});

// [Only the board's land pass starts a land](../docs/adr/2026-12-21-2345-only-the-boards-land-pass-starts-a-land.md)
test("the closing line of a land the board runs names the builder that finished the build, whose words it is", async () => {
  const repo = scratchRepo();
  assert.equal((await onOrch('builder', 'start', 'w/A1', '--worktree', '--repo', repo)).code, 0);
  commit(boardWorktree(), 'work.txt', 'built\n', 'feat: work\n\nRefs: A1');
  const run = { key: 'w/A1', agent: 'main', label: 'Builder' };
  const done = await boardWith(['--site', 'orch', 'builder', 'done', 'w/A1', '--summary', 'Built it.', '--text', 'Checked it.'], stampEnv('builder', run));
  assert.equal(done.code, 0, done.err);
  assert.deepEqual(thread().filter((m) => m.text === 'Checked it.').map((m) => m.actor), [{ role: 'builder', run }]);
});

test('thread --who writes in another name only for a comment brought in with --via: the orchestrator never writes as the owner', async () => {
  for (const who of ['love', 'Jamie']) {
    const r = await board('thread', 'w/A1', '--site', 'orch', '--text', 'Make it blue', '--who', who);
    assert.equal(r.code, 1, who);
    assert.match(r.err, new RegExp(`--who ${who} names the author of a comment brought in, so it takes --via`));
  }
  assert.equal((await board('thread', 'w/A1', '--site', 'orch', '--text', 'Looks good', '--who', 'Jamie', '--via', 'github')).code, 0);
  assert.deepEqual(thread().map((m) => [m.who, m.via, m.actor]), [['Jamie', 'github', ORCHESTRATOR]]);
});

// The page's helpers, in a sandbox as ui.test.mjs loads them.
const at = (m) => `2026-12-07T10:${String(m).padStart(2, '0')}:00.000Z`;
const context = vm.createContext({ Date: fixedDate(() => Date.parse(at(30))), location: { hostname: 'mac.ts.net', host: 'mac.ts.net:443' }, navigator: { onLine: true }, setTimeout, clearTimeout, AbortController });
for (const file of ['ui-icon-text.js', 'ui.js', 'ui-links.js', 'ui-enums.js', 'ui-progress-bar.js', 'ui-try.js', 'ui-card-actions.js', 'ui-cards.js', 'ui-threads.js', 'ui-markdown.js']) {
  vm.runInContext(fs.readFileSync(new URL(`./public/${file}`, import.meta.url), 'utf8'), context);
}
const ui = context.BoardUI;
const textOf = (html) => html.replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();

test("the page shows by <actor> in a status line's footer and on a relayed message, and none on a line older than the field", () => {
  const view = threadOf('w/A1', { lines: [
    { ts: at(1), who: 'claude', kind: 'move', text: 'Moved to In Progress: slot available', actor: { role: 'board' } },
    { ts: at(2), who: 'claude', command: 'staged', text: 'Marked as staged', actor: { role: 'owner' } },
    { ts: at(3), who: 'claude', kind: 'hub', line: 'builder-stopped', text: 'Stopped its builder', actor: { role: 'builder', run: { key: 'w/B2', agent: 'main', label: 'Lander' } } },
    { ts: at(4), who: 'claude', text: 'Looked at it.', actor: ORCHESTRATOR },
    { ts: at(5), who: 'Jamie', via: 'github', text: 'Looks good', actor: { role: 'hub' } },
    { ts: at(6), who: 'claude', kind: 'move', text: 'Moved to In Review: built' },
  ] });
  assert.deepEqual(view.map((m) => m.actedBy ?? null), ['board', 'you', 'B2 lander', 'orchestrator', 'hub', null]);
  const shown = ui.threadMessages(view).split(/(?=<div class="msg|<details class="msg)/).map(textOf).filter(Boolean);
  assert.match(shown[0], /Moved to In Progress: slot available · by board · /);
  assert.match(shown[1], /Marked as staged · by you · /);
  assert.match(shown[2], /· by B2 lander · /);
  assert.doesNotMatch(shown[3], /\bby\b/, "the orchestrator's own message names its voice in its heading");
  assert.match(shown[4], /Jamie .*Looks good .*GitHub · by hub/);
  assert.doesNotMatch(shown[5], /\bby\b/, 'a line older than the actor field reads no by');
});

test("a message an agent wrote names it, and the orchestrator's, the owner's and one with no stored actor name nobody", () => {
  const planner = { key: 'w/A1', agent: 'main', label: 'Prototype planner' };
  const view = threadOf('w/A1', { lines: [
    { ts: at(1), who: 'claude', text: 'Two options are up.', actor: { role: 'planner', run: planner } },
    { ts: at(2), who: 'claude', text: 'Have a look.', actor: ORCHESTRATOR },
    { ts: at(3), who: 'claude', text: 'Taken from the other card.', actor: { role: 'builder', run: { key: 'w/B2', agent: 'main', label: 'Builder' } } },
    { ts: at(4), who: 'love', text: 'Thanks.', actor: { role: 'owner' } },
    { ts: at(5), who: 'claude', text: 'An old line.' },
  ] });
  const shown = ui.threadMessages(view).split(/(?=<div class="msg)/).map(textOf).filter(Boolean);
  assert.match(shown[0], /Two options are up\. .* · by prototype planner$/);
  assert.doesNotMatch(shown[1], /\bby\b/);
  assert.match(shown[2], / · by B2 builder$/);
  assert.doesNotMatch(shown[3], /\bby\b/);
  assert.doesNotMatch(shown[4], /\bby\b/);
});

// docs/adr/2026-12-08-1638-any-session-reads-the-boards-and-files-through-the-hubs-mcp-endpoint.md
test('a session attached through the hub acts as an external session, which no run names', () => {
  assert.deepEqual(mcpActor('reader', null), EXTERNAL);
  assert.throws(() => mcpActor('reader', JSON.stringify(lander)), /reader/);
  assert.equal(actorWord(EXTERNAL, 'w/A1'), 'external session');
  assert.equal(askedBy({ by: 'external' }), 'an external session');
});
