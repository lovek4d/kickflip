// docs/adr/2026-11-25-0000-an-incoming-review-leads-with-the-boards-overlap.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { commitNames, overlapOf, lineLevelOf, reviewOverlap } from './review-overlap.mjs';
import { writeWhole, written } from '../shared/test-helpers.mjs';
import { fakeGh, prView, writePR, writePRFiles, writeMergeBase, writeReviews, writeIssueComments, writeAccounts, writeUser, tokens } from '../shared/fake-gh.mjs';
import { addEvents, home, site, write, read, lines as entries, boardWith, bin, wave } from './board-fixture.mjs';

// The steps review overlap ends on, which the review follows, for PR o/r#7 read at the time in its first line.
const stepsOf = (out) => {
  const post = `review post https://github.com/o/r/pull/7 --task <task> --file <review.md> --read-at ${/read at (\S+):/.exec(out)[1]}`;
  return "Then write the review: 1. Overlap first: for each task above, say what the PR does to it (builds on it, undoes it, contradicts a decision in its notes, or conflicts with it at land) and triage it: link it by its ticket or PR, never its key, add a note to it, or drop it as unrelated; with none, say \"no overlap with this board's work\". 2. What the board's work says to consider that no review or comment above has said. 3. Line-level only as the line above says. Repeat no point already made. "
    + `Then, on the task that named the PR: with nothing to add, post nothing and say so in its thread, or in the reply to a Slack ask. Otherwise ${post}, then reply on the task with the link it prints. `
    + 'But when the owner asked for the review and it finds a serious problem (a blocker, a disagreement with a task\'s decision or a clash with a task in progress), show them the draft first and post nothing until they answer: '
    + 'thread <task> --text "<the whole draft>" --link https://github.com/o/r/pull/7 --questions <questions.json>, its one question whether to post the review, with the options Post it and Don\'t post it. A note on the answer is a change to make to the draft. '
    + `On Post it, ${post}; if it refuses because someone posted since, run review overlap again. On Don't post it, post nothing`;
};
// out ends on the line-level line re matches, then the steps.
const stepsLast = (out, re, message) => {
  const [lineLevel, steps] = out.trimEnd().split('\n').slice(-2);
  assert.match(lineLevel, re, message);
  assert.equal(steps, stepsOf(out));
};
// The orch board's task w/A1 names o/r#number, which GitHub reads as open.
const namesPR = (dir, number) => {
  writePR(dir, number, prView());
  const w = wave();
  w.items[0].title = `Review https://github.com/o/r/pull/${number}`;
  write(path.join(home, '.claude', 'waves', 'w', 'wave.json'), w);
};

test('a landed commit names its task by its subject\'s ticket suffix, and an older one by its Refs trailer', () => {
  assert.deepEqual(commitNames({ subject: 'feat(board): one thing (#1174)', body: 'Detail.\n\nRefs: #1174\nCo-Authored-By: C' }), ['#1174']);
  assert.deepEqual(commitNames({ subject: 'feat(board): older', body: 'Refs: T-12, #9' }), ['T-12', '#9']);
  assert.deepEqual(commitNames({ subject: 'chore: no ref', body: '' }), []);
});

test('overlap keeps the open and landed tasks that share a file with the PR, and their notes\' lines naming one', () => {
  const r = overlapOf({
    files: ['board/asks.mjs', 'SKILL.md'],
    live: [{ key: 'w/T-1', title: 'a', lane: 'In Progress', files: ['board/asks.mjs', 'board/x.mjs'] }, { key: 'w/T-2', title: 'b', lane: 'Todo', files: ['README.md'] }],
    landed: [{ key: 'w/T-3', title: 'c', files: ['SKILL.md', 'SKILL.md'], commits: ['abc'] }],
    notes: { 'w/T-1': 'The guard lives in asks.mjs, not domain.\nNothing here.\nmyasks.mjs is another file.', 'w/T-3': 'SKILL.md gets the paragraph.' },
  });
  assert.deepEqual(r.live.map((t) => [t.key, t.shared]), [['w/T-1', ['board/asks.mjs']]]);
  assert.deepEqual(r.landed.map((t) => [t.key, t.shared]), [['w/T-3', ['SKILL.md']]]);
  assert.deepEqual(r.decisions, [{ key: 'w/T-1', line: 'The guard lives in asks.mjs, not domain.' }, { key: 'w/T-3', line: 'SKILL.md gets the paragraph.' }]);
  assert.deepEqual(overlapOf({ files: ['z'], live: [], landed: [] }), { live: [], landed: [], decisions: [] });
});

