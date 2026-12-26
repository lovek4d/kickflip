// [Each hub keeps one reviewer list that boards pick from](../docs/adr/2026-12-17-1337-each-hub-keeps-one-reviewer-list-that-boards-pick-from.md)
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tempDir } from '../shared/temp-dir.mjs';

// boards.mjs reads HOME as it loads, so it is set before the routes are imported.
const home = tempDir('reviewer-routes-');
process.env.HOME = home;
const { changeReviewers: change, reviewersView, searchSlack, searchGitHub, nearbyLogins } = await import('./reviewer-routes.mjs');
// Every typed login exists, in the spelling typed, unless a test says otherwise.
const changeReviewers = (body, exists = async (login) => login) => change(body, undefined, exists);
const { slackArgs, peoplePrompt, PEOPLE } = await import('./slack-connector.mjs');
const { pickedReviewers } = await import('../shared/reviewer-list.mjs');

const kf = (...p) => path.join(home, '.claude', 'kickflip', ...p);
const write = (file, value) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(value)); };
const read = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const site = (route) => kf('sites', route);
const entry = (route) => ({ dir: site(route), port: 1, cmd: [process.execPath, '/x/board/server.mjs', site(route)] });
const picks = (route) => read(path.join(site(route), 'board.json')).reviewer_picks;
const named = (name) => reviewersView().reviewers.find((r) => r.name === name);

beforeEach(() => {
  fs.rmSync(path.join(home, '.claude'), { recursive: true, force: true });
  write(kf('manifest.json'), { sites: { orch: entry('orch'), shop: entry('shop') }, closed: { old: { title: 'Old', site: entry('old') } } });
  write(path.join(site('orch'), 'board.json'), { title: 'Orch', items: 'waves', reviewer_picks: [] });
  write(path.join(site('shop'), 'board.json'), { title: 'Shop', items: 'data/items.json' });
  write(path.join(site('old'), 'board.json'), { title: 'Old', items: 'data/items.json', reviewer_picks: [] });
});

test('add needs a name and a Slack member or a GitHub login, and a name no other reviewer has', async () => {
  const added = await changeReviewers({ add: { name: ' Ann ', slack_user: 'U1', github: '' } });
  assert.deepEqual(added.reviewers.map(({ id, ...r }) => r), [{ name: 'Ann', slack_user: 'U1', github: '', boards: [], cards: [] }]);
  assert.deepEqual((await changeReviewers({ add: { name: 'Bob', github: 'bob-gh' } })).reviewers.map((r) => r.name), ['Ann', 'Bob']);
  for (const [add, error] of [
    [{ name: 'Cy' }, 'Cy needs a Slack member ID or a GitHub login'],
    [{ name: 'ann', slack_user: 'U9' }, "the hub's reviewers already have ann"],
    [{ name: '', slack_user: 'U9' }, 'name must be a name of 1 to 40 characters on one line'],
    [{ name: 'Dee', slack_user: 'dee' }, 'slack_user must be a Slack member ID starting with U or W'],
  ]) assert.deepEqual(await changeReviewers({ add }), { status: 400, error });
  assert.deepEqual(await changeReviewers({}), { status: 400, error: 'Send add, edit or remove.' });
});

test('removing a reviewer no board picks needs no confirm; one boards pick asks, naming them, then leaves every board', async () => {
  const { reviewers } = await changeReviewers({ add: { name: 'Ann', slack_user: 'U1' } });
  const ann = reviewers[0].id;
  const { id: bob } = (await changeReviewers({ add: { name: 'Bob', slack_user: 'U2' } })).reviewers[1];
  write(path.join(site('orch'), 'board.json'), { title: 'Orch', items: 'waves', reviewer_picks: [ann, bob] });
  write(path.join(site('old'), 'board.json'), { title: 'Old', items: 'data/items.json', reviewer_picks: [ann] });
  assert.deepEqual(named('Ann').boards, ['Orch', 'Old (closed)']);

  assert.deepEqual(await changeReviewers({ remove: ann }), { status: 409, boards: ['Orch', 'Old (closed)'], cards: [],
    error: 'Ann is a reviewer on Orch, Old (closed): confirm to remove them from those boards too.' });
  assert.deepEqual([picks('orch'), picks('old')], [[ann, bob], [ann]]);
  const removed = await changeReviewers({ remove: ann, confirmed: true });
  assert.deepEqual(removed.reviewers.map((r) => [r.name, r.boards]), [['Bob', ['Orch']]]);
  assert.deepEqual([picks('orch'), picks('old')], [[bob], []]);

  const { id: cy } = (await changeReviewers({ add: { name: 'Cy', github: 'cy' } })).reviewers[1];
  assert.deepEqual((await changeReviewers({ remove: cy })).reviewers.map((r) => r.name), ['Bob']);
});

