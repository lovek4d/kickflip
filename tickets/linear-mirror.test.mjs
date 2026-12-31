// [Linear shows a task's messages, questions and prototypes, each as a comment of its own](../docs/adr/2026-12-26-0544-linear-shows-a-tasks-messages-each-as-a-comment-of-its-own.md)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fakeGh, writeUser } from '../shared/fake-gh.mjs';
import { tempDir } from '../shared/temp-dir.mjs';
import { chromeInstalled, eventLog, fakeLinear, linearWorld, sharedChrome } from '../shared/test-helpers.mjs';

const home = tempDir('linear-mirror-');
process.env.HOME = home;
process.env.PATH = `${fakeGh(home)}:${process.env.PATH}`;
process.env.KICKFLIP_RENDER_CHECK = 'off';
writeUser(home, { login: 'owner' });
const chrome = sharedChrome();
const { pollLinearComments } = await import('./linear-comments.mjs');
const { listBoards } = await import('../hub/boards.mjs');
const { runCommand } = await import('../board/commands.mjs');
const { addQuestions, appendStatus } = await import('../board/store.mjs');
const { addPrototype, showPrototype } = await import('../board/prototypes.mjs');
const { resolveQuestion } = await import('../board/questions.mjs');
const { appendEvent } = await import('../board/files.mjs');
const { readInbox } = await import('../bin/event-lines.mjs');

const write = (file, value) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value)); };
const CLAUDE = '🛹 **Kickflip** · Orchestrator';
const OWNER = '💬 **Love** · on the Kickflip board';

// A board at route with Mirror Linear issues on and one task, T-1 on ENG-1, whose mirror has begun.
async function mirrored(t, route) {
  const world = linearWorld();
  const server = await fakeLinear(world).serve();
  process.env.KICKFLIP_LINEAR_URL = server.url;
  t.after(() => server.close());
  write(path.join(home, '.claude', 'kickflip', 'secrets.json'), { linear: { key: world.key, workspace: 'Acme', url_key: 'acme', viewer: world.viewer } });
  const dir = path.join(home, route);
  const key = `${route}/T-1`;
  write(path.join(dir, 'board.json'), { items: 'data/items.json', slug: route, tickets: { source: 'linear', workspace: 'acme', team: 'ENG', project: 'Backend Audit' }, linear_mirror: true });
  write(path.join(dir, 'data/items.json'), { repo: 'o/r', items: [{ id: 'T-1', title: 'feat: one', ticket: 'ENG-1', lane: 'todo', phase: 'discussing' }] });
  write(path.join(dir, 'data/owner.json'), { items: [] });
  world.issues['ENG-1'] = { team: 'ENG', project: 'proj-audit', state: 's-todo', assignee: null };
  const manifest = { sites: { [route]: { dir, port: 1, github: 'o/r', cmd: [process.execPath, new URL('../board/server.mjs', import.meta.url).pathname] } } };
  const poll = async () => { const failed = []; await pollLinearComments(listBoards(manifest), failed); return failed; };
  assert.deepEqual(await poll(), []);
  const file = path.join(dir, 'data/threads', `${route}__T-1.jsonl`);
  const run = (name, args, flags) => runCommand(name, args, flags, { site: dir });
  return {
    world, dir, key, poll, run,
    heard: async () => assert.deepEqual(await poll(), []),
    comments: () => (world.issueComments || []).filter((c) => c.user === world.viewer).map((c) => c.body),
    raw: (line) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.appendFileSync(file, `${JSON.stringify({ ts: new Date().toISOString(), ...line })}\n`); },
    say: (text) => run('thread', [key], { text: [text] }),
    ask: (over = {}) => addQuestions(dir, { id: 'q1', topic: `item:${key}`, question: 'Which route?', context: 'Both work today.', options: [{ id: 'old', label: 'The old one' }, { id: 'new', label: 'A new one', recommended: true }], ...over }),
    answers: (data) => appendEvent(dir, 'owner-answer', { id: 'q1', ...data }),
    writes: (text) => appendEvent(dir, 'item-message', { key, text }),
    red: () => fs.readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((m) => m.line === 'post-failed').length,
  };
}

