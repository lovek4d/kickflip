// [The hub requests review on GitHub from a PR's reviewers](../docs/adr/2026-12-18-1707-the-hub-requests-review-on-github-from-a-prs-reviewers.md)
import { test, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { calls, fakeGh, prView, writePR, writeRequested, writeReviewRequestFail, writeReviews, writeUser } from '../shared/fake-gh.mjs';
import { fillRefs } from '../shared/refs.mjs';
import { tempDir } from '../shared/temp-dir.mjs';
import { unreadable } from '../shared/test-helpers.mjs';

const prior = { HOME: process.env.HOME, PATH: process.env.PATH };
after(() => { Object.assign(process.env, prior); });
let home;
beforeEach(() => {
  home = tempDir('review-requests-');
  process.env.HOME = home;
  process.env.PATH = `${fakeGh(home)}:${prior.PATH}`;
  writeUser(home, { login: 'owner' });
});
const { checkGitHub } = await import('./github.mjs');

const write = (file, value) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(value)); };
const read = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const person = (name, github = name.toLowerCase()) => ({ id: `r${name.toLowerCase()}`, name, slack_user: `U${name.toUpperCase()}`, github });
const ANN = person('Ann'), BOB = person('Bob'), ZOE = person('Zoe'), SLACK_ONLY = person('Sam', '');
const reviewers = (...list) => write(path.join(home, '.claude', 'kickflip', 'reviewers.json'), { reviewers: list });
const pr = (n, over = {}) => writePR(home, n, prView({ author: { __typename: 'User', login: 'owner' }, ...over }));

// Boards {route: {picks, items}}, each over its own file, and the hub's check of them.
function hub(boards) {
  const dirOf = (route) => path.join(home, route);
  const sites = {};
  for (const [route, { picks = [], items }] of Object.entries(boards)) {
    write(path.join(dirOf(route), 'board.json'), { items: 'data/items.json', slug: route, reviewer_picks: picks });
    write(path.join(dirOf(route), 'data/items.json'), { repo: 'o/r', items });
    sites[route] = { dir: dirOf(route), port: 1, cmd: [process.execPath, new URL('../board/server.mjs', import.meta.url).pathname] };
  }
  return {
    poll: async () => (await checkGitHub({ every: 15, manifest: { sites } })).failed,
    // Changes a card's item as item set does: its file alone.
    set: (route, id, change) => {
      const file = path.join(dirOf(route), 'data/items.json');
      const stored = read(file);
      Object.assign(stored.items.find((it) => it.id === id), change);
      write(file, stored);
    },
    lines: (route, id) => {
      const file = path.join(dirOf(route), 'data/threads', `${route}__${id}.jsonl`);
      if (!fs.existsSync(file)) return [];
      return fs.readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((m) => m.kind !== 'audit').map((m) => fillRefs(m.text, m.refs || []));
    },
  };
}
// Every request tried, and every withdrawal, as <pr>:<login>.
const sent = (length) => calls(home).filter((a) => a[0] === 'api' && a[1].endsWith('/requested_reviewers') && a.length === length)
  .map((a) => `${a[1].split('/')[4]}:${a.at(-1).replace('reviewers[]=', '')}`);
const requested = () => sent(4);
const withdrawn = () => sent(6);

