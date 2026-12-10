// docs/adr/2026-12-04-2350-a-slack-reply-draws-only-on-its-own-task.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { at, site, write, read, wave, onOrch } from './board-fixture.mjs';

const slack = { thread: { channel: 'D1', thread_ts: '1.0' } };
const message = (id, key, text, extra = {}) => ({ id, ts: `2026-11-24T10:0${id.at(-1)}:00Z`, kind: 'item-message', data: { key, text, ...extra } });
// A1 is the task replied on: its PR o/r#12, its ticket #10. T-3 is another task, with o/r#44 and ticket #40.
function boardWithTasks({ a1 = {}, others = [], events = [], config = {} } = {}) {
  write(at('waves', 'w', 'wave.json'), { ...wave(), repo: 'o/r', items: [
    { id: 'A1', title: 'feat: one', ticket: '#10', prs: [{ number: 12 }], ...a1 },
    { id: 'T-3', title: 'feat: three', ticket: '#40', prs: [{ number: 44 }] },
    ...others,
  ] });
  write(site('orch', 'board.json'), { title: 'Orch', items: 'waves', tickets: { source: 'github' }, ...config });
  write(site('orch', 'data', 'events.jsonl'), [
    message('s1', 'w/A1', 'kickflip, can you look? It is like o/r#51.', { slack }),
    message('b2', 'w/A1', 'From the board'),
    ...events,
  ].map((e) => `${JSON.stringify(e)}\n`).join(''));
}
const queued = () => { try { return Object.keys(read(site('orch', 'data', 'slack-threads.json')).replies); } catch { return []; } };
const replied = (id) => fs.existsSync(site('orch', 'data', 'replies', `${id}.md`));
const say = (id, text, ...flags) => onOrch('reply', id, '--text', text, ...flags);
// The --ref flags for each "<owner/repo>#<n>" (a PR) or "issue <owner/repo>#<n>", in order: a reply names each with
// {ref1}, {ref2} … (docs/adr/2026-12-08-0634-agents-pass-each-pr-issue-or-ticket-as-a-ref-object.md).
const refs = (...each) => each.flatMap((r) => {
  const [, issue, project, id] = /^(issue )?(.+)#(\d+)$/.exec(r);
  return ['--ref', JSON.stringify({ type: issue ? 'issue' : 'pr', project, id: Number(id) })];
});
// A reply's ref is written as a link to its page, which the check names it by.
const [PR44, ISSUE40] = ['https://github.com/o/r/pull/44', 'https://github.com/o/r/issues/40'];
const ok = async (id, text, ...flags) => { const r = await say(id, text, ...flags); assert.equal(r.code, 0, `${text}: ${r.err}`); };
const refused = (refs, flags) => `the reply posts to w/A1's Slack thread, so it draws only on that task: ${refs}. Leave ${flags.length > 1 ? 'them' : 'it'} out, or keep ${flags.length > 1 ? 'them' : 'it'} with ${flags.map((f) => `--allow-ref '${f}'`).join(' ')}\n`;

test("a Slack reply naming another task's PR is refused with nothing written, and the same text replied on the board posts", async () => {
  boardWithTasks();
  assert.deepEqual(await say('s1', 'It is read in context, as {ref1} was.', ...refs('o/r#44')), { code: 1, out: '', err: refused(`${PR44} is w/T-3's`, [PR44]) });
  assert.deepEqual([replied('s1'), queued()], [false, []]);
  await ok('b2', 'It is read in context, as {ref1} was.', ...refs('o/r#44'));
  assert.deepEqual([replied('b2'), queued()], [true, []]);
});

test('every written form of a PR or ticket is checked, one no task holds included', async () => {
  boardWithTasks();
  for (const [text, ref, flags = []] of [
    ['See {ref1}.', PR44, refs('o/r#44')], ['See {ref1}.', ISSUE40, refs('issue o/r#40')], ['See https://github.com/o/r/pull/44.', 'https://github.com/o/r/pull/44'], ['See <https://github.com/o/r/issues/40|this>.', 'https://github.com/o/r/issues/40'],
    ['See [it](https://github.com/o/r/pull/44#pullrequestreview-1).', 'https://github.com/o/r/pull/44'], ['GH-40 did it.', 'GH-40'],
  ]) assert.deepEqual(await say('s1', text, ...flags), { code: 1, out: '', err: refused(`${ref} is w/T-3's`, [ref]) }, text);
  assert.deepEqual(await say('s1', 'See {ref1} and {ref2}.', ...refs('o/r#99', 'other/x#12')), { code: 1, out: '', err: refused("https://github.com/o/r/pull/99 is not this task's; https://github.com/other/x/pull/12 is not this task's", ['https://github.com/o/r/pull/99', 'https://github.com/other/x/pull/12']) });
  await ok('s1', 'Colour #000, a page at https://example.com/docs#44 and step 44 are no refs.');
});

