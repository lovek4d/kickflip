import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { fakeGh, prView, writePR, writeReady, writeUser, writeIssueComments, writeReviewComments, writeReviews, writeMerge, writeOpen, calls, queried } from '../shared/fake-gh.mjs';
import { fakeLinear, linearWorld, eventLog, eventLogText } from '../shared/test-helpers.mjs';
import { dayFile } from '../shared/retention.mjs';
import { storedPRs } from '../shared/card-prs.mjs';
import { fillRefs } from '../shared/refs.mjs';
import { tempDir } from '../shared/temp-dir.mjs';

const home = tempDir('github-');
process.env.HOME = home;
const priorPath = process.env.PATH;
process.env.PATH = `${fakeGh(home)}:${priorPath}`;
writeUser(home, { login: 'owner' });
const { summarize, changesBetween, carry, checkGitHub } = await import('./github.mjs');
after(() => { process.env.PATH = priorPath; });

const gh = (over = {}) => ({
  pr: 7, state: 'OPEN', isDraft: false, reviewDecision: 'REVIEW_REQUIRED', mergeable: 'MERGEABLE', mergeStateStatus: 'BLOCKED',
  head: 'abc1234567', failing: [], pending: 0, events: [], ...over,
});
const sum = (over) => summarize(gh(over));

test('summarize keeps the state fields, sorted failing names and the newest event', () => {
  const s = sum({ failing: ['lint', 'build', 'lint'], pending: 2, reviewDecision: '', events: [{ id: 11, at: '2026-10-23T10:00:00Z' }, { id: 12, at: '2026-10-23T11:00:00Z' }],
    title: 'Fix', additions: 3, deletions: 1, files: 2, approved: true });
  assert.deepEqual(s, {
    state: 'OPEN', isDraft: false, reviewDecision: null, mergeable: 'MERGEABLE', mergeStateStatus: 'BLOCKED', head: 'abc1234567',
    failing: ['build', 'lint'], pending: 2, eventId: '12', eventAt: '2026-10-23T11:00:00Z',
    title: 'Fix', additions: 3, deletions: 1, files: 2, approved: true,
    url: null, mergedAt: null, headRefName: null, headRefOid: null, baseRefName: null, baseTip: null, updatedAt: null, checks: null, reviews: {},
  });
});

// docs/adr/2026-11-09-1556-boards-read-pr-state-from-the-hubs-check.md
test("summarize keeps what a board's badges draw, so boards read it from github-state.json", () => {
  const board = { url: 'https://github.com/o/r/pull/7', mergedAt: '2026-10-23T12:00:00Z', headRefName: 'A7', headRefOid: 'f'.repeat(40), baseRefName: 'main', baseTip: 'b'.repeat(40), updatedAt: '2026-10-23T12:00:00Z',
    checks: { total: 2, fail: 0, pending: 0, state: 'pass' }, reviews: { ann: 'APPROVED' } };
  assert.deepEqual(Object.fromEntries(Object.keys(board).map((k) => [k, sum(board)[k]])), board);
});

test('a PR seen for the first time reports only a merge or unhandled comments', () => {
  assert.deepEqual(changesBetween(undefined, sum()), []);
  assert.deepEqual(changesBetween(undefined, sum({ failing: ['x'], isDraft: true })), []);
  assert.deepEqual(changesBetween(undefined, sum({ state: 'MERGED', events: [{ id: 1, at: 't' }] })), ['comments', 'merged']);
});

test('changesBetween names each kind of change once, in order', () => {
  const prev = sum();
  assert.deepEqual(changesBetween(prev, sum()), []);
  assert.deepEqual(changesBetween(prev, sum({ failing: ['build'] })), ['ci']);
  assert.deepEqual(changesBetween(sum({ pending: 3 }), sum({ pending: 1 })), []);
  assert.deepEqual(changesBetween(sum({ pending: 3 }), sum({ pending: 0 })), ['ci']);
  assert.deepEqual(changesBetween(prev, sum({ head: 'def', pending: 4 })), []);
  assert.deepEqual(changesBetween(prev, sum({ head: 'def', pending: 0 })), ['ci']);
  assert.deepEqual(changesBetween(prev, sum({ head: 'def', state: 'MERGED' })), ['ci', 'merged']);
  assert.deepEqual(changesBetween(prev, sum({ reviewDecision: 'APPROVED', mergeStateStatus: 'CLEAN' })), ['review', 'mergeable']);
  assert.deepEqual(changesBetween(prev, sum({ events: [{ id: 5, at: 't' }] })), ['comments']);
  assert.deepEqual(changesBetween(sum({ events: [{ id: 5, at: 't' }] }), sum({ events: [{ id: 5, at: 't' }] })), []);
  assert.deepEqual(changesBetween(sum({ events: [{ id: 5, at: 't' }] }), sum()), []);
  assert.deepEqual(changesBetween(prev, sum({ state: 'MERGED' })), ['merged']);
  assert.deepEqual(changesBetween(sum({ state: 'MERGED' }), sum({ state: 'MERGED' })), []);
  assert.deepEqual(changesBetween(prev, sum({ mergeable: 'CONFLICTING', mergeStateStatus: 'DIRTY' })), ['mergeable']);
  assert.deepEqual(changesBetween(prev, sum({ isDraft: true })), ['draft']);
});

test("a head move never asks a session to rebuild an install", () => {
  const moved = changesBetween(sum(), sum({ head: 'def4567890' }));
  assert.deepEqual(moved, ['ci']);
  assert.deepEqual(changesBetween(undefined, sum({ head: 'def' })), []);
  assert.deepEqual(changesBetween(sum({ head: null }), sum({ head: 'def' })), ['ci']);
  assert.ok(!changesBetween(sum(), sum({ head: 'def', state: 'CLOSED' })).includes('head'));
  assert.ok(!changesBetween(sum(), sum({ head: null })).includes('head'));
});

test('an UNKNOWN mergeability is no change, and the last known one carries over it', () => {
  const prev = sum();
  const unknown = sum({ mergeable: 'UNKNOWN', mergeStateStatus: 'UNKNOWN' });
  assert.deepEqual(changesBetween(prev, unknown), []);
  const kept = carry(prev, unknown);
  assert.equal(kept.mergeable, 'MERGEABLE');
  assert.equal(kept.mergeStateStatus, 'BLOCKED');
  assert.deepEqual(changesBetween(kept, sum()), []);
  assert.deepEqual(changesBetween(kept, sum({ mergeable: 'CONFLICTING' })), ['mergeable']);
  assert.equal(carry(undefined, unknown).mergeable, 'UNKNOWN');
});

test('the poll remembers head changes without waking either kind of board until CI settles', async () => {
  const write = (file, value) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value)); };
  const claude = (...parts) => path.join(home, '.claude', ...parts);
  const waveDir = path.join(home, 'waves-board');
  const fileDir = path.join(home, 'file-board');
  const events = (dir) => eventLog(dir);
  const cmd = [process.execPath, new URL('../board/server.mjs', import.meta.url).pathname];
  const manifest = { sites: { waves: { dir: waveDir, port: 1, cmd }, file: { dir: fileDir, port: 1, cmd } } };
  write(path.join(waveDir, 'board.json'), { items: 'waves' });
  write(claude('waves', 'w', 'wave.json'), { repo: 'o/r', items: [
    { id: 'A1', prs: [{ number: 7 }], install: { url: 'https://m/app.apk' } }, { id: 'A2', prs: [{ number: 7 }] }, { id: 'A3', prs: [{ number: 8 }] },
  ] });
  write(path.join(fileDir, 'board.json'), { items: 'data/items.json', slug: 'own' });
  write(path.join(fileDir, 'data/items.json'), { repo: 'o/r', items: [
    { id: 'S1', prs: [{ number: 7 }], install: { url: 'https://m/app.apk', sha: 'new' } }, { id: 'S2', prs: [{ number: 7 }] },
  ] });
  const result = (pr, head, more = {}) => writePR(home, pr, prView({ head, pending: 2, ...more }));
  const poll = () => checkGitHub({ every: 15, manifest });
  result(7, 'old');
  result(8, 'old');
  assert.deepEqual((await poll()).changes, []);
  result(7, 'new');
  result(8, 'new');
  const moved = await poll();
  assert.deepEqual(moved.changes, []);
  assert.deepEqual(events(waveDir), []);
  assert.deepEqual(events(fileDir), []);
  assert.deepEqual(queried(home), [[], ['o/r#7', 'o/r#8'], [], ['o/r#7', 'o/r#8']]);
  const state = JSON.parse(fs.readFileSync(claude('kickflip', 'github-state.json'), 'utf8'));
  assert.equal(state.prs['o/r#8'].head, 'new');
  assert.deepEqual((await poll()).events, []);
  result(7, 'newer', { pending: 0 });
  await poll();
  assert.deepEqual(events(waveDir).at(-1).data.prs, [
    { file: 'w', id: 'A1', pr: 7, repo: 'o/r', changes: ['ci'] }, { file: 'w', id: 'A2', pr: 7, repo: 'o/r', changes: ['ci'] },
  ]);
  assert.deepEqual(events(fileDir).at(-1).data.prs, [
    { file: 'own', id: 'S1', pr: 7, repo: 'o/r', changes: ['ci'] }, { file: 'own', id: 'S2', pr: 7, repo: 'o/r', changes: ['ci'] },
  ]);
});

