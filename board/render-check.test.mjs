// docs/adr/2026-11-07-0900-a-prototype-question-publishes-only-when-every-take-renders.md
// Needs a real headless Chrome, so it is skipped where none is installed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { ChromeStartError, startChrome } from '../shared/chrome.mjs';
import { chromeInstalled, sharedChrome } from '../shared/test-helpers.mjs';
import { boardWith, home, site, write, read, run, question, designPath, recordPrototype } from './board-fixture.mjs';
import { tempDir } from '../shared/temp-dir.mjs';

const optionPath = (topic, key) => path.join(path.dirname(designPath(topic)), `${key}.js`);
// A prototype recorded before a prototype's options were one file: a file per option.
const recordOptions = async (options, more = []) => {
  await recordPrototype('site', options, false, more);
  const file = site('orch', 'data', 'prototypes.json');
  write(file, { prototypes: read(file).prototypes.map(({ design, ...record }) => record) });
};

const skip = !chromeInstalled && 'no Chrome';
// One Chrome for the file; each check opens a tab in it. The tests of a Chrome that fails to start launch their own.
const chrome = sharedChrome();
const checkEnv = (env = {}) => ({ KICKFLIP_RENDER_CHECK: 'on', ...(skip ? {} : { KICKFLIP_RENDER_CHROME_PORT: chrome.port }), ...env });
const add = async (options, env = {}) => {
  write(path.join(home, 'q.json'), question('q1', { url: 'prototype-site.html?q=q1', options: options.map((id) => ({ id, label: `Option ${id}` })) }));
  return await boardWith(['question', 'add', '--site', 'orch', '--file', path.join(home, 'q.json')], checkEnv(env));
};

