// docs/adr/2026-12-09-0341-visuals-are-visuals-again-and-publish-goes.md
// The visual page shell scrolls, and visual add refuses a page that doesn't. The page checks need a real headless
// Chrome, so they are skipped where none is installed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { sharedChrome } from '../shared/test-helpers.mjs';
import { boardWith, board, home, site, write } from './board-fixture.mjs';
import { checkVisualReads } from './render-check.mjs';
import { VISUAL_SHELL } from './agent-briefs.mjs';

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

const reads = (file) => checkVisualReads(site('orch'), file);

test('the visual shell reads to its end at 390px and 1280px, its stylesheets the board\'s own', { skip }, async () => {
  await onChrome(() => reads(VISUAL_SHELL));
});

// docs/adr/2026-12-21-0505-a-visual-draws-with-the-boards-live-stylesheets.md
test('a page is checked where the board will serve it: a file it leaves beside itself, or a stylesheet the board lacks, is refused', { skip }, async () => {
  write(path.join(home, 'shot.png'), 'not placed with the page');
  await onChrome(async () => {
    await assert.rejects(reads(page('beside.html', '<p>A shot</p><img src="shot.png">')), /at 390px: Failed to load resource[^]*shot\.png/);
    await assert.rejects(reads(page('gone.html', '<link rel="stylesheet" href="../../gone.css"><p>Words</p>')), /at 390px: Failed to load resource[^]*gone\.css/);
  });
});

test('a page that cannot scroll, one under an open modal dialog and one wider than a phone are each refused, naming the width', { skip }, async () => {
  await onChrome(async () => {
    await assert.rejects(reads(page('locked.html', `<style>html,body{overflow:hidden}</style>${TALL}`)),
      /locked\.html does not read to its end[^]*at 390px: it does not scroll to its end[^]*at 1280px: it does not scroll to its end/);
    await assert.rejects(reads(page('sheet.html', `${TALL}<dialog id="d">A sheet</dialog><script>d.showModal()</script>`)),
      /at 390px: a modal dialog is open over it/);
    await assert.rejects(reads(page('wide.html', '<div style="width:1200px">Wide</div>')), /at 390px: it runs \d+px wider than the screen/);
    await assert.rejects(reads(page('throws.html', `${TALL}<script>null.x</script>`)), /at 390px: TypeError/);
    await reads(page('fine.html', TALL));
  });
});

test('visual add places a page only once it reads to its end; artifact add, its old name, is the same command', { skip }, async () => {
  const add = (verb, file) => onChrome(() => boardWith(['--site', 'orch', verb, 'add', 'w/A1', '--file', file, '--title', 'The flow'], { KICKFLIP_RENDER_CHECK: 'on', KICKFLIP_RENDER_CHROME_PORT: chrome.port }));
  const refused = await add('visual', page('locked.html', `<style>html,body{overflow:hidden}</style>${TALL}`));
  assert.equal(refused.code, 1);
  assert.match(refused.err, /does not read to its end, so it is not placed/);
  assert.equal(fs.existsSync(site('orch', 'public', 'visuals', 'A1')), false, 'nothing is placed');
  assert.equal((await add('visual', page('fine.html', TALL))).out, 'visuals/A1/the-flow.html\n');
  assert.equal((await add('artifact', page('fine.html', TALL))).out, 'visuals/A1/the-flow-2.html\n');
});

const asHome = (t) => { const old = process.env.HOME; process.env.HOME = home; t.after(() => { process.env.HOME = old; }); };

test('--kind artifact, the old name, writes a visual brief', async (t) => {
  asHome(t);
  assert.equal((await board('--site', 'orch', 'item', 'set', 'w/A1', '--phase', 'discussing')).code, 0);
  const draft = path.join(home, 'brief.md');
  fs.writeFileSync(draft, 'Draw the land queue as a flow.');
  const r = await board('--site', 'orch', 'item', 'brief', 'w/A1', '--kind', 'artifact', '--file', draft);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /the board launches its visual agent from it/);
  const wave = JSON.parse(fs.readFileSync(path.join(home, '.claude', 'waves', 'w', 'wave.json'), 'utf8'));
  assert.deepEqual(wave.items.find((i) => i.id === 'A1').briefs.map((b) => b.kind), ['visual']);
});