test('the poll retries a failed CI delivery without repeating it on another board', async () => {
  const write = (file, value) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value)); };
  const claude = (...parts) => path.join(home, '.claude', ...parts);
  const installDir = path.join(home, 'retry-install');
  const otherDir = path.join(home, 'retry-other');
  const cmd = [process.execPath, new URL('../board/server.mjs', import.meta.url).pathname];
  const manifest = { sites: { install: { dir: installDir, port: 1, cmd }, other: { dir: otherDir, port: 1, cmd } } };
  for (const [dir, install] of [[installDir, { url: 'https://m/app.apk' }], [otherDir, undefined]]) {
    write(path.join(dir, 'board.json'), { items: 'data/items.json', slug: 'w' });
    write(path.join(dir, 'data/items.json'), { repo: 'o/r', items: [{ id: 'A1', prs: [{ number: 7 }], install }] });
  }
  const stateFile = claude('kickflip', 'github-state.json');
  write(stateFile, { prs: { 'o/r#7': sum() } });
  writePR(home, 7, prView({ head: 'new' }));
  const blocked = dayFile(path.join(installDir, 'data/events.jsonl'));
  fs.mkdirSync(blocked);
  const poll = () => checkGitHub({ every: 15, manifest });
  const first = await poll();
  assert.equal(first.failed.length, 1);
  assert.deepEqual(first.events.map((e) => e.route), ['other']);
  const delivered = eventLogText(otherDir);
  assert.deepEqual(JSON.parse(delivered).data.prs, [{ file: 'w', id: 'A1', pr: 7, repo: 'o/r', changes: ['ci'] }]);
  assert.equal(JSON.parse(fs.readFileSync(stateFile, 'utf8')).prs['o/r#7'].head, 'abc1234567');
  fs.rmdirSync(blocked);
  const retried = await poll();
  assert.deepEqual(retried.failed, []);
  assert.deepEqual(retried.events.map((e) => e.route), ['install']);
  assert.deepEqual(JSON.parse(fs.readFileSync(blocked, 'utf8')).data.prs, [{ file: 'w', id: 'A1', pr: 7, repo: 'o/r', changes: ['ci'] }]);
  assert.equal(eventLogText(otherDir), delivered);
  assert.equal(JSON.parse(fs.readFileSync(stateFile, 'utf8')).prs['o/r#7'].head, 'new');
  assert.deepEqual((await poll()).events, []);
});

function fileBoard(route, cfg, items) {
  const dir = path.join(home, route);
  const write = (file, value) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(value)); };
  // cfg's reviewers go on the hub's reviewer list (shared/reviewer-list.mjs) as r0, r1…, and the board picks them.
  const { reviewers = [], ...rest } = cfg;
  write(path.join(home, '.claude', 'kickflip', 'reviewers.json'), { reviewers: reviewers.map((r, n) => ({ id: `r${n}`, slack_user: '', ...r })) });
  write(path.join(dir, 'board.json'), { items: 'data/items.json', ...rest, reviewer_picks: reviewers.map((_, n) => `r${n}`) });
  write(path.join(dir, 'data/items.json'), { repo: 'o/r', items });
  const lines = (file) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim().split('\n').map(JSON.parse) : []);
  const manifest = { sites: { [route]: { dir, port: 1, cmd: [process.execPath, new URL('../board/server.mjs', import.meta.url).pathname] } } };
  const threads = path.join(dir, 'data/threads');
  const stored = (key) => lines(path.join(threads, `${key.replace('/', '__')}.jsonl`));
  return {
    poll: () => checkGitHub({ every: 15, manifest }),
    // A card's lines, each ref in its words written out, and apart from them the records of the calls that named a card
    // (board/cards.mjs appendRecord), every card's, oldest first, each with its card's key.
    thread: (key) => stored(key).filter((m) => m.kind !== 'audit').map((m) => (m.refs ? { ...m, text: fillRefs(m.text, m.refs) } : m)),
    events: () => eventLog(dir),
    wave: () => JSON.parse(fs.readFileSync(path.join(dir, 'data/items.json'), 'utf8')),
    records: () => (fs.existsSync(threads) ? fs.readdirSync(threads) : []).map((f) => f.replace('__', '/').replace(/\.jsonl$/, ''))
      .flatMap((key) => stored(key).filter((m) => m.kind === 'audit').map((m) => ({ ...m, key })))
      .sort((a, b) => a.ts.localeCompare(b.ts) || a.key.localeCompare(b.key)),
  };
}

test("the poll writes each new owner and reviewer comment or review into its card's thread once", async () => {
  const board = fileBoard('lines', { slug: 'w', reviewers: [{ name: 'Ann', github: 'ann-gh' }] }, [{ id: 'A1', prs: [{ number: 50 }], gh_since: '2026-10-23T10:00:00Z' }]);
  const url = (anchor) => `https://github.com/o/r/pull/50#${anchor}`;
  const comment = (id, login, at, body) => ({ id, user: { login }, created_at: at, body, html_url: url(`issuecomment-${id}`) });
  writePR(home, 50, prView());
  writeIssueComments(home, 50, [
    comment(1, 'owner', '2026-10-23T09:00:00Z', 'Handled before gh_since.'),
    comment(2, 'owner', '2026-10-23T11:00:00Z', 'Please rename it.'),
    comment(3, 'owner', '2026-10-23T11:01:00Z', '🤖 Renamed.\n\n<!-- claude-bridge -->'),
    comment(4, 'chatgpt-codex-connector[bot]', '2026-10-23T11:02:00Z', 'P1: a finding.'),
    comment(5, 'Ann-GH', '2026-10-23T11:03:00Z', 'Looks fine.'),
  ]);
  writeReviews(home, 50, [
    { id: 2, user: { login: 'ann-gh' }, submitted_at: '2026-10-23T11:04:00Z', body: '', state: 'APPROVED', html_url: url('pullrequestreview-2') },
    { id: 9, user: { login: 'bea' }, submitted_at: '2026-10-23T11:05:00Z', body: '', state: 'COMMENTED', html_url: url('pullrequestreview-9') },
    { id: 10, user: { login: 'bea' }, submitted_at: '2026-10-23T11:06:00Z', body: 'Split the file.', state: 'CHANGES_REQUESTED' },
  ]);
  writeReviewComments(home, 50, [{ id: 8, user: { login: 'bea' }, created_at: '2026-10-23T11:05:00Z', body: 'Typo here.', path: 'a.mjs', line: 3, html_url: url('discussion_r8') }]);
  const shown = () => board.thread('w/A1').map(({ who, text, link, via }) => ({ who, text, link, via }));
  assert.deepEqual((await board.poll()).failed, []);
  const first = [
    { who: 'love', text: 'Please rename it.', link: url('issuecomment-2'), via: 'github' },
    // Codex's comments get a line each, as everyone's do.
    { who: 'chatgpt-codex-connector[bot]', text: 'P1: a finding.', link: url('issuecomment-4'), via: 'github' },
    { who: 'Ann', text: 'Looks fine.', link: url('issuecomment-5'), via: 'github' },
    { who: 'Ann', text: 'Approved.', link: url('pullrequestreview-2'), via: 'github' },
    { who: 'bea', text: 'Typo here.', link: url('discussion_r8'), via: 'github' },
    { who: 'bea', text: 'Changes requested. Split the file.', link: 'https://github.com/o/r/pull/50', via: 'github' },
  ];
  assert.deepEqual(shown(), first);
  assert.deepEqual(board.events().map((e) => e.data.prs), [[{ file: 'w', id: 'A1', pr: 50, repo: 'o/r', changes: ['comments'] }]]);
  await board.poll();
  assert.deepEqual(shown(), first);
  writeIssueComments(home, 50, [comment(2, 'owner', '2026-10-23T11:00:00Z', 'Please rename it.'), comment(11, 'owner', '2026-10-23T12:00:00Z', 'Thanks.')]);
  await board.poll();
  assert.deepEqual(shown(), [...first, { who: 'love', text: 'Thanks.', link: url('issuecomment-11'), via: 'github' }]);
});

