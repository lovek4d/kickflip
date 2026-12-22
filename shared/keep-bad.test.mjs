import { home } from './scratch-home.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { readJSON as hubReadJSON } from '../hub/boards.mjs';
import { readJSON as boardReadJSON } from '../board/files.mjs';

const bad = (dir, name) => fs.readdirSync(dir).filter((n) => n.startsWith(`${name}.bad-`));

for (const [who, read] of [['hub', async (f, fb) => hubReadJSON(f, fb)], ['board', boardReadJSON]]) {
  test(`${who}: an unparseable file keeps its bytes and reads the fallback`, async () => {
    const dir = path.join(home, who);
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, 'manifest.json');
    fs.writeFileSync(file, '{"sites": {"a":');
    // As JSON: the board's fallback carries its read mark, a symbol.
    for (let i = 0; i < 2; i++) assert.equal(JSON.stringify(await read(file, { sites: {} })), '{"sites":{}}');
    const kept = bad(dir, 'manifest.json');
    assert.equal(kept.length, 1);
    assert.equal(fs.readFileSync(path.join(dir, kept[0]), 'utf8'), '{"sites": {"a":');
  });

  test(`${who}: a missing or valid file keeps nothing`, async () => {
    const dir = path.join(home, `${who}-ok`);
    fs.mkdirSync(dir, { recursive: true });
    assert.equal(await read(path.join(dir, 'gone.json'), 7), 7);
    fs.writeFileSync(path.join(dir, 'ok.json'), '{"a":1}');
    assert.equal((await read(path.join(dir, 'ok.json'), {})).a, 1);
    assert.deepEqual(bad(dir, 'gone.json').concat(bad(dir, 'ok.json')), []);
  });
}
