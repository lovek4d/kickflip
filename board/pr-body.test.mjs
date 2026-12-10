// [A PR's description is replaced only through pr body](../docs/adr/2026-12-10-0922-a-prs-description-is-replaced-only-through-pr-body.md)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fakeGh, writePR, calls } from '../shared/fake-gh.mjs';
import { boardWith, home, at, site, write, wave } from './board-fixture.mjs';

const FOOTER = '🤖 Generated with [Claude Code](https://claude.com/claude-code)';
const OLD = `## Summary\n\nThe old description, long enough to measure against.\n\n${FOOTER}\n`;

function setup() {
  const dir = path.join(home, 'fake-gh');
  const env = { PATH: `${fakeGh(dir)}:${process.env.PATH}` };
  write(at('kickflip', 'manifest.json'), { sites: { orch: { dir: site('orch'), port: 1, github: 'o/r', cmd: [process.execPath, '/skill/board/server.mjs', site('orch')] } } });
  write(at('waves', 'w', 'wave.json'), { ...wave(), repo: 'o/r', items: [{ ...wave().items[0], prs: [{ number: 7 }] }] });
  writePR(dir, 'o/r#7', { body: OLD });
  const file = (name, words) => { const f = path.join(home, name); fs.writeFileSync(f, words); return f; };
  const cli = (...args) => boardWith(['--site', 'orch', ...args], env);
  const edits = () => calls(dir).filter((a) => a[0] === 'pr' && a[1] === 'edit');
  return { dir, file, cli, edits };
}
const saved = (...p) => site('orch', 'data', 'pr-bodies', ...p);

test('pr body refuses an empty, blank or much shorter body, and a PR it cannot read, before it edits anything', async () => {
  const { file, cli, edits } = setup();
  for (const [words, err] of /** @type {[string, RegExp][]} */ ([
    ['', /is empty/],
    ['  \n\n ', /is empty/],
    ['Short.', /under half of PR #7's current body .*pass --force/],
  ])) {
    const r = await cli('pr', 'body', '7', '--file', file('new.md', words));
    assert.equal(r.code, 1, r.out);
    assert.match(r.err, err);
  }
  const missing = await cli('pr', 'body', 'o/r#8', '--file', file('new.md', 'A whole new description.'));
  assert.equal(missing.code, 1);
  assert.match(missing.err, /could not read PR o\/r#8's current body/);
  const bad = await cli('pr', 'body', 'x7', '--file', file('new.md', 'Anything.'));
  assert.match(bad.err, /pr body takes a PR number or owner\/repo#<n>/);
  const noFile = await cli('pr', 'body', '7');
  assert.equal(noFile.code, 1, noFile.err);
  assert.match(noFile.err, /pr body needs --file <md>/);
  assert.deepEqual(edits(), []);
  assert.equal(fs.existsSync(saved()), false);
});

test('pr body saves the current body on its task, keeps the footer, and replaces the body in the board repo', async () => {
  const { file, cli, edits } = setup();
  const next = '## Summary\n\nThe new description, which replaces the old one whole.\n';
  const r = await cli('pr', 'body', '7', '--file', file('new.md', next));
  assert.equal(r.code, 0, r.err);
  const [copy] = fs.readdirSync(saved('w__A1'));
  assert.match(copy, /^o__r-7-\d{8}T\d{6}Z\.md$/);
  assert.equal(fs.readFileSync(saved('w__A1', copy), 'utf8'), OLD);
  assert.equal(r.out, `saved PR #7's old body to ${saved('w__A1', copy)}\nreplaced PR #7's body\n`);
  assert.deepEqual(edits(), [['pr', 'edit', '7', '--repo', 'o/r', '--body', `${next.trimEnd()}\n\n${FOOTER}\n`]]);
});

test('pr body --force takes a much shorter body; a body that carries the footer keeps only its own; a PR on no task saves under the board', async () => {
  const { dir, file, cli, edits } = setup();
  const forced = await cli('pr', 'body', '7', '--file', file('new.md', 'Short.'), '--force');
  assert.equal(forced.code, 0, forced.err);
  writePR(dir, 'o/site#2', { body: 'Elsewhere.' });
  const own = `Over there, rewritten.\n\n${FOOTER}`;
  const other = await cli('pr', 'body', 'o/site#2', '--file', file('new.md', own));
  assert.equal(other.code, 0, other.err);
  assert.deepEqual(edits().map((a) => a.slice(2)), [
    ['7', '--repo', 'o/r', '--body', `Short.\n\n${FOOTER}\n`],
    ['2', '--repo', 'o/site', '--body', `${own}\n`],
  ]);
  assert.equal(fs.readdirSync(saved()).filter((n) => n.startsWith('o__site-2-')).length, 1);
});