// docs/adr/2026-11-28-2157-each-pr-comment-waits-until-answered-or-skipped.md
// docs/adr/2026-12-08-2304-every-message-wakes-the-orchestrator-and-only-a-kickflip-message-gets-llm-words-back.md
test("the poll queues on its card each new PR comment with words, once, anyone's, marking the ones whose whole text names kickflip", async () => {
  const board = fileBoard('queue', { slug: 'q', reviewers: [{ name: 'Ann', github: 'ann-gh' }] }, [{ id: 'A1', prs: [{ number: 53 }], gh_since: '2026-10-23T10:00:00Z' }]);
  const url = (anchor) => `https://github.com/o/r/pull/53#${anchor}`;
  const comment = (id, login, at, body) => ({ id, user: { login }, created_at: at, body, html_url: url(`issuecomment-${id}`) });
  writePR(home, 53, prView());
  writeIssueComments(home, 53, [
    comment(1, 'owner', '2026-10-23T09:00:00Z', 'Kickflip: handled before gh_since.'),
    comment(2, 'owner', '2026-10-23T11:00:00Z', 'Note to self, no reply.'),
    comment(3, 'owner', '2026-10-23T11:01:00Z', 'kickflip, please rename it.'),
    comment(4, 'chatgpt-codex-connector[bot]', '2026-10-23T11:02:00Z', `P1: ${'a finding '.repeat(20)}kickflip?`),
    comment(5, 'Ann-GH', '2026-10-23T11:03:00Z', 'Why\n  this   name? Claude?'),
    comment(6, 'owner', '2026-10-23T11:04:00Z', '🤖 Renamed.\n\n<!-- claude-bridge -->'),
  ]);
  writeReviews(home, 53, [
    { id: 20, user: { login: 'ann-gh' }, submitted_at: '2026-10-23T11:05:00Z', body: '', state: 'APPROVED', html_url: url('pullrequestreview-20') },
    { id: 21, user: { login: 'bea' }, submitted_at: '2026-10-23T11:05:30Z', body: 'Nice, ship it.', state: 'APPROVED', html_url: url('pullrequestreview-21') },
    { id: 22, user: { login: 'bea' }, submitted_at: '2026-10-23T11:06:00Z', body: '', state: 'COMMENTED', html_url: url('pullrequestreview-22') },
    { id: 23, user: { login: 'bea' }, submitted_at: '2026-10-23T11:07:00Z', body: 'Split the file.', state: 'CHANGES_REQUESTED', html_url: url('pullrequestreview-23') },
  ]);
  writeReviewComments(home, 53, [
    { id: 30, user: { login: 'bea' }, created_at: '2026-10-23T11:08:00Z', body: 'Typo here.', path: 'a.mjs', line: 3, html_url: url('discussion_r30') },
    { id: 31, user: { login: 'ann-gh' }, created_at: '2026-10-23T11:09:00Z', body: 'Agreed.', path: 'a.mjs', line: 3, in_reply_to_id: 30, html_url: url('discussion_r31') },
  ]);
  assert.deepEqual((await board.poll()).failed, []);
  const queued = () => board.wave().items[0].pr_comments;
  // The owner's own needs no codeword to queue, and "claude" is no codeword; one past the first words still counts.
  const first = [
    { id: 2, kind: 'issue_comment', repo: 'o/r', pr: 53, at: '2026-10-23T11:00:00Z', who: 'You', words: 'Note to self, no reply.', url: url('issuecomment-2') },
    { id: 3, kind: 'issue_comment', repo: 'o/r', pr: 53, at: '2026-10-23T11:01:00Z', who: 'You', words: 'kickflip, please rename it.', url: url('issuecomment-3'), kickflip: true },
    { id: 4, kind: 'issue_comment', repo: 'o/r', pr: 53, at: '2026-10-23T11:02:00Z', who: 'chatgpt-codex-connector[bot]', words: `P1: ${'a finding '.repeat(20)}`.slice(0, 119).trimEnd() + '…', url: url('issuecomment-4'), kickflip: true, bot: true },
    { id: 5, kind: 'issue_comment', repo: 'o/r', pr: 53, at: '2026-10-23T11:03:00Z', who: 'Ann', words: 'Why this name? Claude?', url: url('issuecomment-5') },
    { id: 23, kind: 'review', repo: 'o/r', pr: 53, at: '2026-10-23T11:07:00Z', who: 'bea', words: 'Split the file.', url: url('pullrequestreview-23') },
    { id: 30, kind: 'review_comment', repo: 'o/r', pr: 53, at: '2026-10-23T11:08:00Z', who: 'bea', words: 'Typo here.', url: url('discussion_r30') },
    { id: 31, kind: 'review_comment', repo: 'o/r', pr: 53, at: '2026-10-23T11:09:00Z', who: 'Ann', words: 'Agreed.', url: url('discussion_r31'), in_reply_to: 30 },
  ];
  assert.deepEqual(queued(), first);
  // Codex's comments get a thread line, as the rest do.
  assert.deepEqual(board.thread('q/A1').map((l) => l.text), ['Note to self, no reply.', 'kickflip, please rename it.', `P1: ${'a finding '.repeat(20)}kickflip?`, 'Why\n  this   name? Claude?', 'Approved.', 'Approved. Nice, ship it.', 'Changes requested. Split the file.', 'Typo here.', 'Agreed.']);
  // A later poll queues nothing twice, and one answered and cleared never comes back.
  await board.poll();
  assert.deepEqual(queued(), first);
  const file = path.join(home, 'queue', 'data', 'items.json');
  const wave = board.wave();
  wave.items[0].pr_comments = first.slice(1);
  fs.writeFileSync(file, JSON.stringify(wave));
  writeIssueComments(home, 53, [comment(3, 'owner', '2026-10-23T11:01:00Z', 'kickflip, please rename it.'), comment(40, 'Ann-GH', '2026-10-23T12:00:00Z', 'One more.')]);
  await board.poll();
  assert.deepEqual(queued().map((c) => c.id), [3, 4, 5, 23, 30, 31, 40]);
});

// [A review and its inline comments are one wait](../docs/adr/2026-12-10-0254-a-review-and-its-inline-comments-are-one-wait.md)
test('a review and its inline comments queue as one wait, a boilerplate body read as its first finding', async () => {
  const board = fileBoard('fold', { slug: 'q' }, [{ id: 'A1', prs: [{ number: 54 }], gh_since: '2026-10-23T10:00:00Z' }]);
  const url = (anchor) => `https://github.com/o/r/pull/54#${anchor}`;
  const codex = 'chatgpt-codex-connector[bot]';
  const boilerplate = '### 💡 Codex Review\n\nHere are some automated review suggestions for this pull request.\n\n**Reviewed commit:** `abc1234`\n\n<details> <summary>ℹ️ About Codex in GitHub</summary>\n<br/>\n\nCodex reviews pull requests.\n</details>';
  const finding = (title) => `**<sub><sub>![P1 Badge](https://img.shields.io/badge/P1-orange?style=flat)</sub></sub>  ${title}**\n\nThe detail.\n\nUseful? React with 👍 / 👎.`;
  const inline = (id, login, review, at, body) => ({ id, user: { login }, created_at: at, body, path: 'a.mjs', line: id, html_url: url(`discussion_r${id}`), pull_request_review_id: review });
  writePR(home, 54, prView());
  writeIssueComments(home, 54, []);
  writeReviews(home, 54, [
    { id: 60, user: { login: codex }, submitted_at: '2026-10-23T11:00:00Z', body: boilerplate, state: 'COMMENTED', html_url: url('pullrequestreview-60') },
    { id: 70, user: { login: 'bea' }, submitted_at: '2026-10-23T11:10:00Z', body: 'Two nits, kickflip.', state: 'COMMENTED', html_url: url('pullrequestreview-70') },
    { id: 80, user: { login: codex }, submitted_at: '2026-10-23T11:20:00Z', body: boilerplate, state: 'COMMENTED', html_url: url('pullrequestreview-80') },
    { id: 90, user: { login: codex }, submitted_at: '2026-10-23T11:30:00Z', body: boilerplate, state: 'COMMENTED', html_url: url('pullrequestreview-90') },
  ]);
  writeReviewComments(home, 54, [
    inline(61, codex, 60, '2026-10-23T11:00:00Z', finding('Keep the cursor before the queue')),
    inline(62, codex, 60, '2026-10-23T11:00:00Z', finding('Clear the wait on merge')),
    inline(71, 'bea', 70, '2026-10-23T11:10:00Z', 'Rename it.'),
    inline(81, codex, 80, '2026-10-23T11:20:00Z', '![P2 Badge](https://img.shields.io/badge/P2-yellow?style=flat)'),
    inline(82, codex, 80, '2026-10-23T11:20:00Z', ''),
  ]);
  assert.deepEqual((await board.poll()).failed, []);
  const queued = () => board.wave().items[0].pr_comments;
  // Each keeps where it was written and its title, which the wait names it by.
  const found = (id, words) => ({ id, url: url(`discussion_r${id}`), path: 'a.mjs', line: id, ...(words ? { words } : {}) });
  const once = [
    { id: 60, kind: 'review', repo: 'o/r', pr: 54, at: '2026-10-23T11:00:00Z', who: codex, words: 'Keep the cursor before the queue', url: url('pullrequestreview-60'), findings: [found(61, 'Keep the cursor before the queue'), found(62, 'Clear the wait on merge')], bot: true },
    { id: 70, kind: 'review', repo: 'o/r', pr: 54, at: '2026-10-23T11:10:00Z', who: 'bea', words: 'Two nits, kickflip.', url: url('pullrequestreview-70'), findings: [found(71, 'Rename it.')], kickflip: true },
    // No finding with words to title it.
    { id: 80, kind: 'review', repo: 'o/r', pr: 54, at: '2026-10-23T11:20:00Z', who: codex, words: 'Codex review: 2 findings', url: url('pullrequestreview-80'), findings: [found(81), found(82)], bot: true },
  ];
  assert.deepEqual(queued(), once, 'a boilerplate review with no finding asks nothing');
  assert.deepEqual(board.thread('q/A1').map((l) => l.text), [finding('Keep the cursor before the queue'), finding('Clear the wait on merge'), 'Rename it.', 'Two nits, kickflip.', '![P2 Badge](https://img.shields.io/badge/P2-yellow?style=flat)'],
    'a boilerplate body writes no thread line');
  await board.poll();
  assert.deepEqual(queued(), once);
});

