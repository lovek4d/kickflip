// docs/adr/2026-11-16-1700-replies-to-a-slack-message-post-into-its-slack-thread.md
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fakeSlack, slackWorld } from '../shared/test-helpers.mjs';
import { tempDir } from '../shared/temp-dir.mjs';

// boards.mjs and store.mjs read HOME as they load, so it is set before they are imported.
const home = tempDir('slack-replies-');
process.env.HOME = home;
const { postSlackReplies, followSlackAsks } = await import('./slack-intake.mjs');
const store = await import('../board/store.mjs');
const { appendMessage } = store;
const { boardPosts, queueSlackReply } = await import('../board/slack-store.mjs');
// What `board reply` does: write the reply, then queue it to its Slack thread when writeReply returns one to queue.
const writeReply = async (...args) => {
  const written = await store.writeReply(...args);
  if (written.slack) await queueSlackReply(args[0], written.slack.key, written.slack.name, written.slack.thread);
  return written;
};

const kf = (...p) => path.join(home, '.claude', 'kickflip', ...p);
const write = (file, value) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(value)); };
const jsonLines = (file) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []);
const site = kf('sites', 'orch');
const boards = [{ route: 'orch', dir: site, title: 'Orch' }];
const people = [{ id: 'U0', name: 'love', profile: { real_name: 'Love' } }, { id: 'U2', name: 'bob', profile: { real_name: 'Bob' } }];
const threadLines = () => jsonLines(path.join(site, 'data', 'threads', 'items__T-1.jsonl'));
const eventsFile = path.join(site, 'data', 'events.jsonl');
const addEvent = (e) => fs.appendFileSync(eventsFile, JSON.stringify(e) + '\n');
const setItem = (changes) => {
  const file = path.join(site, 'items.json');
  const items = JSON.parse(fs.readFileSync(file, 'utf8'));
  Object.assign(items.items[0], changes);
  write(file, items);
};

beforeEach(() => fs.rmSync(path.join(home, '.claude'), { recursive: true, force: true }));

// A saved token over a fake Slack, and a board whose task items/T-1 an @kickflip from Bob in DM D2 became, its ask
// event ea. → {world, slack, asked, post}
function filed() {
  const world = { ...slackWorld(), people };
  const slack = fakeSlack(world);
  write(kf('secrets.json'), { slack: { token: world.token, team: world.team, team_id: world.team_id, user: world.user, user_id: world.user_id, saved_at: '2026-11-02T00:00:00Z' } });
  const asked = slack.say({ channel: 'D2', user: 'U2', text: '@kickflip the export button 500s' });
  write(path.join(site, 'board.json'), { title: 'Orch', items: 'items.json', reviewers: [] });
  write(path.join(site, 'items.json'), { items: [{ id: 'T-1', title: 'fix: export 500s', from_ask: 'ea', lane: 'todo', phase: 'discussing' }] });
  const routed = { reason: 'the only board', via: 'slack', by: 'Bob', link: `${world.url}archives/D2/p${asked.replace('.', '')}`, slack: { channel: 'D2', thread_ts: asked, ts: asked }, at: '2026-11-15T09:00:00Z' };
  fs.mkdirSync(path.dirname(eventsFile), { recursive: true });
  fs.writeFileSync(eventsFile, '');
  addEvent({ id: 'ea', ts: '2026-11-15T09:00:00Z', kind: 'ask', data: { text: 'Bob: @kickflip the export button 500s', routed } });
  // world.postError, when set, is Slack's answer to every chat.postMessage.
  const fetch = (url, init) => (world.postError && String(url).endsWith('/chat.postMessage') ? { ok: true, status: 200, json: async () => ({ ok: false, error: world.postError }) } : slack.fetch(url, init));
  return { world, slack, asked, post: () => postSlackReplies({ boards, fetch }) };
}
const inThread = (world, asked) => world.messages.filter((m) => m.thread_ts === asked).map((m) => m.text);