// [A card adds extra reviewers from the hub's list](../docs/adr/2026-12-18-1245-a-card-adds-extra-reviewers-from-the-hubs-list.md)
// docs/adr/2026-12-26-1900-every-form-keeps-what-you-typed.md
test("a removed reviewer's unsaved edit goes with them, and the other forms' drafts stay", async () => {
  const { reviewers: [{ id }] } = await changeReviewers({ add: { name: 'Ann', slack_user: 'U1' } });
  const draft = { text: '', files: [], fields: { name: 'Ann Lee' }, times: {}, at: '2026-12-26T19:00:00.000Z' };
  write(kf('data', 'drafts.json'), { drafts: { [`form:reviewer:${id}`]: draft, 'form:reviewer:new': draft } });
  await changeReviewers({ remove: id });
  assert.deepEqual(Object.keys(read(kf('data', 'drafts.json')).drafts), ['form:reviewer:new']);
});

test('removing a reviewer added to cards asks, naming each, then clears them from every card with a line; a rename reaches their Slack records', async () => {
  const ann = (await changeReviewers({ add: { name: 'Ann', slack_user: 'U1' } })).reviewers[0].id;
  const bob = (await changeReviewers({ add: { name: 'Bob', slack_user: 'U2' } })).reviewers[1].id;
  const items = (route) => path.join(site(route), 'data', 'items.json');
  write(items('shop'), { items: [{ id: 'S1', title: 'Sell it', extra_reviewers: [ann, bob] }, { id: 'S2', title: 'Ship it' }] });
  write(items('old'), { items: [{ id: 'O1', title: 'Old one', extra_reviewers: [ann] }] });
  const cards = ['Shop: Sell it', 'Old (closed): Old one'];
  assert.deepEqual([named('Ann').boards, named('Ann').cards], [[], cards]);

  write(path.join(site('shop'), 'data', 'pr-slack.json'), { 'o/r#7': { links: { Ann: { ts: '1.1' } }, replies: [] } });
  await changeReviewers({ edit: { id: ann, name: 'Ann Lee', slack_user: 'U1' } });
  assert.deepEqual(Object.keys(read(path.join(site('shop'), 'data', 'pr-slack.json'))['o/r#7'].links), ['Ann Lee']);

  assert.deepEqual(await changeReviewers({ remove: ann }), { status: 409, boards: [], cards,
    error: 'Ann Lee is a reviewer on Shop: Sell it, Old (closed): Old one: confirm to remove them from each of those too.' });
  assert.deepEqual(read(items('shop')).items[0].extra_reviewers, [ann, bob]);
  assert.deepEqual((await changeReviewers({ remove: ann, confirmed: true })).reviewers.map((r) => [r.name, r.cards]), [['Bob', ['Shop: Sell it']]]);
  assert.deepEqual([read(items('shop')).items[0].extra_reviewers, 'extra_reviewers' in read(items('old')).items[0]], [[bob], false]);
  const line = JSON.parse(fs.readFileSync(path.join(site('shop'), 'data', 'threads', 'items__S1.jsonl'), 'utf8').trim());
  assert.deepEqual([line.who, line.text], ['love', 'Removed reviewer Ann Lee']);
});

test('an edit in place carries to every board that picks the reviewer, its Slack records moving to the new name', async () => {
  const { reviewers } = await changeReviewers({ add: { name: 'Ann', slack_user: 'U1', github: 'ann' } });
  const ann = reviewers[0].id;
  write(path.join(site('orch'), 'board.json'), { title: 'Orch', items: 'waves', reviewer_picks: [ann] });
  write(path.join(site('orch'), 'data', 'pr-slack.json'), { 'o/r#7': { links: { Ann: { channel: 'D1', ts: '1.1' } }, replies: [{ id: 'c1', text: 'x', to: { Ann: { ts: '1.2' } } }] } });
  write(path.join(site('orch'), 'data', 'review-digests.json'), { digests: [{ date: '2026-11-02', reviewer: 'Ann', channel: 'D1', ts: '2.1', replies: [] }] });

  const edited = await changeReviewers({ edit: { id: ann, name: 'Ann Lee', slack_user: 'U7', github: 'ann-lee' } });
  assert.deepEqual(edited.reviewers, [{ id: ann, name: 'Ann Lee', slack_user: 'U7', github: 'ann-lee', boards: ['Orch'], cards: [] }]);
  const cfg = read(path.join(site('orch'), 'board.json'));
  assert.deepEqual(pickedReviewers(cfg), [{ id: ann, name: 'Ann Lee', slack_user: 'U7', dm: '', github: 'ann-lee' }]);
  const prSlack = read(path.join(site('orch'), 'data', 'pr-slack.json'))['o/r#7'];
  assert.deepEqual([Object.keys(prSlack.links), Object.keys(prSlack.replies[0].to)], [['Ann Lee'], ['Ann Lee']]);
  assert.equal(read(path.join(site('orch'), 'data', 'review-digests.json')).digests[0].reviewer, 'Ann Lee');
  assert.deepEqual(await changeReviewers({ edit: { id: ann, slack_user: '', github: '' } }), { status: 400, error: 'Ann Lee needs a Slack member ID or a GitHub login' });
  assert.deepEqual(await changeReviewers({ edit: { id: 'rnope', name: 'X' } }), { status: 400, error: 'the hub has no reviewer rnope' });
});