test('a Chrome that fails to start once is launched again in a fresh profile', async () => {
  const dir = tempDir('launch-test-');
  const dirs = [];
  const started = { port: '1', stop() {} };
  const once = async (d) => {
    dirs.push(d);
    if (dirs.length === 1) { fs.writeFileSync(path.join(d, 'stale'), 'x'); throw new ChromeStartError('could not start Chrome'); }
    assert.deepEqual(fs.readdirSync(d), [], 'the retry profile is empty');
    return started;
  };
  try { assert.equal(await startChrome(dir, [], once), started); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  assert.equal(dirs.length, 2);
});

test('a Chrome that fails to start twice is refused as a ChromeStartError, which the check names, not a raw TypeError', async () => {
  const dir = tempDir('launch-test-');
  let launches = 0;
  const never = async () => { launches++; throw new ChromeStartError('could not start Chrome'); };
  try { await assert.rejects(startChrome(dir, [], never), ChromeStartError); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  assert.equal(launches, 2);
});

// #353's round-1 options drew the board's real threads, which the prototype page did not load.
const THREADS = `export function render(stage, kit) { stage.innerHTML = BoardUI.threadMessages([{ ts: new Date().toISOString(), who: 'claude', kind: 'status', text: 'Reading' }], {}); }`;

test('a prototype question publishes when every option renders, threads included', { skip }, async () => {
  await recordOptions(['A:Plain', 'B:Threads'], ['--board-scripts']);
  write(optionPath('site', 'A'), 'export function render(stage, kit) { stage.innerHTML = `<p>${kit.esc("hello")}</p>`; }');
  write(optionPath('site', 'B'), THREADS);
  const r = await add(['A', 'B']);
  assert.equal(r.code, 0, r.err);
  assert.equal(read(site('orch', 'data', 'owner.json')).items.length, 1);
});

test('a prototype question is refused, naming each option that throws, logs an error or draws nothing', { skip }, async () => {
  await recordOptions(['A:Fine', 'B:Throws', 'C:Logs', 'D:Empty', 'E:Rejects']);
  write(optionPath('site', 'A'), 'export function render(stage) { stage.innerHTML = "<p>ok</p>"; }');
  write(optionPath('site', 'B'), 'export function render() { null.missing; }');
  write(optionPath('site', 'C'), 'export function render(stage) { stage.innerHTML = "<p>ok</p>"; console.error("late boom"); }');
  write(optionPath('site', 'D'), 'export function render() {}');
  write(optionPath('site', 'E'), 'export async function render(stage) { stage.innerHTML = "<p>ok</p>"; Promise.reject(new Error("unhandled boom")); }');
  const r = await add(['A', 'B', 'C', 'D', 'E']);
  assert.equal(r.code, 1);
  for (const want of ['option B at 390px: ', 'option B at 1280px: ', 'option C at 390px: console error: late boom', 'option D at 1280px: renders an empty stage', 'option E at 390px: ']) {
    assert.ok(r.err.includes(want), `${want} in ${r.err}`);
  }
  assert.ok(!/option A /.test(r.err), r.err);
  assert.equal(fs.existsSync(site('orch', 'data', 'owner.json')) ? read(site('orch', 'data', 'owner.json')).items.length : 0, 0);
});

// docs/adr/2026-11-18-0523-previews-run-in-a-sandboxed-opaque-origin.md
test("the check loads each option in the sandboxed stage, so an option that reads the board's storage is refused", { skip }, async () => {
  await recordOptions(['A:Opaque', 'B:Storage']);
  write(optionPath('site', 'A'), 'export function render(stage) { if (self.origin !== "null") throw new Error("on the board origin"); stage.innerHTML = "<p>opaque</p>"; }');
  write(optionPath('site', 'B'), 'export function render(stage) { stage.innerHTML = `<p>${localStorage.getItem("qdraft:x")}</p>`; }');
  const r = await add(['A', 'B']);
  assert.equal(r.code, 1);
  assert.match(r.err, /option B at 390px: .*localStorage/);
  assert.ok(!/option A /.test(r.err), r.err);
});

// docs/adr/2026-12-26-0215-a-prototype-opens-full-screen-from-its-pill.md
test('an option that breaks only full screen is refused, saying so', { skip }, async () => {
  await recordOptions(['A:Fine', 'B:Framed']);
  write(optionPath('site', 'A'), 'export function render(stage) { stage.innerHTML = "<p>ok</p>"; }');
  write(optionPath('site', 'B'), 'export function render(stage) { if (parent === window && getComputedStyle(stage).transform === "none") throw new Error("not framed"); stage.innerHTML = "<p>ok</p>"; }');
  const r = await add(['A', 'B']);
  assert.equal(r.code, 1);
  for (const width of [390, 1280]) assert.match(r.err, new RegExp(`option B full screen at ${width}px: .*not framed`));
  assert.ok(!/option A |option B at/.test(r.err), r.err);
});

// docs/adr/2026-11-12-0300-a-prototype-stage-shows-what-the-board-hides-by-width.md
// T-90's round 3 drew inside a box the board's CSS hid from 900px, so it was blank on a desktop.
test("on a stage with the board's look an option whose box is hidden at one width is refused naming its class; the stage shows the key hint and the board pane at both", { skip }, async () => {
  await recordOptions(['A:Hint', 'B:Pane', 'C:Hidden'], ['--board-scripts']);
  write(optionPath('site', 'A'), 'export function render(stage) { stage.innerHTML = `<p><span class="key-hint">⌘K</span></p>`; }');
  write(optionPath('site', 'B'), 'export function render(stage) { stage.innerHTML = `<aside class="board-pane"><p>pane</p></aside>`; }');
  write(optionPath('site', 'C'), 'export function render(stage) { stage.innerHTML = `<style>@media (min-width: 900px) { .gone { display: none; } }</style><p class="gone">x</p><p class="kept">y</p>`; }');
  const r = await add(['A', 'B', 'C']);
  assert.equal(r.code, 1);
  assert.ok(r.err.includes('option C: .gone is hidden at 1280px and shown at 390px'), r.err);
  assert.ok(!/option [AB]/.test(r.err), r.err);
  assert.ok(!r.err.includes('.kept'), r.err);
});

// docs/adr/2026-12-31-2340-a-prototypes-options-are-one-page.md
test('the one page of the options is switched through each and back: lost words, an error or an empty stage refuses it, and words the page keeps itself in a part it swaps do not', { skip }, async () => {
  await recordPrototype('site', ['A:List', 'B:Tiles', 'C:Bare'], false);
  const page = (onOption) => write(designPath('site'), `export function render(stage, kit) {
    stage.innerHTML = '<input aria-label="Find"><div id="part"></div>';
    const part = stage.querySelector('#part');
    let words = '';
    part.addEventListener('input', (e) => { words = e.target.value; });
    let last = null;
    kit.onOption((key) => { ${onOption}; last = key; });
  }`);
  const ask = async () => { const r = await add(['A', 'B', 'C']); return [r.code, r.err]; };

  page(`stage.innerHTML = '<input aria-label="Find"><p>' + key + '</p>'`);
  const [code, lost] = await ask();
  assert.equal(code, 1);
  assert.match(lost, /fix its file and ask again/);
  for (const step of ['A to B', 'B to C', 'C to B', 'B to A']) assert.ok(lost.includes(`option ${step} at 390px: input "Find" loses what was typed in it`), lost);

  page(`if (last === 'C') throw new Error('no way back'); part.textContent = key`);
  const [, broken] = await ask();
  assert.match(broken, /option C to B at 1280px: console error: .*no way back/);
  assert.ok(!/option A to B|loses/.test(broken), broken);

  page(`stage.style.display = last && key === 'B' ? 'none' : ''`);
  assert.match((await ask())[1], /option A to B at 390px: leaves an empty stage/);

  // B has no note, and A's and C's is a new element at each switch.
  page(`part.innerHTML = key === 'B' ? '<p>Tiles</p>' : '<textarea name="note"></textarea>'; if (key !== 'B') part.firstElementChild.value = words`);
  assert.deepEqual(await ask(), [0, '']);
});

// docs/adr/2026-12-31-1030-a-prototypes-kit-draws-none-of-kickflips-screens.md
// docs/adr/2026-12-31-1840-a-new-prototype-starts-as-a-plain-page.md
test("a prototype from before still draws the old kit's screens, in their own styles, and a new one is a plain page: another app's .row keeps its layout, and it may hide its sidebar on a phone", { skip }, async () => {
  const drawn = (html, check) => `export function render(stage, kit) { stage.innerHTML = ${html}; if (!(${check})) throw new Error('drawn wrong'); }`;
  await recordOptions(['A:Screens', 'B:Hub']);
  write(optionPath('site', 'A'), drawn('kit.sidebar() + kit.cards() + kit.sheet("<p>Body</p>", { title: "New" })', 'getComputedStyle(stage.querySelector(".kit-sidebar")).position === "relative"'));
  write(optionPath('site', 'B'), drawn('kit.hub()', 'getComputedStyle(stage).paddingLeft === "0px"'));
  const refused = await add(['A', 'B']);
  assert.equal(refused.code, 1);
  assert.match(refused.err, /option A at 390px: .*kit\.sidebar is not a function/);
  const file = site('orch', 'data', 'prototypes.json');
  const { prototypes: [{ scripts, ...before }] } = read(file);
  assert.equal(scripts, 'none');
  write(file, { prototypes: [before] });
  const r = await add(['A', 'B']);
  assert.equal(r.code, 0, r.err);

  await recordPrototype('new', ['A:Plain'], false);
  const app = '`<style>.row { padding: 4px; } .nav { width: 200px; } @media (max-width: 599px) { .nav { display: none; } }</style><nav class="nav">Lifts</nav><div class="row"><b>Squat</b><div class="tags">Paused</div></div>`';
  const LOOK = 'typeof BoardUI === "undefined" && typeof HubUI === "undefined" && !getComputedStyle(stage).getPropertyValue("--panel")';
  const ROW = 'getComputedStyle(stage.querySelector(".row")).display === "block" && stage.querySelector(".tags").getBoundingClientRect().top >= stage.querySelector("b").getBoundingClientRect().bottom - 1';
  write(designPath('new'), `export function render(stage) { stage.innerHTML = ${app}; if (!(${LOOK} && ${ROW})) console.error('drawn wrong'); }`);
  write(path.join(home, 'q.json'), question('q2', { url: 'prototype-new.html?q=q2', options: [{ id: 'A', label: 'Plain' }] }));
  const ask = () => boardWith(['question', 'add', '--site', 'orch', '--file', path.join(home, 'q.json')], checkEnv());
  // Marked as one recorded before plain stages, it has the board's styles, whose .row is a flex line, and is checked.
  const recorded = read(file);
  const marked = (styles) => write(file, { prototypes: recorded.prototypes.map((p) => (p.topic === 'new' ? { ...p, styles } : p)) });
  marked('board');
  const styled = await ask();
  assert.equal(styled.code, 1);
  assert.match(styled.err, /option A at 1280px: .*drawn wrong/);
  assert.match(styled.err, /\.nav is hidden at 390px and shown at 1280px/);
  marked(undefined);
  const plain = await ask();
  assert.equal(plain.code, 0, plain.err);
});