test('a reply to the @kickflip ask posts into its Slack thread once, signed off', async () => {
  const { world, slack, asked, post } = filed();
  await writeReply(site, 'ea', 'Looking: the export job times out at 30s.');
  assert.deepEqual(await post(), { posted: ['orch items/T-1: a reply'], failed: [] });
  assert.deepEqual(inThread(world, asked), ['Looking: the export job times out at 30s.\n- :skateboard:']);
  assert.deepEqual(await post(), { posted: [], failed: [] });
  assert.equal(inThread(world, asked).length, 1, 'never posted twice');
  // The posted reply is the board's own: following the thread copies it back nowhere.
  assert.ok((await boardPosts(site)).has(world.messages.at(-1).ts));
  slack.calls.length = 0;
  assert.deepEqual(await followSlackAsks({ boards, fetch: slack.fetch }), { copied: [], failed: [] });
});

test("a reply to a Slack reply copied onto the task posts; a reply to the owner's board message, and any thread line, stays on the board", async () => {
  const { world, asked, post } = filed();
  addEvent({ id: 'es', ts: '2026-11-15T10:00:00Z', kind: 'item-message', data: { key: 'items/T-1', text: 'Still 500s', slack: { by: 'Bob', link: 'https://acme.slack.com/x' } } });
  addEvent({ id: 'eb', ts: '2026-11-15T10:05:00Z', kind: 'item-message', data: { key: 'items/T-1', text: 'What does the log say?' } });
  await writeReply(site, 'eb', 'The log names a timeout.');
  await appendMessage(site, 'items/T-1', { text: 'Raising the timeout.' });
  await writeReply(site, 'es', 'A fix for the timeout is on its way.');
  await post();
  assert.deepEqual(inThread(world, asked), ['A fix for the timeout is on its way.\n- :skateboard:']);
});

test('a failed post is one fault line on the card, retried each poll until it posts, in order', async () => {
  const { world, asked, post } = filed();
  await writeReply(site, 'ea', 'First.');
  await writeReply(site, 'ea', 'Second.');
  world.postError = 'channel_not_found';
  const failing = await post();
  assert.equal(failing.posted.length, 0);
  assert.equal(failing.failed.length, 1, 'the later reply waits behind the first');
  await post();
  assert.deepEqual(threadLines().filter((m) => m.line === 'slack-post-failed').map((m) => m.text), ["Couldn't post a reply to its Slack thread, retrying each poll: Slack: channel_not_found"]);
  delete world.postError;
  assert.equal((await post()).posted.length, 2);
  assert.deepEqual(inThread(world, asked), ['First.\n- :skateboard:', 'Second.\n- :skateboard:']);
});

test('once the task is Done one end line posts, closed or built and landed, and mirroring stops', async () => {
  for (const [phase, end] of [['closed', 'Closed'], ['merged', 'Built and landed']]) {
    fs.rmSync(path.join(home, '.claude'), { recursive: true, force: true });
    const { world, asked, post } = filed();
    await post();
    await writeReply(site, 'ea', 'Done here.');
    setItem({ lane: 'done', phase });
    await post();
    await writeReply(site, 'ea', 'After Done.');
    await post();
    assert.deepEqual(inThread(world, asked), ['Done here.\n- :skateboard:', `${end}: fix: export 500s\n- :skateboard:`]);
  }
});

test('a task already Done when its thread was first polled posts no end line', async () => {
  const { world, asked, post } = filed();
  setItem({ lane: 'done', phase: 'closed' });
  await post();
  await post();
  assert.deepEqual(inThread(world, asked), []);
});

// docs/adr/2026-11-21-1700-a-replys-route-follows-the-message-it-names.md
test('a reply by task key is refused while a message is unanswered, listing each with its source; naming a message routes by it', async () => {
  const { world, asked, post } = filed();
  addEvent({ id: 'es', ts: '2026-11-15T10:00:00Z', kind: 'item-message', data: { key: 'items/T-1', text: 'Also check the tests', slack: { by: 'Bob', link: 'https://acme.slack.com/x' } } });
  addEvent({ id: 'eb', ts: '2026-11-15T10:05:00Z', kind: 'item-message', data: { key: 'items/T-1', text: 'Hold off until CI is green' } });
  await assert.rejects(store.answerCard(site, 'items/T-1', 'On it.'), (e) => /ea \(Slack · Bob\), es \(Slack · Bob\), eb \(board\)/.test(e.message));
  await post();
  assert.deepEqual(inThread(world, asked), []);
  // The Slack message's reply posts; the owner's board message's reply stays on the board.
  await writeReply(site, 'es', 'Will do.');
  await writeReply(site, 'eb', 'Waiting for CI.');
  await post();
  assert.deepEqual(inThread(world, asked), ['Will do.\n- :skateboard:']);
  // The ask is still open, so the task key stays refused until it is answered.
  await assert.rejects(store.answerCard(site, 'items/T-1', 'On it.'), /ea \(Slack · Bob\)/);
});

