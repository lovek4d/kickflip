// docs/adr/2026-12-05-0243-an-artifact-is-checked-to-scroll-and-publishes-as-a-claude-artifact.md
// The artifact page shell scrolls, artifact add refuses a page that doesn't, and Publish puts a placed page up as a
// private Claude artifact, the same one again on a republish. The page checks need a real headless Chrome, so they are
// skipped where none is installed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { sharedChrome } from '../shared/test-helpers.mjs';
import { boardWith, board, home, site, lines } from './board-fixture.mjs';
import { checkArtifactReads } from './render-check.mjs';
import { ARTIFACT_SHELL } from './headless.mjs';
import { publishArtifact } from './artifact-publish.mjs';

const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const skip = !fs.existsSync(CHROME) && 'no Chrome';
const chrome = sharedChrome();
const onChrome = async (fn) => {
  process.env.KICKFLIP_RENDER_CHROME_PORT = chrome.port;
  try { return await fn(); } finally { delete process.env.KICKFLIP_RENDER_CHROME_PORT; }
};
const page = (name, html) => {
  const file = path.join(home, name);
  fs.writeFileSync(file, `<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"><title>${name}</title></head><body>${html}</body></html>`);
  return file;
};
const TALL = '<div style="height:3000px">A tall page</div>';

test('the artifact shell reads to its end at 390px and 1280px', { skip }, async () => {
  await onChrome(() => checkArtifactReads(ARTIFACT_SHELL));
});

test('a page that cannot scroll, one under an open modal dialog and one wider than a phone are each refused, naming the width', { skip }, async () => {
  await onChrome(async () => {
    await assert.rejects(checkArtifactReads(page('locked.html', `<style>html,body{overflow:hidden}</style>${TALL}`)),
      /locked\.html does not read to its end[^]*at 390px: it does not scroll to its end[^]*at 1280px: it does not scroll to its end/);
    await assert.rejects(checkArtifactReads(page('sheet.html', `${TALL}<dialog id="d">A sheet</dialog><script>d.showModal()</script>`)),
      /at 390px: a modal dialog is open over it/);
    await assert.rejects(checkArtifactReads(page('wide.html', '<div style="width:1200px">Wide</div>')), /at 390px: it runs \d+px wider than the screen/);
    await assert.rejects(checkArtifactReads(page('throws.html', `${TALL}<script>null.x</script>`)), /at 390px: TypeError/);
    await checkArtifactReads(page('fine.html', TALL));
  });
});

test('artifact add places a page only once it reads to its end; visual add is the same command', { skip }, async () => {
  const add = (verb, file) => onChrome(() => boardWith(['--site', 'orch', verb, 'add', 'w/A1', '--file', file, '--title', 'The flow'], { KICKFLIP_RENDER_CHECK: 'on', KICKFLIP_RENDER_CHROME_PORT: chrome.port }));
  const refused = await add('artifact', page('locked.html', `<style>html,body{overflow:hidden}</style>${TALL}`));
  assert.equal(refused.code, 1);
  assert.match(refused.err, /does not read to its end, so it is not placed/);
  assert.equal(fs.existsSync(site('orch', 'public', 'visuals', 'A1')), false, 'nothing is placed');
  assert.equal((await add('artifact', page('fine.html', TALL))).out, 'visuals/A1/the-flow.html\n');
  assert.equal((await add('visual', page('fine.html', TALL))).out, 'visuals/A1/the-flow-2.html\n');
});

// The board's own claude -p run, faked: it records each publish and answers as the publish tool does.
function fakeRun(answers) {
  const calls = [];
  return { calls, run: async (job) => { calls.push(job); const a = answers.shift(); if (a instanceof Error) throw a; return a; } };
}
const asHome = (t) => { const old = process.env.HOME; process.env.HOME = home; t.after(() => { process.env.HOME = old; }); };
const hubLines = (key = 'w/A1') => lines(site('orch', 'data', 'threads', `${key.replace('/', '__')}.jsonl`)).filter((l) => l.kind === 'hub' && /^artifact-/.test(l.line));