test('a line-level review is not due once a bot reviewed or left inline comments, waits while CI runs, and is due otherwise, a deploy bot\'s comment included', () => {
  const ann = { kind: 'comment', login: 'ann', bot: false };
  const deploy = { kind: 'comment', login: 'vercel[bot]', bot: true };
  assert.deepEqual(lineLevelOf({ said: [ann, deploy, { kind: 'review', login: 'claude[bot]', bot: true }], pending: 2 }), { due: false, bots: ['claude[bot]'] });
  assert.deepEqual(lineLevelOf({ said: [deploy, { kind: 'inline', login: 'lint[bot]', bot: true }], pending: 0 }), { due: false, bots: ['lint[bot]'] });
  assert.deepEqual(lineLevelOf({ said: [ann, deploy], pending: 0 }), { due: true });
  assert.deepEqual(lineLevelOf({ said: [ann], pending: 2 }), { wait: 2 });
  assert.deepEqual(lineLevelOf({ said: [ann], pending: 0 }), { due: true });
});

const sh = (cwd, ...args) => {
  const r = spawnSync('git', ['-C', cwd, '-c', 'user.name=T', '-c', 'user.email=t@t', ...args], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
};

test('review overlap prints the PR against open worktrees and tasks landed since it branched, what was said on it, and whether a line-level review is due', async () => {
  const dir = path.join(home, 'fake-gh-overlap');
  const env = { PATH: `${fakeGh(dir)}:${process.env.PATH}` };
  writeAccounts(dir, { owner: 'token-owner' });
  const repo = path.join(home, 'repo');
  fs.mkdirSync(repo, { recursive: true });
  sh(repo, 'init', '-q', '-b', 'main');
  for (const f of ['a.txt', 'b.txt', 'c.txt']) fs.writeFileSync(path.join(repo, f), `${f}\n`);
  sh(repo, 'add', '.');
  sh(repo, 'commit', '-qm', 'chore: start');
  const base = sh(repo, 'rev-parse', 'HEAD');
  const wt = path.join(home, 'wt-T-1');
  sh(repo, 'worktree', 'add', '-q', '-b', 'b1', wt, 'main');
  fs.writeFileSync(path.join(wt, 'a.txt'), 'changed\n');
  fs.writeFileSync(path.join(repo, 'b.txt'), 'landed\n');
  sh(repo, 'commit', '-qam', 'feat: b (#41)');
  fs.writeFileSync(path.join(repo, 'c.txt'), 'older\n');
  sh(repo, 'commit', '-qam', 'feat: c', '-m', 'Refs: T-3');
  fs.writeFileSync(path.join(repo, 'a.txt'), 'nobody\n');
  sh(repo, 'commit', '-qam', 'chore: not the board\'s');

  write(home + '/.claude/kickflip/manifest.json', { sites: { audit: { dir: site('audit'), local: true, github: 'o/r', owner: { repo }, cmd: [process.execPath, bin('../server.mjs')] } } });
  write(site('audit', 'board.json'), { ...read(site('audit', 'board.json')), tickets: { source: 'github' } });
  write(site('audit', 'data', 'items.json'), { title: 'W', items: [
    { id: 'T-1', title: 'feat: a', lane: 'progress', notes: 'a.txt stays one line.\nUnrelated.' },
    { id: 'T-2', title: 'feat: b', lane: 'done', ticket: '#41', notes: 'b.txt reads landed.' },
    { id: 'T-3', title: 'feat: c', lane: 'done', notes: 'c.txt is old.' },
    { id: 'T-4', title: 'feat: d', lane: 'todo' },
  ] });
  write(site('audit', 'data', 'agents', 'T-1.json'), { kind: 'claude', started: '2026-11-24T10:00:00Z', worktree: { path: wt, branch: 'b1', repo } });

  writePR(dir, 7, { title: 'Touch things', author: { login: 'quinn' }, headRefOid: 'h7', statusCheckRollup: [] });
  writePRFiles(dir, 7, [{ filename: 'a.txt' }, { filename: 'b2.txt', previous_filename: 'b.txt' }, { filename: 'c.txt' }, { filename: 'z.txt' }]);
  writeMergeBase(dir, 7, base);
  writeReviews(dir, 7, [{ user: { login: 'claude[bot]', type: 'Bot' }, submitted_at: '2026-11-24T09:00:00Z', state: 'COMMENTED', body: 'Missing the bench table.', html_url: 'https://github.com/o/r/pull/7#r1' }]);
  writeIssueComments(dir, 7, [{ user: { login: 'ann' }, created_at: '2026-11-24T09:30:00Z', body: 'Looks fine to me.', html_url: 'https://github.com/o/r/pull/7#c1' },
    { user: { login: 'owner' }, created_at: '2026-11-24T09:40:00Z', body: 'On it.\n\n<!-- claude-bridge -->', html_url: 'https://github.com/o/r/pull/7#c3' }]);
  assert.equal((await boardWith(['--site', 'audit', 'settings', 'set', 'github-login', 'owner'], env)).code, 0);

  const r = await boardWith(['--site', 'audit', 'review', 'overlap', 'https://github.com/o/r/pull/7'], env);
  assert.equal(r.code, 0, r.err);
  const lines = r.out.trimEnd().split('\n');
  assert.match(lines[0], /^PR #7 "Touch things" by quinn, read at \d{4}-\d\d-\d\dT[\d:.]+Z: pass that to review post --read-at$/);
  assert.deepEqual(lines.slice(1), [
    "Overlap with this board's work (lead the review with it):",
    '- open, In Progress: audit/T-1 "feat: a" also changes a.txt; expect a conflict at whichever lands second',
    `- landed since the PR branched (${sh(repo, 'rev-parse', '--short=7', 'HEAD~2')}): audit/T-2 (o/r#41) "feat: b" changed b.txt; check the PR builds on it and doesn't undo it`,
    `- landed since the PR branched (${sh(repo, 'rev-parse', '--short=7', 'HEAD~1')}): audit/T-3 "feat: c" changed c.txt; check the PR builds on it and doesn't undo it`,
    'Their notes on those files (a decision the PR may contradict):',
    '- audit/T-1: a.txt stays one line.',
    '- audit/T-2: b.txt reads landed.',
    '- audit/T-3: c.txt is old.',
    'Already said on the PR (repeat none of it):',
    '- claude[bot] (bot), review, commented, 2026-11-24T09:00:00Z: https://github.com/o/r/pull/7#r1',
    '    Missing the bench table.',
    '- ann, comment, 2026-11-24T09:30:00Z: https://github.com/o/r/pull/7#c1',
    '    Looks fine to me.',
    '- owner (kickflip), comment, 2026-11-24T09:40:00Z: https://github.com/o/r/pull/7#c3',
    '    On it.', '    ', '    <!-- claude-bridge -->',
    'Line-level review: not due, as claude[bot] reviewed it; add one only when the owner or the asker asks for it in words',
    stepsOf(r.out),
  ]);
  assert.ok(tokens(dir).filter((c) => c.args[0] !== 'auth').every((c) => c.token === 'token-owner'), 'read as the board\'s github-login');

  // No bot and CI running: wait; CI done: due. A PR touching none of the board's work says so.
  writeReviews(dir, 7, []);
  writePR(dir, 7, { title: 'Touch things', author: { login: 'quinn' }, headRefOid: 'h7', statusCheckRollup: [{ __typename: 'CheckRun', name: 'ci', status: 'IN_PROGRESS', conclusion: '' }] });
  stepsLast((await boardWith(['--site', 'audit', 'review', 'overlap', 'o/r#7'], env)).out, /^Line-level review: wait, 1 CI check is still running and an automated review may follow; run review overlap again once they finish$/);
  writePR(dir, 7, { title: 'Touch things', author: { login: 'quinn' }, headRefOid: 'h7', statusCheckRollup: [] });
  writePRFiles(dir, 7, [{ filename: 'z.txt' }]);
  writeIssueComments(dir, 7, [{ user: { login: 'vercel[bot]', type: 'Bot' }, created_at: '2026-11-24T09:10:00Z', body: 'Deployed.', html_url: 'https://github.com/o/r/pull/7#c2' }]);
  const none = await boardWith(['--site', 'audit', 'review', 'overlap', '7'], env);
  assert.match(none.out, /\n- no overlap: no active task's worktree and no task landed since the PR branched changes its files\nAlready said on the PR \(repeat none of it\):\n/);
  assert.match(none.out, /- vercel\[bot\] \(bot\), comment, 2026-11-24T09:10:00Z: https:\/\/github\.com\/o\/r\/pull\/7#c2\n/);
  stepsLast(none.out, /^Line-level review: due, as no automated reviewer has reviewed this PR/, "a deploy bot's comment alone isn't a reviewer");
  assert.match((await boardWith(['--site', 'audit', 'review', 'overlap', 'seven'], env)).err, /review overlap takes the PR's link, owner\/repo#n or its number, not "seven"/);
});

// A board on GitHub whose clone lacks PR o/r#7's base commit, so review overlap fetches it: git, first on the PATH, runs
// script at a fetch, then the real git. → the command's env
function fetching(name, script) {
  const dir = path.join(home, `fake-gh-${name}`);
  const bins = path.join(home, `${name}-bin`);
  const real = spawnSync('which', ['git'], { encoding: 'utf8' }).stdout.trim();
  write(path.join(bins, 'git'), `#!/bin/sh\ncase " $* " in *" fetch "*) ${script} ;; esac\nexec '${real}' "$@"\n`);
  fs.chmodSync(path.join(bins, 'git'), 0o755);
  writeAccounts(dir, { owner: 'token-owner' });
  const origin = path.join(home, `${name}-origin`);
  const clone = path.join(home, `${name}-clone`);
  fs.mkdirSync(origin, { recursive: true });
  sh(origin, 'init', '-q', '-b', 'main');
  sh(origin, 'commit', '-q', '--allow-empty', '-m', 'chore: start');
  sh(home, 'clone', '-q', origin, clone);
  fs.writeFileSync(path.join(origin, 'a.txt'), 'a\n');
  sh(origin, 'add', '.');
  sh(origin, 'commit', '-qm', 'chore: the PR branched here');
  const base = sh(origin, 'rev-parse', 'HEAD');
  fs.writeFileSync(path.join(origin, 'b.txt'), 'b\n');
  sh(origin, 'add', '.');
  sh(origin, 'commit', '-qm', 'feat: b (#41)');
  write(home + '/.claude/kickflip/manifest.json', { sites: { audit: { dir: site('audit'), github: 'o/r', owner: { repo: clone }, cmd: [process.execPath, bin('../server.mjs')] } } });
  write(site('audit', 'board.json'), { ...read(site('audit', 'board.json')), tickets: { source: 'github' } });
  write(site('audit', 'data', 'items.json'), { title: 'W', items: [{ id: 'T-2', title: 'feat: b', lane: 'done', ticket: '#41' }] });
  writePR(dir, 7, { ...prView(), title: 'Touch b', author: { login: 'quinn' } });
  writePRFiles(dir, 7, [{ filename: 'b.txt' }]);
  writeMergeBase(dir, 7, base);
  return { PATH: `${bins}:${fakeGh(dir)}:${process.env.PATH}` };
}

// [Every wait on a command is listed, and the list only shrinks](../docs/adr/2026-12-26-1040-every-wait-on-a-command-is-listed-and-the-list-only-shrinks.md)
test('a slow fetch of the base holds nothing else in the process, and its commits are then read', async () => {
  const [began, release] = ['began', 'release'].map((name) => path.join(home, `fetch-${name}`));
  // The fetch goes on only once this process has seen it begin, and gives up on a process it holds still.
  const env = fetching('slow', `touch '${began}'; n=0; while [ ! -e '${release}' ]; do n=$((n+1)); [ $n -gt 1200 ] && exit 9; sleep 0.05; done`);
  const seen = written(began).then(() => writeWhole(release, ''));
  const r = await boardWith(['--site', 'audit', 'review', 'overlap', '7'], env);
  await seen;
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /\n- landed since the PR branched \([0-9a-f]{7}\): audit\/T-2 \(o\/r#41\) "feat: b" changed b\.txt; /);
});

test("a fetch past its limit is stopped, and the answer says the landed tasks weren't checked, never that there is no overlap", async (t) => {
  const began = path.join(home, 'stuck-began');
  const { PATH } = fetching('stuck', `touch '${began}'; exec sleep 600`);
  const old = { PATH: process.env.PATH, HOME: process.env.HOME };
  t.after(() => { Object.assign(process.env, old); });
  Object.assign(process.env, { PATH, HOME: home });
  const cutoff = new AbortController();
  const fired = written(began).then(() => cutoff.abort());
  const { lines } = await reviewOverlap(site('audit'), '7', { fetchCutoff: () => cutoff.signal });
  await fired;
  assert.equal(lines[2], "- tasks landed since the PR branched weren't checked: fetching main from GitHub ran past its limit of 30 s. Run review overlap again before you write the review, and if it says this again, say in the review that they weren't checked. No active task's worktree changes its files");
  assert.ok(!lines.some((l) => l.startsWith('- no overlap')));
});

// [Auto Review comes out until it is designed again](../docs/adr/2026-12-25-1400-auto-review-comes-out-until-it-is-designed-again.md)
test("the printed steps hold a review the owner asked for: the draft and its question go on the task, nothing reaches GitHub, and the printed review post sends it after their answer", async () => {
  const dir = path.join(home, 'fake-gh-held');
  const env = { PATH: `${fakeGh(dir)}:${process.env.PATH}` };
  writeAccounts(dir, { owner: 'token-owner' });
  const repo = path.join(home, 'held-repo');
  fs.mkdirSync(repo, { recursive: true });
  sh(repo, 'init', '-q', '-b', 'main');
  sh(repo, 'commit', '-q', '--allow-empty', '-m', 'chore: start');
  write(home + '/.claude/kickflip/manifest.json', { sites: { orch: { dir: site('orch'), port: 1, local: true, github: 'o/r', owner: { repo }, cmd: [process.execPath, '/skill/board/server.mjs', site('orch')] } } });
  namesPR(dir, 7);
  writePR(dir, 7, { ...prView(), title: 'Touch things', author: { login: 'quinn' } });
  writePRFiles(dir, 7, [{ filename: 'z.txt' }]);
  writeMergeBase(dir, 7, sh(repo, 'rev-parse', 'HEAD'));
  const draft = 'It undoes the retry limit.';
  const files = { '<review.md>': path.join(home, 'review.md'), '<questions.json>': path.join(home, 'questions.json') };
  write(files['<review.md>'], `${draft}\n`);
  write(files['<questions.json>'], { id: 'post-7', topic: 'item:w/A1', question: 'Post this review?', options: [{ id: 'A', label: 'Post it', recommended: true }, { id: 'B', label: "Don't post it" }] });
  const cli = (...args) => boardWith(['--site', 'orch', ...args], env);
  // A printed command, its placeholders filled in.
  const typed = (command) => command.match(/"[^"]*"|\S+/g).map((w) => files[w] ?? { '<task>': 'w/A1', '"<the whole draft>"': draft }[w] ?? w);
  const written = () => tokens(dir).filter((c) => c.args[0] === 'api' && c.args.includes('-f')).map((c) => c.args[1]);

  const overlap = await cli('review', 'overlap', '7');
  assert.equal(overlap.code, 0, overlap.err);
  const steps = overlap.out.trimEnd().split('\n').at(-1);
  const [post, again] = steps.match(/review post [^,;]+/g);
  assert.equal(post, again);
  const [show] = steps.match(/thread <task> [^,;]+/);
  // With these two taken out, the steps name no other command but review overlap, run above.
  assert.deepEqual(steps.replaceAll(post, '').replace(show, '').match(/--\w+|\breview (?:record|overlap)\b/g), ['review overlap']);

  const held = await cli(...typed(show));
  assert.equal(held.code, 0, held.err);
  const shown = entries(site('orch', 'data', 'threads', 'w__A1.jsonl')).find((l) => l.text === draft);
  assert.match(JSON.stringify(shown), /https:\/\/github\.com\/o\/r\/pull\/7/);
  const [question] = read(site('orch', 'data', 'owner.json')).items;
  assert.deepEqual([question.id, question.topic, question.options.map((o) => o.label)], ['post-7', 'item:w/A1', ['Post it', "Don't post it"]]);
  assert.deepEqual(written(), [], 'nothing on GitHub before the answer');

  addEvents({ id: 'answer-post-7', ts: new Date().toISOString(), kind: 'owner-answer', data: { id: 'post-7', choice: 'A' } });
  const sent = await cli(...typed(post));
  assert.equal(sent.code, 0, sent.err);
  assert.deepEqual(written(), ['repos/o/r/pulls/7/reviews']);
});

test('review post refuses when a comment, a bot\'s sticky one edited in place included, came after --read-at', async () => {
  const dir = path.join(home, 'fake-gh-comment');
  const env = { PATH: `${fakeGh(dir)}:${process.env.PATH}` };
  writeAccounts(dir, { owner: 'token-owner' });
  write(home + '/.claude/kickflip/manifest.json', { sites: { orch: { dir: site('orch'), port: 1, github: 'o/r', cmd: [process.execPath, '/skill/board/server.mjs', site('orch')] } } });
  namesPR(dir, 437);
  write(path.join(home, 'review.md'), 'One point.\n');
  writeIssueComments(dir, 437, [{ user: { login: 'claude[bot]' }, created_at: '2026-11-05T08:00:00Z', updated_at: '2026-11-05T10:00:00Z', body: 'Review: …' }]);
  const cli = (...args) => boardWith(['--site', 'orch', ...args], env);
  assert.match((await cli('review', 'post', '437', '--task', 'w/A1', '--file', path.join(home, 'review.md'), '--read-at', '2026-11-05T09:00:00Z')).err,
    /PR #437 got a comment after 2026-11-05T09:00:00Z \(claude\[bot\] at 2026-11-05T10:00:00Z\); reread the PR/);
  assert.equal((await cli('review', 'post', '437', '--task', 'w/A1', '--file', path.join(home, 'review.md'), '--read-at', '2026-11-05T10:30:00Z')).code, 0);
});

// [One hub-wide record of our own posts](../docs/adr/2026-12-14-1406-one-hub-wide-record-of-our-own-posts.md)
test("review post goes through when the only newer comment is kickflip's own, and refuses for the owner's", async () => {
  const dir = path.join(home, 'fake-gh-ours');
  const env = { PATH: `${fakeGh(dir)}:${process.env.PATH}` };
  writeUser(dir, { login: 'owner' });
  write(home + '/.claude/kickflip/manifest.json', { sites: { orch: { dir: site('orch'), port: 1, github: 'o/r', cmd: [process.execPath, '/skill/board/server.mjs', site('orch')] } } });
  namesPR(dir, 438);
  write(path.join(home, 'review.md'), 'One point.\n');
  const said = (at, body) => ({ user: { login: 'owner' }, created_at: at, body });
  const ours = said('2026-11-05T10:00:00Z', 'On it.\n\n<!-- claude-bridge -->');
  const post = () => boardWith(['--site', 'orch', 'review', 'post', '438', '--task', 'w/A1', '--file', path.join(home, 'review.md'), '--read-at', '2026-11-05T09:00:00Z'], env);
  writeIssueComments(dir, 438, [ours, said('2026-11-05T10:10:00Z', 'Wait, hold this.')]);
  assert.match((await post()).err, /PR #438 got a comment after 2026-11-05T09:00:00Z \(owner at 2026-11-05T10:10:00Z\); reread the PR/);
  writeIssueComments(dir, 438, [ours]);
  const r = await post();
  assert.equal(r.code, 0, r.err);
});