// docs/adr/2026-12-08-2330-a-message-that-wants-the-owners-answer-gets-a-private-recommended-reply.md
test("the owner's own PR comment clears the recommended replies it answers: an inline reply its thread's, a conversation comment the PR's", async () => {
  const rec = (id, thread) => ({ id, source: 'github', at: '2026-10-23T10:30:00Z', url: 'https://github.com/o/r/pull/53', message: id, repo: 'o/r', pr: 53, thread });
  const board = fileBoard('recs', { slug: 'q' }, [{ id: 'A1', prs: [{ number: 53 }], gh_since: '2026-10-23T10:00:00Z', recommends: [rec('r1', 30), rec('r2', 40), rec('r3', null)] }]);
  const url = (anchor) => `https://github.com/o/r/pull/53#${anchor}`;
  writePR(home, 53, prView());
  // PR 53's comments and reviews are this test's alone.
  writeIssueComments(home, 53, []);
  writeReviews(home, 53, []);
  writeReviewComments(home, 53, [
    { id: 30, user: { login: 'bea' }, created_at: '2026-10-23T10:20:00Z', body: 'Typo here?', path: 'a.mjs', line: 3, html_url: url('discussion_r30') },
    { id: 32, user: { login: 'owner' }, created_at: '2026-10-23T11:00:00Z', body: 'Fixed it.', path: 'a.mjs', line: 3, in_reply_to_id: 30, html_url: url('discussion_r32') },
  ]);
  const left = () => (board.wave().items[0].recommends || []).map((r) => r.id);
  assert.deepEqual((await board.poll()).failed, []);
  assert.deepEqual(left(), ['r2', 'r3'], "the owner's inline reply clears its own thread's alone");
  writeIssueComments(home, 53, [{ id: 7, user: { login: 'owner' }, created_at: '2026-10-23T11:05:00Z', body: 'Answered above.', html_url: url('issuecomment-7') }]);
  assert.deepEqual((await board.poll()).failed, []);
  assert.deepEqual(left(), [], "a conversation comment clears every one on the PR");
  assert.equal(board.thread('q/A1').filter((l) => l.command === 'recommend-cleared').length, 3);
});

test('a merged PR closes its card as merged, frees the card waiting on it and still wakes the session', async () => {
  const board = fileBoard('merges', { slug: 'm' }, [{ id: 'A1', prs: [{ number: 51 }] }, { id: 'A2', deps: ['A1'] }]);
  writePR(home, 51, prView({ state: 'MERGED' }));
  const first = await board.poll();
  assert.deepEqual(first.failed, []);
  assert.deepEqual(first.merged, ['merges']);
  assert.equal(board.wave().items[0].lane, 'done');
  assert.deepEqual(board.wave().items[0].prs.map((p) => [p.number, typeof p.merged_at]), [[51, 'string']]);
  assert.deepEqual(board.thread('m/A1').map((l) => l.text), ['Merged PR o/r#51']);
  assert.deepEqual(board.thread('m/A2').map((l) => l.text), ['Unblocked: A1 is done']);
  assert.deepEqual(board.events().map((e) => [e.kind, e.data]), [
    ['card-unblocked', { key: 'm/A2' }], ['github-change', { prs: [{ file: 'm', id: 'A1', pr: 51, repo: 'o/r', changes: ['merged'] }] }],
  ]);
  const fetches = queried(home).length;
  const second = await board.poll();
  assert.equal(second.watched, 0);
  assert.deepEqual(second.merged, []);
  assert.deepEqual(queried(home).slice(fetches), [[]]);
  assert.deepEqual(board.thread('m/A1').map((l) => l.text), ['Merged PR o/r#51']);
});

// docs/adr/2026-12-16-1631-a-reopen-reopens-the-cards-ticket.md
test("a merged PR a reopened card still holds is recorded with its comments and leaves the card in review", async () => {
  const board = fileBoard('reopen-poll', { slug: 'r' }, [{ id: 'A1', lane: 'review', reopened_at: '2026-10-23T09:00:00Z', gh_since: '2026-10-23T09:00:00Z', prs: [{ number: 70 }] }]);
  writePR(home, 70, prView({ state: 'MERGED' }));
  writeIssueComments(home, 70, [{ id: 9, user: { login: 'owner' }, created_at: '2026-10-23T11:00:00Z', body: 'One more thing.', html_url: 'https://github.com/o/r/pull/70#issuecomment-9' }]);
  const first = await board.poll();
  assert.deepEqual([first.failed, first.merged], [[], []]);
  const [item] = board.wave().items;
  assert.deepEqual([item.lane, item.reopened_at, item.closed_at], ['review', '2026-10-23T09:00:00Z', undefined]);
  assert.deepEqual(board.thread('r/A1').map((l) => l.text), ['One more thing.']);
});

// docs/adr/2026-11-28-2300-blocked-by-names-another-boards-task-or-a-pr.md
test('the poll reads the PRs a card is blocked by: a merge or a close unblocks it with its line, once, and an open one holds it', async () => {
  const board = fileBoard('pr-deps', { slug: 'p' }, [{ id: 'A1', lane: 'review', deps: ['o/r#60'] }, { id: 'A2', lane: 'review', deps: ['x/y#61'] }, { id: 'A3', lane: 'review', deps: ['o/r#62'] }]);
  writePR(home, 60, prView({ state: 'MERGED' }));
  writePR(home, 'x/y#61', prView({ state: 'CLOSED' }));
  writePR(home, 62, prView());
  const fetches = queried(home).length;
  assert.deepEqual((await board.poll()).failed, []);
  assert.deepEqual(queried(home).slice(fetches).flat().sort(), ['o/r#60', 'o/r#62', 'x/y#61']);
  assert.deepEqual(board.thread('p/A1').map((l) => l.text), ['Unblocked: o/r#60 merged']);
  assert.deepEqual(board.thread('p/A2').map((l) => l.text), ['Unblocked: x/y#61 closed without merging']);
  assert.deepEqual(board.thread('p/A3'), []);
  const [a1, a2, a3] = board.wave().items;
  assert.deepEqual([a1.deps_ended['o/r#60'].how, a2.deps_ended['x/y#61'].how, a2.unblock_check, a3.deps_ended], ['merged', 'closed', 'x/y#61', undefined]);
  assert.deepEqual(board.events().filter((e) => e.kind === 'card-unblocked').map((e) => e.data.key), ['p/A1', 'p/A2']);
  const again = queried(home).length;
  await board.poll();
  assert.deepEqual(queried(home).slice(again).flat(), ['o/r#62'], 'an ended dep leaves the poll');
  assert.deepEqual(board.thread('p/A1').map((l) => l.text), ['Unblocked: o/r#60 merged']);
});