test('Publish puts a placed artifact up as a Claude artifact and links it in the thread; a republish updates the same one', async (t) => {
  asHome(t);
  fs.writeFileSync(path.join(home, 'p.html'), '<!doctype html><title>Flow</title><p>Flow</p>');
  assert.equal((await board('--site', 'orch', 'artifact', 'add', 'w/A1', '--file', path.join(home, 'p.html'), '--title', 'The flow')).code, 0);
  const fake = fakeRun([{ slug: 'ab12cd34', url: 'https://claude.ai/artifact/ab12cd34' }, { slug: 'ab12cd34', url: 'https://claude.ai/artifact/ab12cd34' }]);
  const at = site('orch');
  await (await publishArtifact(at, 'w/A1', 'visuals/A1/the-flow.html', { run: fake.run })).done;
  assert.deepEqual(fake.calls.map(({ file, title, slug }) => [file, title, slug]), [[path.join(at, 'public', 'visuals', 'A1', 'the-flow.html'), 'The flow', undefined]]);
  assert.deepEqual(hubLines().map((l) => [l.line, l.text, l.link]), [
    ['artifact-publishing', 'Publishing as a Claude artifact: The flow', undefined],
    ['artifact-published', 'Published as a Claude artifact: The flow', 'https://claude.ai/artifact/ab12cd34'],
  ]);
  await (await publishArtifact(at, 'w/A1', 'visuals/A1/the-flow.html', { run: fake.run })).done;
  assert.equal(fake.calls[1].slug, 'ab12cd34', 'a republish names the artifact it updates');
  assert.deepEqual(hubLines().at(-1).text, 'Republished as a Claude artifact: The flow');
});

test("Publish refuses a page that isn't the card's placed artifact, and one already publishing; a failed run is a red line with its reason", async (t) => {
  asHome(t);
  fs.writeFileSync(path.join(home, 'p.html'), '<!doctype html><title>Flow</title><p>Flow</p>');
  await board('--site', 'orch', 'artifact', 'add', 'w/A1', '--file', path.join(home, 'p.html'), '--title', 'The flow');
  const at = site('orch');
  await assert.rejects(publishArtifact(at, 'w/A1', 'visuals/A1/nope.html', { run: async () => ({}) }), /no artifact at visuals\/A1\/nope\.html/);
  await assert.rejects(publishArtifact(at, 'w/A1', '../secrets.html', { run: async () => ({}) }), /not an artifact page/);
  await assert.rejects(publishArtifact(at, 'w/A2', 'visuals/A1/the-flow.html', { run: async () => ({}) }), /not w\/A2's/);
  let finish;
  const held = await publishArtifact(at, 'w/A1', 'visuals/A1/the-flow.html', { run: () => new Promise((resolve) => { finish = resolve; }) });
  await assert.rejects(publishArtifact(at, 'w/A1', 'visuals/A1/the-flow.html', { run: async () => ({}) }), /already publishing/);
  finish({ slug: 's1', url: 'https://claude.ai/artifact/s1' });
  await held.done;
  await (await publishArtifact(at, 'w/A1', 'visuals/A1/the-flow.html', { run: fakeRun([new Error('the artifacts tool is off for this login')]).run })).done;
  const failed = hubLines().at(-1);
  assert.deepEqual([failed.line, failed.text], ['artifact-publish-failed', "Couldn't publish the artifact: the artifacts tool is off for this login"]);
});

test('--kind artifact is the brief kind the board stores as visual', async (t) => {
  asHome(t);
  const draft = path.join(home, 'brief.md');
  fs.writeFileSync(draft, 'Draw the land queue as a flow.');
  const r = await board('--site', 'orch', 'item', 'brief', 'w/A1', '--kind', 'artifact', '--file', draft);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /the board launches its artifact agent from it/);
  const wave = JSON.parse(fs.readFileSync(path.join(home, '.claude', 'waves', 'w', 'wave.json'), 'utf8'));
  assert.deepEqual(wave.items.find((i) => i.id === 'A1').briefs.map((b) => b.kind), ['visual']);
});