const OPEN = `${CLAUDE}\n\n**Which route?**\n\nBoth work today.\n\n- **A.** The old one\n- **B.** A new one *(recommended)*\n\nReply to this comment with a letter, or in your own words.`;
const foldedAsk = '+++ The question as it was asked\nBoth work today.\n\n- **A.** The old one\n- **B.** A new one *(recommended)*\n+++';

test('each message is a comment that says who wrote it, the owner under their name, and no status line posts', async (t) => {
  const b = await mirrored(t, 'mir-who');
  await b.say('The route is /a.');
  await appendStatus(b.dir, b.key, 'implement-switch', {});
  b.raw({ who: 'claude', kind: 'status', text: 'Reading the code' });
  b.raw({ who: 'claude', text: 'Two takes are ready.', actor: { role: 'planner', run: { key: b.key, agent: 'prototype', label: 'Prototype planner' } } });
  b.raw({ who: 'GitHub', via: 'github', text: 'Someone commented on the PR.' });
  write(path.join(b.dir, 'data/agents/T-1.json'), { kind: 'builder', model: 'opus', phase: 'checking', started: new Date(Date.now() - 1000).toISOString(), done: new Date(Date.now() + 1).toISOString(), summary: 'Built the route.' });
  await b.heard();
  assert.deepEqual(b.comments(), [`${CLAUDE}\n\nThe route is /a.`, '🛹 **Kickflip** · Prototype planner\n\nTwo takes are ready.', '🛹 **Kickflip** · Builder\n\nBuilt the route.']);

  const event = await b.writes('Make it /b.');
  await b.heard();
  assert.equal(b.comments().at(-1), `${OWNER}\n\nMake it /b.`);
  const theirs = b.world.issueComments.at(-1).id;
  await b.run('reply', [event], { text: ['It is /b now.'] });
  await b.heard();
  assert.deepEqual([b.world.issueComments.at(-1).body, b.world.issueComments.at(-1).parent], [`${CLAUDE}\n\nIt is /b now.`, theirs], "a reply goes under the owner's message");
  await b.heard();
  assert.equal(b.comments().length, 5);
});

test("a question is one comment, edited in place once it is answered and again when the answer changes; the reply goes under it", async (t) => {
  const b = await mirrored(t, 'mir-ask');
  await b.ask();
  await b.heard();
  assert.deepEqual(b.comments(), [OPEN]);
  const { id } = b.world.issueComments[0];

  const first = await b.answers({ choice: 'new', note: 'Keep the old one\nfor a week.' });
  await b.heard();
  assert.deepEqual(b.comments(), [`${CLAUDE}\n\n**Which route?**\n\n**Answered: B. A new one**\n\nLove added:\n\n> Keep the old one\n> for a week.\n\n${foldedAsk}`], 'no second comment tells the answer');
  await b.run('reply', [first], { note: ['q1: Both stay for a week.'] });
  await b.heard();
  assert.deepEqual([b.comments().at(-1), b.world.issueComments.at(-1).parent], [`${CLAUDE}\n\n> Keep the old one\n> for a week.\n\nBoth stay for a week.`, id]);

  await b.answers({ note: 'Neither: drop it.' });
  await b.heard();
  assert.equal(b.comments()[0], `${CLAUDE}\n\n**Which route?**\n\n**Answered.**\n\n> Neither: drop it.\n\n${foldedAsk}`);
  assert.equal(b.comments().length, 2);
});

test('a question closed without an answer says so in its comment, and one whose comment is gone is left at that', async (t) => {
  const b = await mirrored(t, 'mir-close');
  await b.ask();
  await b.ask({ id: 'q2', question: 'Which name?' });
  await b.heard();
  b.world.issueComments.pop();
  await resolveQuestion(b.dir, 'q1', 'The route went away.');
  await resolveQuestion(b.dir, 'q2', 'The name went away.');
  await b.heard();
  assert.deepEqual(b.comments(), [`${CLAUDE}\n\n**Which route?**\n\n**Closed.** The route went away.\n\n${foldedAsk}`]);
});