// [Every close goes through one place, which stores why](../docs/adr/2026-12-25-2330-every-close-goes-through-one-place-which-stores-why.md)
test("a card whose only PR closed unmerged waits In Review for the owner's Done, said once, and wakes no merge", async () => {
  const board = fileBoard('closes', { slug: 'x' }, [{ id: 'A1', lane: 'review', prs: [{ number: 52 }] }]);
  writePR(home, 52, prView({ state: 'CLOSED' }));
  for (let poll = 0; poll < 2; poll += 1) {
    const { failed, merged } = await board.poll();
    assert.deepEqual([failed, merged], [[], []]);
    const [item] = board.wave().items;
    assert.deepEqual([item.lane, item.closed_at, item.closed, typeof item.nothing_landed_at], ['review', undefined, undefined, 'string']);
    assert.deepEqual(item.prs.map((p) => [p.number, p.merged_at]), [[52, undefined]]);
    assert.deepEqual(board.thread('x/A1').map((l) => l.text), ['o/r#52 closed without merging, so this task waits for your Done']);
  }
});

test("a merge closes its task as a merge; one from before the task was handed over leaves it waiting for the owner's Done", async () => {
  const handed = '2026-12-20T10:00:00.000Z';
  const board = fileBoard('late', { slug: 'x' }, [
    { id: 'A1', lane: 'review', prs: [{ number: 153 }], handed_over_at: handed },
    { id: 'A2', lane: 'review', prs: [{ number: 154 }], handed_over_at: handed },
  ]);
  writePR(home, 153, prView({ state: 'MERGED', mergedAt: '2026-12-21T10:00:00Z' }));
  writePR(home, 154, prView({ state: 'MERGED', mergedAt: '2026-12-01T10:00:00Z' }));
  assert.deepEqual((await board.poll()).failed, []);
  const [now, before] = board.wave().items;
  assert.deepEqual([now.lane, now.closed?.by], ['done', 'merge']);
  assert.deepEqual([before.lane, before.closed], ['review', undefined]);
  assert.deepEqual(board.thread('x/A2').map((l) => l.text), ['o/r#154 merged before it was put on this task, so it waits for your Done']);
});

// docs/adr/2026-11-04-1913-a-board-can-skip-the-draft.md
test("on a board that skips the draft, the poll marks a card's draft ready once its CI passes, and leaves every other PR alone", async () => {
  const skips = fileBoard('skips', { slug: 'k', skip_draft: true }, [
    { id: 'A1', prs: [{ number: 80 }] }, { id: 'A2', prs: [{ number: 81 }] }, { id: 'A3', prs: [{ number: 82 }] }, { id: 'A4', prs: [{ number: 83 }] }, { id: 'A5', prs: [{ number: 84 }] }, { id: 'A6', prs: [{ number: 85 }] }]);
  const keeps = fileBoard('keeps', { slug: 'p' }, [{ id: 'B1', prs: [{ number: 86 }] }]);
  const success = { __typename: 'CheckRun', name: 'test', status: 'COMPLETED', conclusion: 'SUCCESS' };
  writePR(home, 80, prView({ isDraft: true, pending: 1 }));
  writePR(home, 81, prView({ isDraft: true, statusCheckRollup: [success, { __typename: 'StatusContext', context: 'lint', state: 'SUCCESS' }] }));
  writePR(home, 82, prView({ isDraft: true, failing: ['test'] }));
  writePR(home, 83, prView({ statusCheckRollup: [success] }));
  writePR(home, 84, prView({ isDraft: true, statusCheckRollup: [{ __typename: 'StatusContext', context: 'lint', state: 'PENDING' }] }));
  writePR(home, 85, prView({ isDraft: true, statusCheckRollup: [{ ...success, conclusion: 'CANCELLED' }] }));
  writePR(home, 86, prView({ isDraft: true, statusCheckRollup: [success] }));
  const readied = () => calls(home).filter((a) => a[0] === 'pr' && a[1] === 'ready');
  const before = readied().length;
  const first = await skips.poll();
  assert.deepEqual(first.failed, []);
  assert.deepEqual(readied().slice(before), [['pr', 'ready', '81', '--repo', 'o/r']]);
  assert.deepEqual(skips.thread('k/A2').map((l) => [l.who, l.text]), [['claude', 'CI passed, so PR o/r#81 is marked ready for review']]);
  for (const id of ['A1', 'A3', 'A4', 'A5', 'A6']) assert.deepEqual(skips.thread(`k/${id}`), [], id);
  await keeps.poll();
  assert.deepEqual(readied().slice(before).length, 1, 'a board that keeps the draft marks none');

  // Once the draft goes green it is marked; a refusal is reported and leaves the card's thread alone.
  writePR(home, 81, prView({ statusCheckRollup: [success] }));
  writePR(home, 80, prView({ isDraft: true, statusCheckRollup: [success] }));
  writePR(home, 82, prView({ isDraft: true }));
  writeReady(home, 82, { error: 'GraphQL: Resource not accessible by integration' });
  const second = await skips.poll();
  assert.deepEqual(readied().slice(before).map((a) => a[2]), ['81', '80', '82']);
  assert.deepEqual(second.failed, ['skips: could not mark o/r#82 ready for review (GraphQL: Resource not accessible by integration)']);
  assert.deepEqual(skips.thread('k/A1').map((l) => l.text), ['CI passed, so PR o/r#80 is marked ready for review']);
  assert.deepEqual(skips.thread('k/A3'), []);
});

// docs/adr/2026-11-24-0100-a-block-holds-every-transition-and-its-end-moves-the-card-or-opens-a-wait.md
test("on a board that skips the draft, a blocked card's green draft stays a draft until nothing blocks it", async () => {
  const blocks = fileBoard('blocks', { slug: 'q', skip_draft: true }, [{ id: 'C1', prs: [{ number: 90 }], held: true }, { id: 'C2', prs: [{ number: 91 }], deps: ['C3'] }, { id: 'C3' }, { id: 'C4', prs: [{ number: 92 }], blocked_until: 'the API ships' }]);
  const success = { __typename: 'CheckRun', name: 'test', status: 'COMPLETED', conclusion: 'SUCCESS' };
  for (const pr of [90, 91, 92]) writePR(home, pr, prView({ isDraft: true, statusCheckRollup: [success] }));
  const readied = () => calls(home).filter((a) => a[0] === 'pr' && a[1] === 'ready' && ['90', '91', '92'].includes(a[2]));
  assert.deepEqual((await blocks.poll()).failed, []);
  assert.deepEqual(readied(), []);
  for (const id of ['C1', 'C2', 'C4']) assert.deepEqual(blocks.thread(`q/${id}`), [], id);
});