// [A failed read never counts as an empty file](../docs/adr/2026-12-22-1406-a-failed-read-never-counts-as-an-empty-file.md)
test("while the record of requests can't be read nobody is asked, and the next check asks those still owed", async () => {
  reviewers(ANN);
  const b = hub({ b: { picks: ['rann'], items: [{ id: 'A1', prs: [{ number: 7 }] }] } });
  pr(7, { isDraft: true });
  await b.poll();
  pr(7);
  const file = path.join(home, '.claude', 'kickflip', 'review-requests.json');
  const failed = await unreadable(file, () => b.poll());
  assert.match(failed.join('\n'), /review-requests\.json can't be read, so this check waits for its next try: EACCES/);
  assert.deepEqual(requested(), []);
  assert.deepEqual(await b.poll(), []);
  assert.deepEqual(requested(), ['7:ann']);
  await b.poll();
  assert.deepEqual(requested(), ['7:ann']);
});

test("a PR leaving draft requests the board's picks and the card's extras once, and never again after they review or it goes back to draft", async () => {
  reviewers(ANN, BOB, ZOE);
  const b = hub({ b: { picks: ['rann'], items: [{ id: 'A1', prs: [{ number: 7 }], extra_reviewers: ['rzoe'] }] } });
  pr(7, { isDraft: true });
  assert.deepEqual(await b.poll(), []);
  assert.deepEqual(requested(), [], 'a draft asks nobody');
  pr(7);
  assert.deepEqual(await b.poll(), []);
  assert.deepEqual(requested(), ['7:ann', '7:zoe']);
  pr(7, { latestReviews: { nodes: [{ state: 'COMMENTED', author: { __typename: 'User', login: 'ann' } }] } });
  await b.poll();
  pr(7, { isDraft: true });
  await b.poll();
  pr(7);
  await b.poll();
  assert.deepEqual(requested(), ['7:ann', '7:zoe']);
  assert.deepEqual(b.lines('b', 'A1'), [], 'a request that went writes no line');
});

const FILLED = { reviewers_filled_at: '2026-12-31T20:00:00.000Z' };
test('the first check asks nobody on the PRs already out of draft; one added to a task later is asked, a pick made later is not', async () => {
  reviewers(ANN, BOB, ZOE);
  const b = hub({ b: { picks: ['rann'], items: [{ id: 'A1', ...FILLED, prs: [{ number: 7 }], extra_reviewers: ['rann', 'rbob'] }, { id: 'A2', ...FILLED, prs: [{ number: 8 }] }] } });
  pr(7);
  // 8 goes unanswered at the first check, so it isn't taken for a new PR once GitHub answers.
  await b.poll();
  pr(8);
  await b.poll();
  assert.deepEqual(requested(), []);
  b.set('b', 'A1', { extra_reviewers: ['rann', 'rbob', 'rzoe'] });
  await b.poll();
  await b.poll();
  assert.deepEqual(requested(), ['7:zoe']);
  write(path.join(home, 'b', 'board.json'), { items: 'data/items.json', slug: 'b', reviewer_picks: ['rann', 'rbob'] });
  await b.poll();
  assert.deepEqual(requested(), ['7:zoe']);
});

// [A board's default reviewers join a task once, and can come off](../docs/adr/2026-12-31-1615-a-boards-default-reviewers-join-a-task-once-and-can-come-off.md)
// Board b's task A1 on PR 7, its requests to Ann and Bob made and on GitHub, and others beside it.
async function asked(...others) {
  reviewers(ANN, BOB);
  const b = hub({ b: { items: [{ id: 'A1', ...FILLED, prs: [{ number: 7 }], extra_reviewers: ['rann', 'rbob'] }, ...others] } });
  pr(7, { isDraft: true });
  await b.poll();
  pr(7);
  await b.poll();
  assert.deepEqual(requested(), ['7:ann', '7:bob']);
  writeRequested(home, 7, ['Ann', 'bob']);
  return b;
}
const off = (b, ...extra_reviewers) => b.set('b', 'A1', { extra_reviewers });

test('a reviewer taken off a task has their request withdrawn once, and is asked again when added back', async () => {
  const b = await asked();
  off(b, 'rbob');
  assert.deepEqual([await b.poll(), await b.poll()], [[], []]);
  assert.deepEqual(withdrawn(), ['7:ann']);
  off(b, 'rbob', 'rann');
  await b.poll();
  assert.deepEqual(requested(), ['7:ann', '7:bob', '7:ann']);
  assert.deepEqual(b.lines('b', 'A1'), [], 'a withdrawal that went writes no line');
  // Off the hub's list is off the task too.
  reviewers(BOB);
  await b.poll();
  assert.deepEqual(withdrawn(), ['7:ann', '7:ann']);
});

test('only a request kickflip made and GitHub still waits on is withdrawn', async () => {
  const b = await asked({ id: 'A2', ...FILLED, prs: [{ number: 8 }], extra_reviewers: ['rann'] });
  // PR 8 was out of draft as the hub first read it, so whoever is asked there was asked by someone else.
  pr(8);
  const file = path.join(home, '.claude', 'kickflip', 'review-requests.json');
  const record = read(file);
  record.prs['o/r#8'] = { draft: false, reviewers: { 'b/b/A2': { rann: 'ann' } }, requests: {} };
  write(file, record);
  writeRequested(home, 8, ['ann']);
  b.set('b', 'A2', { extra_reviewers: [] });
  await b.poll();
  // Ann reviewed, so GitHub has taken them off; Bob reviewed, and someone asked them again since.
  writeRequested(home, 7, ['bob']);
  writeReviews(home, 7, [{ id: 1, user: { login: 'bob' }, state: 'COMMENTED', submitted_at: new Date(Date.now() + 60_000).toISOString() }]);
  off(b);
  assert.deepEqual(await b.poll(), []);
  assert.deepEqual(withdrawn(), []);
});

test('a request stays while another task on the PR has the reviewer, and when a task leaves the PR', async () => {
  const b = await asked({ id: 'A2', ...FILLED, prs: [{ number: 7 }], extra_reviewers: ['rann'] });
  off(b, 'rbob');
  await b.poll();
  b.set('b', 'A1', { prs: [] });
  await b.poll();
  assert.deepEqual(withdrawn(), []);
  b.set('b', 'A2', { extra_reviewers: [] });
  await b.poll();
  assert.deepEqual(withdrawn(), ['7:ann'], 'the last task to have them lets it go');
});

test('a withdrawal that fails goes again next check, and one GitHub refuses shows once on the task', async () => {
  const b = await asked();
  writeReviewRequestFail(home, 'ann', { status: '502', message: 'Server Error' });
  off(b, 'rbob');
  assert.deepEqual(await b.poll(), ['b: could not withdraw the review request to ann on o/r#7 (Server Error)']);
  assert.deepEqual(b.lines('b', 'A1'), []);
  writeReviewRequestFail(home, 'ann', { status: '422', message: 'Not a collaborator.' });
  assert.deepEqual([await b.poll(), await b.poll()], [[], []]);
  assert.deepEqual(withdrawn(), ['7:ann', '7:ann']);
  assert.deepEqual(b.lines('b', 'A1'), ["Couldn't withdraw Ann's review request on PR o/r#7: Not a collaborator"]);
});

test('a request still owed goes with its reviewer, and filling a task with the picks it counted asks and withdraws nothing', async () => {
  reviewers(ANN, BOB);
  const b = hub({ b: { picks: ['rann'], items: [{ id: 'A1', lane: 'review', prs: [{ number: 7 }], blocked_until: 'the API ships', extra_reviewers: ['rbob'] }] } });
  pr(7, { isDraft: true });
  await b.poll();
  pr(7);
  await b.poll();
  b.set('b', 'A1', { ...FILLED, extra_reviewers: ['rbob', 'rann'] });
  await b.poll();
  assert.deepEqual([requested(), withdrawn()], [[], []]);
  off(b, 'rann');
  await b.poll();
  b.set('b', 'A1', { blocked_until: undefined });
  await b.poll();
  assert.deepEqual([requested(), withdrawn()], [['7:ann'], []]);
});

test('a PR opened ready asks its reviewers as it is first seen, on a hub that had no PR before it too', async () => {
  reviewers(ANN);
  const b = hub({ b: { picks: ['rann'], items: [{ id: 'A1' }] } });
  await b.poll();
  pr(7);
  b.set('b', 'A1', { prs: [{ number: 7 }] });
  await b.poll();
  assert.deepEqual(requested(), ['7:ann']);
});

test("the PR's author, whatever the case of their login, and a reviewer with no GitHub login are never requested", async () => {
  reviewers(ANN, BOB, SLACK_ONLY);
  const b = hub({ b: { picks: ['rann', 'rsam'], items: [{ id: 'A1', prs: [{ number: 7 }], extra_reviewers: ['rbob'] }] } });
  pr(7, { isDraft: true });
  await b.poll();
  pr(7, { author: { __typename: 'User', login: 'Ann' } });
  assert.deepEqual(await b.poll(), []);
  assert.deepEqual(requested(), ['7:bob']);
});

test('a login GitHub refuses shows once on the task and leaves the others asked', async () => {
  reviewers(ANN, BOB);
  const b = hub({ b: { picks: ['rann', 'rbob'], items: [{ id: 'A1', prs: [{ number: 7 }] }] } });
  pr(7, { isDraft: true });
  await b.poll();
  writeReviewRequestFail(home, 'ann', { status: '422', message: 'Reviews may only be requested from collaborators.' });
  pr(7);
  assert.deepEqual(await b.poll(), []);
  await b.poll();
  assert.deepEqual(requested(), ['7:ann', '7:bob']);
  const lines = b.lines('b', 'A1');
  assert.equal(lines.length, 1);
  assert.equal(lines[0], "Couldn't ask Ann to review PR o/r#7: Reviews may only be requested from collaborators");
  const stored = JSON.parse(fs.readFileSync(path.join(home, 'b', 'data/threads/b__A1.jsonl'), 'utf8').split('\n').find((l) => l.includes('review-request-refused')) ?? '{}');
  assert.match(stored.detail, /^gh: Reviews may only be requested from collaborators\. \(HTTP 422\)\n\{.*"422".*\}$/, "GitHub's whole answer folds under it");
});

test('a request that failed with no refusal is reported, writes no line and goes again next check', async () => {
  reviewers(ANN);
  const b = hub({ b: { picks: ['rann'], items: [{ id: 'A1', prs: [{ number: 7 }] }] } });
  pr(7, { isDraft: true });
  await b.poll();
  pr(7);
  writeReviewRequestFail(home, 'ann', { status: '502', message: 'Server Error' });
  assert.deepEqual(await b.poll(), ['b: could not request review from ann on o/r#7 (Server Error)']);
  assert.deepEqual(b.lines('b', 'A1'), []);
  writeReviewRequestFail(home, 'ann', null);
  assert.deepEqual(await b.poll(), []);
  await b.poll();
  assert.deepEqual(requested(), ['7:ann', '7:ann']);
});

test("a blocked card's requests wait for its block's end", async () => {
  reviewers(ANN);
  const b = hub({ b: { picks: ['rann'], items: [{ id: 'A1', lane: 'review', prs: [{ number: 7 }], blocked_until: 'the API ships' }] } });
  pr(7, { isDraft: true });
  await b.poll();
  pr(7);
  assert.deepEqual(await b.poll(), []);
  assert.deepEqual(requested(), []);
  b.set('b', 'A1', { blocked_until: undefined });
  await b.poll();
  assert.deepEqual(requested(), ['7:ann']);
});

test('a PR on two boards asks each reviewer once, and a board with no reviewers asks nobody', async () => {
  reviewers(ANN, BOB);
  const b = hub({
    one: { picks: ['rann'], items: [{ id: 'A1', prs: [{ number: 7 }] }] },
    two: { picks: ['rann', 'rbob'], items: [{ id: 'B1', prs: [{ number: 7 }] }] },
    none: { items: [{ id: 'C1', prs: [{ number: 8 }] }] },
  });
  for (const isDraft of [true, false]) { pr(7, { isDraft }); pr(8, { isDraft }); assert.deepEqual(await b.poll(), []); }
  assert.deepEqual(requested(), ['7:ann', '7:bob']);
});