test("a Linear reply under a question tells the orchestrator which one, and its own reply goes in that thread", async (t) => {
  const b = await mirrored(t, 'mir-under');
  await b.ask();
  await b.heard();
  const root = b.world.issueComments[0].id;
  b.world.issueComments.push({ id: 'c-under', issue: 'ENG-1', parent: root, body: 'B', createdAt: new Date(Date.now() + 60_000).toISOString(), user: b.world.viewer });
  await b.heard();
  const [message] = eventLog(b.dir).filter((e) => e.kind === 'item-message');
  assert.deepEqual([message.data.linear.comment, message.data.linear.question], [root, { id: 'q1', question: 'Which route?' }]);
  assert.ok((await readInbox(b.dir)).lines.includes('written on Linear under the question "Which route?" (q1).'));
  await b.run('reply', [message.id], { text: ['B it is.'] });
  await b.heard();
  assert.equal(b.world.issueComments.at(-1).parent, root);
});

test('a comment whose answer is lost, and a poll that fails partway, post each line once and in order', async (t) => {
  const b = await mirrored(t, 'mir-once');
  await b.say('One.');
  b.world.loseAnswer = true;
  await b.heard();
  await b.heard();
  assert.deepEqual(b.comments(), [`${CLAUDE}\n\nOne.`]);
  assert.equal(b.red(), 0, 'the comment is there, so nothing failed');

  await b.say('Two.');
  b.world.failComments = 'is down';
  await b.say('Three.');
  await b.heard();
  assert.equal(b.red(), 1);
  delete b.world.failComments;
  await b.heard();
  await b.heard();
  assert.deepEqual(b.comments().slice(1), [`${CLAUDE}\n\nTwo.`, `${CLAUDE}\n\nThree.`]);
});

test('a reply whose comment was deleted on Linear goes on the issue itself', async (t) => {
  const b = await mirrored(t, 'mir-gone');
  const event = await b.writes('Make it /b.');
  await b.heard();
  b.world.issueComments.length = 0;
  await b.run('reply', [event], { text: ['It is /b now.'] });
  await b.heard();
  assert.deepEqual(b.world.issueComments.map((c) => [c.body, c.parent]), [[`${CLAUDE}\n\nIt is /b now.`, undefined]]);
});

test('a mirror an earlier kickflip kept starts from now: what it had not posted never posts late', async (t) => {
  const b = await mirrored(t, 'mir-old');
  const began = new Date(Date.now() - 600_000).toISOString();
  b.raw({ ts: new Date(Date.now() - 300_000).toISOString(), who: 'claude', text: 'Written before the update.' });
  const file = path.join(b.dir, 'data/linear-comments.json');
  const { mirror, ...rest } = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.ok(mirror.comments);
  write(file, { ...rest, mirror: { since: began, at: {} } });
  await b.heard();
  await b.say('Written after.');
  await b.heard();
  assert.deepEqual(b.comments(), [`${CLAUDE}\n\nWritten after.`]);
});

test("a reader's report has its conclusion open and the rest folded, and a page is linked", async (t) => {
  const b = await mirrored(t, 'mir-read');
  const started = '2026-12-25T10:00:00.000Z';
  write(path.join(b.dir, 'data/agents/T-1@reader-1.json'), { kind: 'reader', model: 'sonnet', beside: true, started, done: '2026-12-25T10:05:00.000Z', report: 'r.report.md' });
  write(path.join(b.dir, 'data/run-notes/r.report.md'), '# The slow poll\n\n## Conclusion\n\nIt reads twice.\n\n## Evidence\n\nTwo queries.\n');
  b.raw({ who: 'Reader', kind: 'report', run: started, text: "The reader's report", link: 'notes.html' });
  b.raw({ who: 'claude', kind: 'visual', text: 'The flow', link: 'visuals/T-1/flow.html' });
  await b.heard();
  const [report, page] = b.comments();
  assert.equal(report, '🛹 **Kickflip** · Reader\n\n## Conclusion\n\nIt reads twice.\n\n+++ The rest of the report\n## Evidence\n\nTwo queries.\n+++');
  assert.match(page, new RegExp(`^${CLAUDE.replace(/[*]/g, '\\*')}\\n\\n\\*\\*The flow\\*\\*\\n\\n\\[Open the page\\]\\(http[^)]*/mir-read/visuals/T-1/flow\\.html\\) \\(opens only on Love's own network\\)$`));
});