// docs/adr/2026-11-04-2045-the-merge-tap-and-auto-merge-run-in-code.md
test("on a board with auto-merge on, the poll merges an approved, green, clean PR itself, and leaves commits after the approval to the session", async () => {
  const go_ahead = { by: 'tap', at: '2026-11-04T09:00:00Z' };
  const auto = fileBoard('auto', { slug: 'a', auto_merge: true }, [90, 91, 92, 93].map((number, n) => ({ id: `A${n + 1}`, prs: [{ number }], go_ahead })));
  const manual = fileBoard('manual', { slug: 'm' }, [{ id: 'B1', prs: [{ number: 94 }] }]);
  const ready = { reviewDecision: 'APPROVED', mergeStateStatus: 'CLEAN' };
  const approval = (head) => [{ id: 1, state: 'APPROVED', submitted_at: '2026-11-04T10:00:00Z', commit_id: head, user: { login: 'ann-gh' } }];
  writePR(home, 90, prView({ ...ready, head: 'aaa' })); writeReviews(home, 90, approval('aaa'));
  writePR(home, 91, prView({ ...ready, head: 'bbb' })); writeReviews(home, 91, approval('aaa'));
  writePR(home, 92, prView({ ...ready, mergeStateStatus: 'BLOCKED' })); writeReviews(home, 92, approval('abc1234567'));
  writePR(home, 93, prView({ ...ready, isDraft: true })); writeReviews(home, 93, approval('abc1234567'));
  writePR(home, 94, prView({ ...ready, head: 'ccc' })); writeReviews(home, 94, approval('ccc'));
  const merges = () => calls(home).filter((a) => a[0] === 'pr' && a[1] === 'merge').map((a) => a[2]);
  const before = merges().length;
  const first = await auto.poll();
  assert.deepEqual(first.failed, []);
  assert.deepEqual(merges().slice(before), ['90']);
  assert.equal(auto.wave().items[0].lane, 'done');
  assert.equal(typeof auto.wave().items[0].prs[0].merged_at, 'string');
  assert.equal(auto.thread('a/A1').at(-1).text, 'Merged PR o/r#90');
  for (const id of ['A2', 'A3', 'A4']) assert.notEqual(auto.wave().items.find((i) => i.id === id).lane, 'done', id);
  await manual.poll();
  assert.deepEqual(merges().slice(before), ['90'], 'a board with auto-merge off merges none');

  // gh refusing the merge is reported, and the card stays open.
  writePR(home, 92, prView({ ...ready })); writeMerge(home, 92, { error: 'base branch policy prohibits the merge' });
  const second = await auto.poll();
  assert.deepEqual(second.failed, ['auto: could not merge a/A3 (gh pr merge #92 failed: base branch policy prohibits the merge)']);
  assert.notEqual(auto.wave().items[2].lane, 'done');
  // docs/adr/2026-12-07-1758-a-call-that-names-a-task-is-a-record-on-its-thread.md: each merge the poll tries is a
  // record on its card's thread, with what it read and the hub as its actor; a board with auto-merge off records none.
  const why = (pr) => `Auto merge is on and PR #${pr} is approved, green and clean.`;
  const records = auto.records();
  assert.deepEqual(records.map((e) => [e.call, e.key, e.result, e.reason]), [
    ['auto-merge', 'a/A1', 'merged', why(90)],
    ['auto-merge', 'a/A2', 'not merged', `${why(91)} ${records[1].reason.slice(why(91).length + 1)}`],
    ['auto-merge', 'a/A3', 'not merged', `${why(92)} gh pr merge #92 failed: base branch policy prohibits the merge`],
  ]);
  assert.match(records[1].reason, /^Auto merge is on and PR #91 is approved, green and clean\. Not merged:/);
  assert.deepEqual(records[0].inputs, { repo: 'o/r', pr: 90, reviewDecision: 'APPROVED', mergeStateStatus: 'CLEAN', checks: 'passed' });
  assert.deepEqual(manual.records(), []);
});

test("the poll reads every PR on a card in its own repo, and closes the card only once all have merged or closed, one merged", async () => {
  const board = fileBoard('several', { slug: 's' }, [{ id: 'A1', prs: [{ number: 61 }, { repo: 'o/site', number: 61 }, { repo: 'o/api', number: 62 }] }]);
  writePR(home, 'o/r#61', prView({ state: 'MERGED' }));
  writePR(home, 'o/site#61', prView());
  writePR(home, 'o/api#62', prView({ isDraft: true }));
  const first = await board.poll();
  assert.deepEqual(first.failed, []);
  assert.equal(first.watched, 3);
  assert.deepEqual(first.merged, []);
  assert.deepEqual(queried(home).at(-1), ['o/r#61', 'o/site#61', 'o/api#62']);
  assert.notEqual(board.wave().items[0].lane, 'done');
  assert.deepEqual(board.events().map((e) => e.data), [{ prs: [{ file: 's', id: 'A1', pr: 61, repo: 'o/r', changes: ['merged'] }] }]);
  writePR(home, 'o/site#61', prView({ state: 'MERGED' }));
  writePR(home, 'o/api#62', prView({ state: 'CLOSED' }));
  const second = await board.poll();
  assert.deepEqual(second.merged, ['several']);
  assert.equal(board.wave().items[0].lane, 'done');
  assert.deepEqual(board.wave().items[0].prs.map((p) => [p.repo, p.number, typeof p.merged_at]),
    [[undefined, 61, 'string'], ['o/site', 61, 'string'], ['o/api', 62, 'undefined']]);
  assert.deepEqual(board.thread('s/A1').map((l) => l.text), ['Merged PRs o/r#61, o/site#61']);
  assert.equal((await board.poll()).watched, 0);
});

async function linearPoll(t, { key = true } = {}) {
  const world = linearWorld();
  const linear = fakeLinear(world);
  const server = await linear.serve();
  const previous = process.env.KICKFLIP_LINEAR_URL;
  process.env.KICKFLIP_LINEAR_URL = server.url;
  const keyFile = path.join(home, '.claude', 'kickflip', 'secrets.json');
  const write = (file, value) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(value)); };
  if (key) write(keyFile, { linear: { key: world.key, workspace: 'Acme', url_key: 'acme', viewer: world.viewer } });
  t.after(async () => {
    await server.close();
    if (previous === undefined) delete process.env.KICKFLIP_LINEAR_URL; else process.env.KICKFLIP_LINEAR_URL = previous;
    fs.rmSync(keyFile, { force: true });
  });
  const root = fs.mkdtempSync(path.join(home, 'linear-poll-'));
  const manifest = { sites: {} };
  const board = (route, items, cfg = {}) => {
    const dir = path.join(root, route);
    const settings = { items: 'data/items.json', slug: 'linear', tickets: { source: 'linear', workspace: 'acme', team: 'ENG', project: 'proj-audit' }, ...cfg };
    write(path.join(dir, 'board.json'), settings);
    const file = settings.items === 'waves' ? path.join(home, '.claude', 'waves', 'linear', 'wave.json') : path.join(dir, settings.items);
    const set = (items) => write(file, { repo: 'o/r', items });
    set(items);
    manifest.sites[route] = { dir, port: 1, cmd: [process.execPath, new URL('../board/server.mjs', import.meta.url).pathname] };
    return set;
  };
  const issue = (id, state = 's-todo', assignee = world.viewer.id) => { world.issues[id] = { team: 'ENG', project: 'proj-audit', state, assignee }; };
  const updates = () => linear.calls.filter((c) => c.query.includes('issueUpdate'));
  // The calls the ticket mover makes: the poll's reads of the project's open issues and its team, for the upstream close, are left out.
  const mover = { get calls() { return linear.calls.filter((c) => /issue\(id|issueUpdate|issueCreate|commentCreate|viewer/.test(c.query)); } };
  // The records of the calls that named a card on the board at route (board/cards.mjs appendRecord).
  const records = (route, key) => {
    const file = path.join(root, route, 'data', 'threads', `${key.replace('/', '__')}.jsonl`);
    return fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim().split('\n').map(JSON.parse).filter((m) => m.kind === 'audit') : [];
  };
  return { world, linear: mover, board, issue, updates, records, poll: () => checkGitHub({ every: 15, manifest }) };
}

test("the poll advances a draft to In Progress and a ready PR to In Review, idempotently, and a merge's card close moves it to Done", async (t) => {
  const { board, issue, poll, world, linear, updates } = await linearPoll(t);
  board('draft', [{ id: 'A1', prs: [{ number: 31 }], ticket: 'ENG-1' }]);
  issue('ENG-1');
  for (const [pr, state] of [
    [{ isDraft: true }, 'In Progress'], [{ isDraft: false }, 'In Review'],
  ]) {
    writePR(home, 31, prView(pr));
    const moved = await poll();
    assert.deepEqual(moved.failed, []);
    assert.deepEqual(moved.tickets,{ moved: [{ id: 'ENG-1', state }], failed: [] });
    const count = updates().length;
    assert.deepEqual((await poll()).tickets, { moved: [], failed: [] });
    assert.equal(updates().length, count);
  }
  writePR(home, 31, prView({ state: 'MERGED' }));
  assert.deepEqual((await poll()).tickets, { moved: [], failed: [] });
  assert.equal(world.issues['ENG-1'].state, 's-done');
  assert.equal(updates().length, 3);
  assert.equal(linear.calls.filter((c) => c.query.includes('issue(id')).length, 6);
  assert.ok(!linear.calls.some((c) => c.query.includes('viewer')));
});

test("the poll doesn't close a reopened card's ticket again for its merged PR", async (t) => {
  const { board, issue, poll, world, updates } = await linearPoll(t);
  const done = { id: 'A1', lane: 'done', prs: [{ number: 33, merged_at: '2026-11-02T00:00:00Z' }], ticket: 'ENG-3' };
  const set = board('reopened', [done]);
  issue('ENG-3', 's-done');
  writePR(home, 33, prView({ state: 'MERGED' }));
  await poll();
  // The owner's Reopen: the card back in In Review, its ticket reopened.
  set([{ ...done, lane: 'review', reopened_at: '2026-11-03T00:00:00Z' }]);
  issue('ENG-3', 's-rev');
  assert.deepEqual((await poll()).tickets, { moved: [], failed: [] });
  assert.equal(world.issues['ENG-3'].state, 's-rev');
  assert.equal(updates().length, 0);
});

