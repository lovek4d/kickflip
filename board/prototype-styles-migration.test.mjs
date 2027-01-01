// [A new prototype starts as a plain page](../docs/adr/2026-12-31-1840-a-new-prototype-starts-as-a-plain-page.md)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MIGRATIONS, runMigrations } from './migrations.mjs';
import { onHome, read, site, write } from './board-fixture.mjs';

test("a prototype recorded without the board's scripts before plain stages keeps the board's styles, marked once; one added after stays plain", async (t) => {
  onHome(t);
  const file = site('orch', 'data', 'prototypes.json');
  const list = MIGRATIONS.filter((m) => m.id === 'prototype-styles');
  assert.deepEqual(await list[0].run({ site: site('orch') }), [], 'a board with no prototypes has none to mark');
  const record = (topic, scripts) => ({ id: topic, topic, title: topic, options: [], ...(scripts ? { scripts } : {}) });
  write(file, { prototypes: [record('old'), record('bare', 'none'), record('hub', 'board')] });
  const lines = [];
  const run = () => runMigrations('board', { site: site('orch'), list, log: (l) => lines.push(l), error: (...said) => assert.fail(said.join(' ')) });
  const styles = () => read(file).prototypes.map((p) => [p.topic, p.styles]);

  assert.deepEqual(await run(), ['prototype-styles']);
  assert.deepEqual(lines, ["prototypes.json: kept the board's styles for bare"]);
  write(file, { prototypes: [...read(file).prototypes, record('new', 'none')] });
  assert.deepEqual(await run(), []);
  assert.deepEqual(styles(), [['old', undefined], ['bare', 'board'], ['hub', undefined], ['new', undefined]]);
});
