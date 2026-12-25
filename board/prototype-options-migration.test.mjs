// [A prototype has options, versions and rounds](../docs/adr/2026-12-25-0540-a-prototype-has-options-versions-and-rounds.md)
// The prototypes made before their designs were called options: their records and what their files call on the board.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { site, write, read, board, onHome } from './board-fixture.mjs';
import { MIGRATIONS, runMigrations } from './migrations.mjs';
import { readPrototypes } from './prototypes.mjs';

const list = MIGRATIONS.filter((m) => m.id === 'prototype-options');
const records = () => site('orch', 'data', 'prototypes.json');
const file = (...parts) => site('orch', 'public', 'prototypes', ...parts);
const text = (...parts) => fs.readFileSync(file(...parts), 'utf8');

test("each record's takes become its options, and the prototype lists, shows and is asked about as before", async (t) => {
  onHome(t);
  const designs = [{ key: 'A', label: 'Light' }, { key: 'B', label: 'Dark' }];
  const moon = { id: 'moon', topic: 'moon', title: 'Moon', card: 'w/A1', at: '2026-12-20T10:00:00.000Z' };
  const made = { id: 'sun', topic: 'sun', title: 'Sun', options: [{ key: 'A', label: 'Round' }] };
  write(records(), { prototypes: [{ ...moon, takes: designs }, made] });
  const lines = [];
  const run = () => runMigrations('board', { site: site('orch'), list, log: (l) => lines.push(l) });
  assert.deepEqual(await run(), ['prototype-options']);
  assert.deepEqual(read(records()).prototypes, [{ ...moon, options: designs }, made]);
  assert.deepEqual(lines, ['prototypes.json: 1 prototype now list options']);
  assert.deepEqual((await readPrototypes(site('orch'))).map((p) => p.options.length), [2, 1]);
  assert.match((await board('prototype', 'list', '--site', 'orch')).out, /^moon · Moon · A: Light, B: Dark · w\/A1$/m);
  assert.deepEqual(await run(), [], 'it runs once');
  assert.deepEqual(await list[0].run({ site: site('orch') }), [], 'and again it finds nothing');
});

test("a prototype's file that draws the board's pill or question boxes calls them by their present names, and its own names stay", async (t) => {
  onHome(t);
  write(file('demo', 'A.js'), `PrototypeSwitcher.mount({ takes: { A: 'a' }, render() {} });
const html = PrototypeSwitcher.pillHtml({ takes: names(), take, tools: null });
if (ps.dataset.ps === 'go') take = ps.dataset.take;
`);
  write(file('boxes', '_demo.js'), 'export const css = `.view-questions .take .opt { margin:0; }`;');
  write(file('boxes', 'A.js'), "const box = e.target.closest('.take');");
  const own = "const take = e.target.closest('.take'); el.dataset.take = 'A'; const round = { takes: 2 };";
  write(file('own', 'A.js'), own);
  const lines = await list[0].run({ site: site('orch') });
  assert.equal(text('demo', 'A.js'), `PrototypeSwitcher.mount({ prototypeOptions: { A: 'a' }, render() {} });
const html = PrototypeSwitcher.pillHtml({ prototypeOptions: names(), prototypeOption: take, tools: null });
if (ps.dataset.ps === 'go') take = ps.dataset.option;
`);
  assert.equal(text('boxes', '_demo.js'), 'export const css = `.view-questions .drawn-option .opt { margin:0; }`;');
  assert.equal(text('boxes', 'A.js'), "const box = e.target.closest('.drawn-option');");
  assert.equal(text('own', 'A.js'), own);
  assert.equal(lines.length, 3);
  assert.deepEqual(await list[0].run({ site: site('orch') }), []);
});

test('a board with no prototypes gets no file from it', async (t) => {
  onHome(t);
  assert.deepEqual(await list[0].run({ site: site('orch') }), []);
  assert.equal(fs.existsSync(records()), false);
});