test("the poll leaves someone else's ticket alone without looking up states or mutating", async (t) => {
  const { board, issue, poll, world, linear, updates } = await linearPoll(t);
  board('unowned', [{ id: 'A1', prs: [{ number: 32 }], ticket: 'ENG-2' }]);
  issue('ENG-2', 's-todo', 'someone-else');
  writePR(home, 32, prView());
  assert.deepEqual((await poll()).tickets, { moved: [], failed: [] });
  assert.equal(world.issues['ENG-2'].state, 's-todo');
  assert.equal(linear.calls.length, 1);
  assert.equal(updates().length, 0);
});

// docs/adr/2026-11-19-1700-one-ticket-layer-arbitrates-every-ticket-action.md: the poll's moves take a card's move's
// policy, so a PR starting an unassigned ticket makes it the owner's, while an unassigned one at review stays as it is.
test("the poll moves tickets through the board's assignee policy: a start assigns an unassigned ticket, review leaves one alone", async (t) => {
  const { board, issue, poll, world, updates } = await linearPoll(t);
  board('policy', [{ id: 'A1', prs: [{ number: 43 }], ticket: 'ENG-16' }, { id: 'A2', prs: [{ number: 44 }], ticket: 'ENG-17' }]);
  issue('ENG-16', 's-todo', null);
  issue('ENG-17', 's-todo', null);
  writePR(home, 43, prView({ isDraft: true }));
  writePR(home, 44, prView());
  assert.deepEqual((await poll()).tickets, { moved: [{ id: 'ENG-16', state: 'In Progress' }], failed: [] });
  assert.deepEqual([world.issues['ENG-16'].assignee, world.issues['ENG-17'].assignee, world.issues['ENG-17'].state], [world.viewer.id, null, 's-todo']);
  assert.equal(updates().length, 2);
});

test("the poll leaves a GitHub board's issues to its cards' own moves, reaching no ticket for them", async (t) => {
  const { board, poll, linear } = await linearPoll(t);
  board('issues', [{ id: 'A1', prs: [{ number: 45 }], ticket: '#45' }], { tickets: { source: 'github' } });
  writePR(home, 45, prView());
  assert.deepEqual((await poll()).tickets, { moved: [], failed: [] });
  assert.equal(linear.calls.length, 0);
});

test('the poll never moves an In Review or Done ticket backwards for a draft PR', async (t) => {
  const { board, issue, poll, world, linear, updates } = await linearPoll(t);
  board('later', [{ id: 'A1', prs: [{ number: 33 }], ticket: 'ENG-3' }, { id: 'A2', prs: [{ number: 33 }], ticket: 'ENG-4' }]);
  issue('ENG-3', 's-rev');
  issue('ENG-4', 's-done');
  writePR(home, 33, prView({ isDraft: true }));
  assert.deepEqual((await poll()).tickets, { moved: [], failed: [] });
  assert.deepEqual([world.issues['ENG-3'].state, world.issues['ENG-4'].state], ['s-rev', 's-done']);
  assert.equal(linear.calls.length, 3);
  assert.equal(updates().length, 0);
});

test("a shared ticket waits for every card on it to be ready, and the close of its last open card moves it to Done", async (t) => {
  const { board, issue, poll, world, updates, records } = await linearPoll(t);
  board('shared', [{ id: 'A1', prs: [{ number: 34 }], ticket: 'ENG-5' }, { id: 'A2', prs: [{ number: 35 }], ticket: 'ENG-5' }, { id: 'dropped', lane: 'done', ticket: 'ENG-5' }]);
  issue('ENG-5');
  writePR(home, 34, prView());
  writePR(home, 35, prView({ isDraft: true }));
  assert.deepEqual((await poll()).tickets.moved, [{ id: 'ENG-5', state: 'In Progress' }]);
  writePR(home, 35, prView());
  assert.deepEqual((await poll()).tickets.moved, [{ id: 'ENG-5', state: 'In Review' }]);
  writePR(home, 34, prView({ state: 'MERGED' }));
  assert.deepEqual((await poll()).tickets, { moved: [], failed: [] });
  assert.equal(world.issues['ENG-5'].state, 's-rev', 'A1 closes, its ticket kept for A2');
  writePR(home, 35, prView({ state: 'MERGED' }));
  assert.deepEqual((await poll()).tickets, { moved: [], failed: [] });
  assert.equal(world.issues['ENG-5'].state, 's-done');
  assert.equal(updates().length, 3);
  // docs/adr/2026-12-07-1758-a-call-that-names-a-task-is-a-record-on-its-thread.md: each move is a record on the thread
  // of every card on the ticket, naming the ticket and its cards; a poll that moves nothing records nothing.
  const moves = [
    ['linear-move', 'moved to In Progress', 'A task on it has a PR.'],
    ['linear-move', 'moved to In Review', 'Every task on it has merged or has a PR ready for review.'],
  ];
  for (const key of ['linear/A1', 'linear/A2', 'linear/dropped']) {
    assert.deepEqual(records('shared', key).filter((e) => e.call === 'linear-move').map((e) => [e.call, e.result, e.reason]), moves, key);
  }
  const [move] = records('shared', 'linear/A1');
  assert.deepEqual([move.inputs.ticket, move.inputs.cards], ['ENG-5', ['shared:linear/A1', 'shared:linear/A2', 'shared:linear/dropped']]);
});

test('the poll combines Linear-source tickets once across waves boards, including created tickets', async (t) => {
  const { board, issue, poll, linear, updates } = await linearPoll(t);
  const items = [
    { id: 'A3', prs: [{ number: 36 }], ticket: 'ENG-6' },
    { id: 'A1', prs: [{ number: 36 }], ticket: 'ENG-7', ticket_created: true },
    { id: 'A2', prs: [{ number: 36 }], ticket: 'ENG-8' },
  ];
  board('waves-linear', items, { items: 'waves' });
  board('waves-internal', items, { items: 'waves', tickets: { source: 'internal' } });
  board('file-internal', [{ id: 'A1', prs: [{ number: 36 }], ticket: 'ENG-9' }], { tickets: { source: 'internal' } });
  issue('ENG-6');
  issue('ENG-7', 's-todo', null);
  issue('ENG-8');
  issue('ENG-9');
  writePR(home, 36, prView());
  assert.deepEqual((await poll()).tickets, { moved: [
    { id: 'ENG-6', state: 'In Review' }, { id: 'ENG-7', state: 'In Review' }, { id: 'ENG-8', state: 'In Review' },
  ], failed: [] });
  assert.deepEqual(linear.calls.filter((c) => c.query.includes('issue(id')).map((c) => c.variables.id), ['ENG-6', 'ENG-7', 'ENG-8']);
  assert.equal(updates().length, 3);
});

test('an unstarted carrying card blocks review and a closed unmerged PR does not start its ticket', async (t) => {
  const { board, issue, poll, linear } = await linearPoll(t);
  board('unstarted', [
    { id: 'A1', prs: [{ number: 37 }], ticket: 'ENG-10' }, { id: 'A2', ticket: 'ENG-10' },
    { id: 'A3', prs: [{ number: 38 }], ticket: 'ENG-11' }, { id: 'A4', lane: 'done', ticket: 'ENG-10' },
  ]);
  issue('ENG-10');
  issue('ENG-11');
  writePR(home, 37, prView());
  writePR(home, 38, prView({ state: 'CLOSED' }));
  assert.deepEqual((await poll()).tickets, { moved: [{ id: 'ENG-10', state: 'In Progress' }], failed: [] });
  assert.deepEqual(linear.calls.filter((c) => c.query.includes('issue(id')).map((c) => c.variables.id), ['ENG-10']);
});

test('a failed PR fetch skips a shared ticket even when its other card was fetched successfully', async (t) => {
  const { board, issue, poll, linear, updates } = await linearPoll(t);
  board('failed-pr', [{ id: 'A1', prs: [{ number: 39 }], ticket: 'ENG-12' }, { id: 'A2', prs: [{ number: 40 }], ticket: 'ENG-12' }]);
  issue('ENG-12');
  writePR(home, 39, prView());
  writePR(home, 40, { fail: true });
  const result = await poll();
  assert.equal(result.failed.length, 1);
  assert.deepEqual(result.tickets, { moved: [], failed: [] });
  assert.equal(linear.calls.length, 0);
  assert.equal(updates().length, 0);
  writePR(home, 40, prView());
  assert.deepEqual((await poll()).tickets.moved, [{ id: 'ENG-12', state: 'In Review' }]);
});