// docs/adr/2026-11-24-2300-every-slack-message-on-a-task-waits-on-a-reply.md
test('a Slack message stays unanswered after any thread line, until its reply or a no-reply mark, which posts nothing', async () => {
  const { world, asked, post } = filed();
  addEvent({ id: 'es', ts: '2026-11-15T10:00:00Z', kind: 'item-message', data: { key: 'items/T-1', text: 'thanks!', slack: { by: 'Bob', link: 'https://acme.slack.com/x' } } });
  addEvent({ id: 'eb', ts: '2026-11-15T10:05:00Z', kind: 'item-message', data: { key: 'items/T-1', text: 'Hold off' } });
  await appendMessage(site, 'items/T-1', { text: 'Posted the review on the PR.' });
  await assert.rejects(store.answerCard(site, 'items/T-1', 'On it.'), (e) => /ea \(Slack · Bob\), es \(Slack · Bob\)$/.test(e.message), "a thread line answers the owner's board message alone");
  await assert.rejects(store.markNoReply(site, 'eb'), /did not come from Slack: answer it with reply eb --text/);
  await writeReply(site, 'ea', 'Posted: https://github.com/o/r/pull/7#pullrequestreview-1');
  await assert.rejects(store.markNoReply(site, 'ea'), /already has a reply/);
  assert.deepEqual((await store.markNoReply(site, 'es')).key, 'items/T-1');
  assert.ok(Date.parse(JSON.parse(fs.readFileSync(path.join(site, 'items.json'), 'utf8')).items[0].no_reply.es));
  await store.answerCard(site, 'items/T-1', 'Done here.');
  await post();
  assert.deepEqual(inThread(world, asked), ['Posted: https://github.com/o/r/pull/7#pullrequestreview-1\n- :skateboard:'], 'the no-reply mark posts nothing');
  setItem({ lane: 'done', phase: 'closed' });
  addEvent({ id: 'el', ts: '2026-11-15T11:00:00Z', kind: 'item-message', data: { key: 'items/T-1', text: 'great', slack: { by: 'Bob', link: 'https://acme.slack.com/y' } } });
  await assert.rejects(store.markNoReply(site, 'el'), /is Done, so its Slack messages owe nothing/);
});

// docs/adr/2026-11-22-0100-a-slack-filed-task-tells-its-thread-when-it-waits-on-the-owner.md
const ask = (question) => write(path.join(site, 'data', 'owner.json'), { items: [{ id: 'q1', topic: 'item:items/T-1', question }] });
const answer = () => write(path.join(site, 'data', 'owner.json'), { items: [{ id: 'q1', topic: 'item:items/T-1', question: 'x', resolved: 'Done.', resolved_at: '2026-11-15T11:00:00Z' }] });

test('a Slack-filed task posts one "Waiting on owner" line when a question is asked, and nothing more until its next wait', async () => {
  const { world, asked, post } = filed();
  await post();
  assert.deepEqual(inThread(world, asked), [], 'no wait, no line');
  ask('How should I run the Simulator check?');
  assert.deepEqual(await post(), { posted: ['orch items/T-1: a wait line'], failed: [] });
  assert.deepEqual(inThread(world, asked), ['Waiting on owner: How should I run the Simulator check?\n- :skateboard:']);
  await post();
  assert.equal(inThread(world, asked).length, 1, 'the same wait posts once');
  assert.ok((await boardPosts(site)).has(world.messages.at(-1).ts), 'the board own post is not copied back');
  answer();
  await post();
  assert.equal(inThread(world, asked).length, 1, 'answering posts nothing');
  ask('Which device?');
  await post();
  assert.deepEqual(inThread(world, asked).slice(1), ['Waiting on owner: Which device?\n- :skateboard:']);
});