function fakeClaude(answer) {
  const bin = path.join(tempDir('reviewer-search-'), 'claude');
  fs.writeFileSync(bin, `#!/bin/sh\ncat <<'EOF'\n${JSON.stringify(answer)}\nEOF\n`, { mode: 0o755 });
  return bin;
}

test("the Slack name search answers the connector's members, and a picked member fills the reviewer added", async (t) => {
  write(kf('slack.json'), { on: true });
  const was = process.env.KICKFLIP_CLAUDE;
  t.after(() => { if (was === undefined) delete process.env.KICKFLIP_CLAUDE; else process.env.KICKFLIP_CLAUDE = was; });
  process.env.KICKFLIP_CLAUDE = fakeClaude({ is_error: false, structured_output: { members: [{ id: 'U5', name: 'Grace Hopper', handle: 'grace' }, { id: 'not-an-id', name: 'Bot' }] } });
  const found = await searchSlack(' grace ');
  assert.deepEqual(found, { members: [{ id: 'U5', name: 'Grace Hopper', handle: 'grace' }] });
  const [grace] = found.members;
  const added = await changeReviewers({ add: { name: grace.name, slack_user: grace.id, github: '' } });
  assert.deepEqual(added.reviewers.map(({ id, ...r }) => r), [{ name: 'Grace Hopper', slack_user: 'U5', github: '', boards: [], cards: [] }]);

  process.env.KICKFLIP_CLAUDE = fakeClaude({ is_error: false, structured_output: { members: [], unreachable: 'refused' } });
  assert.deepEqual(await searchSlack('grace'), { members: [], unreachable: 'Slack connector refused' });
  process.env.KICKFLIP_CLAUDE = fakeClaude({ is_error: true, result: 'Not logged in' });
  assert.deepEqual(await searchSlack('grace'), { status: 502, error: 'Slack search failed: Not logged in' });
  assert.deepEqual(await searchSlack('  '), { status: 400, error: 'Type a name to search for.' });
});

test("the connector's people call asks for the name and answers in the people schema", async () => {
  const args = slackArgs(peoplePrompt('Grace'), PEOPLE);
  assert.match(args.join(' '), /"members"/);
  assert.ok(peoplePrompt('Grace "G" Hopper').includes(JSON.stringify('Grace "G" Hopper')));
});

test('GitHub search lists nearby people above GitHub search results, each login once', async () => {
  const nearby = async (repos) => { assert.deepEqual(repos, ['o/r']); return ['grace-team', 'zed', 'Grace-Lee']; };
  const search = async (name) => { assert.equal(name, 'grace'); return ['grace', 'GRACE-team', 'gracehopper']; };
  assert.deepEqual(await searchGitHub(' grace ', { repos: ['o/r'], nearby, search }), { people: [
    { login: 'grace-team', nearby: true }, { login: 'Grace-Lee', nearby: true },
    { login: 'grace', nearby: false }, { login: 'gracehopper', nearby: false },
  ] });
  assert.deepEqual(await searchGitHub('  ', { repos: [], nearby, search }), { status: 400, error: 'Type a name to search for.' });
});

test('GitHub search keeps the nearby people when its own user search fails', async () => {
  const found = await searchGitHub('ann', { repos: [], nearby: async () => ['ann'], search: async () => { throw new Error('rate limited'); } });
  assert.deepEqual(found, { people: [{ login: 'ann', nearby: true }], error: 'GitHub search failed: rate limited' });
});

test("nearby people are each owner's members then every repo's collaborators, skipping what GitHub won't list", async () => {
  const members = async (owner) => { if (owner === 'user') throw new Error('Not Found'); return ['Ann', 'bob']; };
  const collabs = async (repo) => (repo === 'o/r' ? ['bob', 'cy'] : ['ANN', 'di']);
  assert.deepEqual(await nearbyLogins(['o/r', 'user/x', 'o/s'], { members, collabs }), ['Ann', 'bob', 'cy', 'di']);
});

test('a typed GitHub login is confirmed before it is saved, and saved in its own spelling', async () => {
  const exists = async (login) => (login === 'ghost' ? null : 'Ann');
  assert.deepEqual(await changeReviewers({ add: { name: 'Ann', github: 'ghost' } }, exists), { status: 400, error: 'GitHub has no user ghost.' });
  assert.deepEqual(reviewersView().reviewers, []);
  const added = await changeReviewers({ add: { name: 'Ann', github: 'ann' } }, exists);
  assert.equal(added.reviewers[0].github, 'Ann');
  const [{ id }] = added.reviewers;
  assert.deepEqual(await changeReviewers({ edit: { id, github: 'ghost' } }, exists), { status: 400, error: 'GitHub has no user ghost.' });
  // An unchanged login is not asked about again.
  assert.equal((await changeReviewers({ edit: { id, name: 'Ann Lee', github: 'Ann' } }, async () => assert.fail('asked'))).reviewers[0].name, 'Ann Lee');
});