test("a task's own ticket and PRs pass, as do the PRs and tickets named in its ask and thread", async () => {
  boardWithTasks({
    a1: { from_ask: 'a1', prs: [{ number: 12 }, { repo: 'o/lib', number: 8 }] },
    events: [{ id: 'a1', ts: '2026-11-24T09:00:00Z', kind: 'ask', data: { text: 'Sam: @kickflip review https://github.com/o/other/pull/7', routed: { via: 'slack', by: 'Sam', slack: { channel: 'D1', ts: '1.0' } } } }],
  });
  write(site('orch', 'data', 'threads', 'w__A1.jsonl'), `${JSON.stringify({ ts: '2026-11-24T10:00:00Z', who: 'claude', text: 'Builds on #60.' })}\n`);
  write(site('orch', 'data', 'replies', 'b2.md'), 'Also #61.');
  await ok('s1', '{ref1}, GH-10, {ref2}, https://github.com/o/r/pull/12 and {ref3}.', ...refs('issue o/r#10', 'o/r#12', 'o/lib#8'));
  await ok('a1', 'Reviewed {ref1}: https://github.com/o/other/pull/7#pullrequestreview-1', ...refs('o/other#7'));
  await ok('s1', 'With {ref1}, {ref2} and {ref3}.', ...refs('issue o/r#51', 'o/r#60', 'o/r#61'));
});

test("the board's own lines name other tasks without making their PRs this task's", async () => {
  boardWithTasks();
  write(site('orch', 'data', 'threads', 'w__A1.jsonl'), [
    { ts: '2026-11-24T10:00:00Z', who: 'claude', kind: 'hub', line: 'test-waiting', text: 'Waiting to test: #40 is testing first', waitFor: '#40' },
    { ts: '2026-11-24T10:00:01Z', who: 'claude', kind: 'status', phase: 'landing', text: 'Landing after #44' },
    { ts: '2026-11-24T10:00:02Z', who: 'claude', command: 'readied', text: 'Marked as ready · like #44' },
  ].map((l) => `${JSON.stringify(l)}\n`).join(''));
  assert.equal((await say('s1', 'Waiting on {ref1} and {ref2}.', ...refs('issue o/r#40', 'o/r#44'))).code, 1);
});

test('--allow-ref keeps exactly the ref it names, once per ref', async () => {
  boardWithTasks();
  const both = refs('o/r#44', 'issue o/r#40');
  assert.deepEqual(await say('s1', 'As {ref1} and {ref2} did.', ...both, '--allow-ref', '#44'), { code: 1, out: '', err: refused(`${ISSUE40} is w/T-3's`, [ISSUE40]) });
  // Another repo's PR of the same number is another ref.
  assert.deepEqual(await say('s1', 'As {ref1} did.', ...refs('o/r#44'), '--allow-ref', 'other/x#44'), { code: 1, out: '', err: refused(`${PR44} is w/T-3's`, [PR44]) });
  await ok('s1', 'As {ref1} and {ref2} did.', ...both, '--allow-ref', 'o/r#44', '--allow-ref', '40');
  assert.deepEqual(queued(), ['s1']);
});

test('--allow-ref never lets a task key through, takes only a PR or ticket, and goes only on a reply that posts to Slack', async () => {
  boardWithTasks();
  const pr = refs('o/r#44');
  assert.match((await say('s1', 'As {ref1} did.', ...pr, '--allow-ref', 'T-3')).err, /^--allow-ref takes a PR or ticket/);
  assert.match((await say('s1', 'As T-3 did.', '--allow-ref', '#44')).err, /^the text leaves the board, where a task key means nothing/);
  assert.match((await say('b2', 'As {ref1} did.', ...pr, '--allow-ref', '#44')).err, /^--allow-ref goes on a reply that posts to a Slack thread/);
  assert.match((await onOrch('reply', 'w/A1', '--text', 'As {ref1} did.', ...pr, '--allow-ref', '#44')).err, /--allow-ref/);
  assert.equal(replied('s1'), false);
});

test('a Done task posts nothing to Slack, so its reply is refused before its refs are checked', async () => {
  boardWithTasks({ a1: { lane: 'done', phase: 'closed' } });
  assert.match((await say('s1', 'As {ref1} did.', ...refs('o/r#44'))).err, /^w\/A1 is Done, so a reply to "s1" can't post to its Slack thread/);
  assert.deepEqual([replied('s1'), queued()], [false, []]);
});

test("on a Linear board, another task's issue is refused by id or URL, and the task's own passes", async () => {
  boardWithTasks({
    a1: { ticket: 'ENG-10', linear: ['OPS-2'] }, others: [{ id: 'A5', title: 'feat: five', ticket: 'ENG-50' }],
    config: { tickets: { source: 'linear', workspace: 'acme', team: 'ENG', project: 'P' } },
  });
  assert.deepEqual(await say('s1', 'Like ENG-50.'), { code: 1, out: '', err: refused("ENG-50 is w/A5's", ['ENG-50']) });
  assert.match((await say('s1', 'Like https://linear.app/acme/issue/WEB-3/a-slug.')).err, /WEB-3 is not this task's/);
  await ok('s1', 'ENG-10 and https://linear.app/acme/issue/OPS-2 in UTF-8.');
  await ok('s1', 'Like ENG-50.', '--allow-ref', 'ENG-50');
});

test("a reviewer's day-thread post is not checked", async () => {
  boardWithTasks();
  const file = at('waves', 'w', 'wave.json');
  write(file, { ...read(file), reviewers: [{ name: 'Ann', slack_user: 'U2', dm: 'D2' }] });
  const r = await onOrch('slack', 'say', 'ann', '--text', '#44 is ready.');
  assert.equal(r.code, 0, r.err);
});