// docs/adr/2026-11-25-1616-a-key-reads-by-its-ref-live-or-archived.md
test("a wait line names the cards its question names by their tickets, the task's own and an archived one", async () => {
  const { world, asked, post } = filed();
  await store.saveBoardSettings(site, { tickets: { source: 'github' } });
  write(path.join(site, 'data', 'done-archive.json'), { cards: [{ key: 'items/T-3', file: 'items', item: { id: 'T-3', title: 'fix: three', lane: 'done', ticket: '#9' } }] });
  setItem({ ticket: '#7' });
  ask('Should T-1 wait for T-3, as items/T-3 did?');
  await post();
  assert.deepEqual(inThread(world, asked), ['Waiting on owner: Should #7 wait for #9, as #9 did?\n- :skateboard:']);
});

// docs/adr/2026-11-28-1200-only-an-open-question-reaches-the-slack-requester.md
test("a close or Implement mark, the owner's own step, posts no wait line to the requester's thread", async () => {
  const { world, asked, post } = filed();
  await writeReply(site, 'ea', 'Answered in the thread.');
  setItem({ waits_on_owner: { on: 'close' } });
  assert.deepEqual(await post(), { posted: ['orch items/T-1: a reply'], failed: [] });
  setItem({ waits_on_owner: { on: 'implement' } });
  assert.deepEqual(await post(), { posted: [], failed: [] });
  assert.deepEqual(inThread(world, asked), ['Answered in the thread.\n- :skateboard:']);
});

test("a reply and a question's wait line post as Slack mrkdwn, still signed off as ours", async () => {
  const { world, slack, asked, post } = filed();
  await writeReply(site, 'ea', '**Boot bench:** see [the log](https://ci.example/run/1).\n- one\n- two');
  ask('Run it on **iPhone 15** or `sim`?');
  await post();
  assert.deepEqual(inThread(world, asked), [
    '*Boot bench:* see <https://ci.example/run/1|the log>.\n• one\n• two\n- :skateboard:',
    'Waiting on owner: Run it on *iPhone 15* or `sim`?\n- :skateboard:',
  ]);
  assert.deepEqual(await post(), { posted: [], failed: [] }, 'the converted wait posts once');
  slack.calls.length = 0;
  assert.deepEqual(await followSlackAsks({ boards, fetch: slack.fetch }), { copied: [], failed: [] }, 'both read back as ours');
});

test('a board-filed task posts nothing when it waits on the owner', async () => {
  const { world, asked, post } = filed();
  const events = fs.readFileSync(eventsFile, 'utf8').replace(/"via":"slack"/, '"via":"board"');
  fs.writeFileSync(eventsFile, events);
  ask('How should I run the Simulator check?');
  await post();
  assert.deepEqual(inThread(world, asked), []);
});

// docs/adr/2026-11-22-2200-a-folded-slack-ask-keeps-its-thread-as-a-reply-target.md
test("a Slack ask folded into a task keeps its thread: its reply posts there, and a later message in it lands on the task", async () => {
  const { world, slack, asked, post } = filed();
  const second = slack.say({ channel: 'D2', user: 'U2', text: '@kickflip another round of changes' });
  addEvent({ id: 'ef', ts: '2026-11-15T10:00:00Z', kind: 'ask', data: { text: 'Bob: @kickflip another round of changes', routed: { via: 'slack', by: 'Bob', link: `${world.url}archives/D2/p${second.replace('.', '')}`, slack: { channel: 'D2', thread_ts: second, ts: second } } } });
  await store.relateAsk(site, 'ef', 'items/T-1', 'Triaged: folded in');
  await writeReply(site, 'ef', 'Taking the new round.');
  await writeReply(site, 'ea', 'Answering the first.');
  await post();
  assert.deepEqual(inThread(world, second), ['Taking the new round.\n- :skateboard:']);
  assert.deepEqual(inThread(world, asked), ['Answering the first.\n- :skateboard:']);
  // A later message in the folded thread lands on the task, and its reply goes back there.
  const later = slack.say({ channel: 'D2', user: 'U2', text: 'and the tests too', thread_ts: second });
  const { copied } = await followSlackAsks({ boards, fetch: slack.fetch });
  assert.deepEqual(copied, ['orch items/T-1: Bob']);
  const landed = jsonLines(eventsFile).find((e) => e.kind === 'item-message' && e.data.sendId === `slack:D2:${later}`);
  assert.ok(landed);
  await writeReply(site, landed.id, 'On it.');
  await post();
  assert.deepEqual(inThread(world, second).slice(2), ['On it.\n- :skateboard:']);
  assert.equal(inThread(world, asked).length, 1);
});