test('a task with no ticket posts nothing', async (t) => {
  const b = await mirrored(t, 'mir-private');
  write(path.join(b.dir, 'data/items.json'), { repo: 'o/r', items: [{ id: 'T-1', title: 'feat: one', no_ticket: true, lane: 'todo', phase: 'discussing' }] });
  await b.say('Kept on the board.');
  await b.ask();
  await b.heard();
  assert.deepEqual(b.comments(), []);
});

test('a prototype to pick from and one shown are comments with their pictures and link', { skip: !chromeInstalled && 'no Chrome' }, async (t) => {
  process.env.KICKFLIP_RENDER_CHECK = 'on';
  process.env.KICKFLIP_RENDER_CHROME_PORT = String(chrome.port);
  t.after(() => { process.env.KICKFLIP_RENDER_CHECK = 'off'; delete process.env.KICKFLIP_RENDER_CHROME_PORT; });
  const b = await mirrored(t, 'mir-proto');
  const prototype = async (topic, options) => {
    await addPrototype(b.dir, { topic, title: `The ${topic}`, card: b.key, options });
    write(path.join(b.dir, 'public/prototypes', topic, 'design.js'), `export function render(stage, kit) { kit.onOption((key) => { stage.innerHTML = \`<p>\${key}</p>\`; }); }`);
  };
  await prototype('list', ['A:Rows', 'B:Tiles']);
  await b.ask({ question: 'Which list?', url: 'prototype-list.html?q=q1', options: [{ id: 'A', label: 'Rows' }, { id: 'B', label: 'Tiles', recommended: true }] });
  await b.heard();
  await prototype('row', ['A:The row']);
  await showPrototype(b.dir, b.key, { topic: 'row' });
  await b.heard();

  const [pick, shown] = b.comments();
  const picture = (id, n) => `https://uploads.linear.app/${id}-${n}.png`;
  const [first, second] = b.world.issueComments.map((c) => c.id);
  assert.ok(pick.startsWith(`${CLAUDE}\n\n**Which list?**\n\nBoth work today.\n\n![A. Rows](${picture(first, 1)})\n\n![B. Tiles](${picture(first, 2)})\n\n- **A.** Rows\n- **B.** Tiles *(recommended)*\n\nReply to this comment with a letter, or say what to change.\n\n[Open the page](`), pick);
  assert.ok(shown.startsWith(`${CLAUDE}\n\n**The row**\n\n![The row](${picture(second, 1)})\n\n[Open the page](`), shown);
  assert.equal(b.world.uploads.length, 3);
  for (const { bytes, headers } of b.world.uploads) {
    assert.equal(bytes.subarray(1, 4).toString(), 'PNG');
    assert.deepEqual([bytes.readUInt32BE(16), bytes.readUInt32BE(20)], [780, 1688], 'a phone screen at two pixels a point');
    assert.deepEqual([headers['content-type'], headers['x-signed']], ['image/png', 'yes']);
  }

  await b.answers({ choice: 'A' });
  await b.heard();
  assert.ok(b.comments()[0].includes('**Answered: A. Rows**\n\n+++ The question as it was asked\nBoth work today.\n\n![A. Rows]('), b.comments()[0]);
  assert.equal(b.world.uploads.length, 3, 'none is drawn again');
});