test('Linear failures stay separate from GitHub and retry on an unchanged PR', async (t) => {
  const { board, issue, poll, world } = await linearPoll(t);
  board('linear-failure', [{ id: 'A1', prs: [{ number: 41 }], ticket: 'ENG-13' }]);
  issue('ENG-13');
  writePR(home, 41, prView());
  const key = world.key;
  world.key = 'refused';
  const failed = await poll();
  assert.deepEqual(failed.failed, []);
  assert.deepEqual(failed.tickets, { moved: [], failed: ['ticket ENG-13: Linear refused the key.'] });
  const state = JSON.parse(fs.readFileSync(path.join(home, '.claude', 'kickflip', 'github-state.json'), 'utf8'));
  assert.equal(state.lastCheck.at, failed.at);
  assert.equal(state.lastCheck.failed, 0);
  world.key = key;
  assert.deepEqual((await poll()).tickets, { moved: [{ id: 'ENG-13', state: 'In Review' }], failed: [] });
});

test('without a saved key the poll makes no Linear request and keeps GitHub changes and checked boards', async (t) => {
  const { board, poll, linear } = await linearPoll(t, { key: false });
  board('no-key', [{ id: 'A1', prs: [{ number: 42 }], ticket: 'ENG-14' }]);
  writePR(home, 42, prView());
  assert.deepEqual((await poll()).tickets, { moved: [], failed: [] });
  writePR(home, 42, prView({ isDraft: true }));
  const result = await poll();
  assert.deepEqual(result.tickets, { moved: [], failed: [] });
  assert.deepEqual(result.failed, []);
  assert.equal(result.watched, 1);
  assert.deepEqual(result.changes, [{ repo: 'o/r', pr: 42, changes: ['draft'] }]);
  assert.deepEqual(result.events.map((e) => e.route), ['no-key']);
  assert.deepEqual(result.checked, ['no-key']);
  assert.equal(linear.calls.length, 0);
});

// docs/adr/2026-11-04-2308-an-owner-step-can-carry-a-code-check.md
test("the poll runs a landed card's owner-step check, closing it once it passes and leaving a card whose code hasn't landed alone", async (t) => {
  let live = false;
  let hits = 0;
  const server = http.createServer((req, res) => { hits += 1; res.writeHead(live ? 200 : 404); res.end(live ? 'v0.3.1 published' : 'not yet'); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const page = `http://127.0.0.1:${server.address().port}/release`;
  const step = { owner_step: 'Tag the release', owner_check: { check: `url ${page} v0.3`, since: '2026-11-04T10:00:00Z' } };
  const board = fileBoard('checks', { slug: 'c' }, [
    { id: 'C1', lane: 'done', ...step }, { id: 'C2', lane: 'done', prs: [{ number: 95, merged_at: '2026-11-04T09:00:00Z' }], ...step }, { id: 'C3', lane: 'progress', ...step }]);
  const first = await board.poll();
  assert.deepEqual(first.failed, []);
  assert.equal(hits, 2);
  assert.deepEqual(board.wave().items.map((i) => [i.lane, i.owner_step]), [['done', 'Tag the release'], ['done', 'Tag the release'], ['progress', 'Tag the release']]);
  live = true;
  await board.poll();
  const [c1, c2, c3] = board.wave().items;
  assert.deepEqual([c1.lane, c1.owner_step, c1.owner_check], ['done', undefined, undefined]);
  assert.deepEqual([c2.lane, c2.owner_step, c2.owner_check], ['done', undefined, undefined]);
  assert.equal(c3.owner_step, 'Tag the release');
  assert.deepEqual(board.thread('c/C1').map((l) => [l.who, l.text]), [['claude', `Check passed: ${page} shows "v0.3"`]]);
  const after = hits;
  await board.poll();
  assert.equal(hits, after);
});

test("an owner-step check that can't run three times in a row is marked broken, wakes the session once and stops running", async () => {
  const board = fileBoard('broken-checks', { slug: 'b' }, [{ id: 'B1', lane: 'done', owner_step: 'Deploy it', owner_check: { check: 'url http://127.0.0.1:1/never', since: '2026-11-04T10:00:00Z' } }]);
  for (let i = 0; i < 2; i += 1) {
    await board.poll();
    assert.equal(board.wave().items[0].owner_check.broken, undefined);
  }
  assert.deepEqual(board.events(), []);
  const third = await board.poll();
  assert.deepEqual(third.failed, []);
  const item = board.wave().items[0];
  assert.equal(item.owner_step, 'Deploy it');
  assert.equal(item.owner_check.broken, "http://127.0.0.1:1/never can't be reached: bad port");
  assert.deepEqual(board.events().map((e) => [e.kind, e.data.key, e.data.check]), [['owner-check-broken', 'b/B1', 'url http://127.0.0.1:1/never']]);
  const line = board.thread('b/B1').at(-1);
  assert.deepEqual([line.text, line.detail, line.fold], ["The owner step's check can't run, so it stopped: http://127.0.0.1:1/never can't be reached: bad port", 'fetch failed\nbad port', true]);
  await board.poll();
  assert.equal(board.events().length, 1);
});

// docs/adr/2026-11-05-1000-the-poll-links-a-pr-opened-by-hand-on-a-cards-branch.md
test("the poll links an open same-repo PR whose head is a card's branch, once, and wakes the session with linked", async () => {
  const board = fileBoard('hand', { slug: 'h', github_login: 'me' }, [
    { id: 'H1', lane: 'progress' }, { id: 'H2', held: true }, { id: 'H3', prs: [{ number: 70 }] }, { id: 'H4', lane: 'done' }, { id: 'H5' }, { id: 'H6' },
  ]);
  writeOpen(home, 'o/r', [
    { number: 12, headRefName: 'me/hand/h1', isCrossRepository: false },
    { number: 13, headRefName: 'me/hand/h2', isCrossRepository: false },
    { number: 14, headRefName: 'me/hand/h3', isCrossRepository: false },
    { number: 15, headRefName: 'me/hand/h4', isCrossRepository: false },
    { number: 16, headRefName: 'me/hand/h5', isCrossRepository: true },
    { number: 17, headRefName: 'unrelated', isCrossRepository: false },
    { number: 18, headRefName: 'H6', isCrossRepository: false },
    { number: 19, headRefName: 'other/hand/h6', isCrossRepository: false },
  ]);
  writePR(home, 70, prView());
  writePR(home, 12, prView({ isDraft: true }));
  writePR(home, 13, prView());
  const first = await board.poll();
  assert.deepEqual(first.failed, []);
  const items = board.wave().items;
  assert.deepEqual(items.map((i) => storedPRs(i).map((p) => p.number)), [[12], [13], [70], [], [], []]);
  // A linked PR is a handover: each card moves to In Review, and a held one keeps its hold
  // (docs/adr/2026-11-24-0100-a-block-holds-every-transition-and-its-end-moves-the-card-or-opens-a-wait.md).
  assert.deepEqual(items.slice(0, 2).map((i) => [i.lane, i.held]), [['review', undefined], ['review', true]]);
  assert.deepEqual(board.thread('h/H1').map((l) => l.text), ['Moved to In Review: PR o/r#12 opened', 'Found PR o/r#12 on branch me/hand/h1']);
  assert.deepEqual(board.thread('h/H5'), []);
  assert.deepEqual(board.events().map((e) => e.data.prs), [[
    { file: 'h', id: 'H1', pr: 12, repo: 'o/r', changes: ['linked'] }, { file: 'h', id: 'H2', pr: 13, repo: 'o/r', changes: ['linked'] },
  ]]);
  assert.deepEqual(queried(home).at(-1), ['o/r#70']);
  await board.poll();
  assert.deepEqual(board.thread('h/H1').map((l) => l.text), ['Moved to In Review: PR o/r#12 opened', 'Found PR o/r#12 on branch me/hand/h1']);
  assert.equal(board.events().length, 1);
  assert.deepEqual(queried(home).at(-1), ['o/r#12', 'o/r#13', 'o/r#70']);
});

test("a board whose cards have no PR still lists the repo's open PRs", async () => {
  const board = fileBoard('hand-idle', { slug: 'i' }, [{ id: 'I1' }]);
  writeOpen(home, 'o/r', []);
  const before = queried(home).length;
  assert.deepEqual((await board.poll()).failed, []);
  assert.deepEqual(queried(home).slice(before), [[]]);
  assert.ok(calls(home).some((a) => a[1] === 'graphql' && /pullRequests\(states: OPEN/.test(a[3])));
});
