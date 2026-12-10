// SKILL.md is what every board's orchestrator loads, kept to the moments it steps in; docs/reference.md holds the
// hub's and boards' workings it left out (docs/adr/2026-12-05-0115-the-skill-keeps-its-handoffs-and-the-reference-moves-to-a-doc.md).
// Their ADR links must name decisions that exist, and the features the owner asks about must be in the reference.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const skill = read('SKILL.md');
const reference = read('docs/reference.md');

test('every ADR SKILL.md or docs/reference.md links is a file in docs/adr', () => {
  const linked = [
    ...[...skill.matchAll(/\]\((docs\/adr\/[^)#]+\.md)/g)].map((m) => m[1]),
    ...[...reference.matchAll(/\]\((adr\/[^)#]+\.md)/g)].map((m) => path.join('docs', m[1])),
  ];
  assert.ok(linked.length > 0);
  assert.deepEqual([...new Set(linked)].filter((p) => !fs.existsSync(path.join(root, p))), []);
});

test('SKILL.md points at docs/reference.md, and the package ships it', () => {
  assert.ok(skill.includes('docs/reference.md'));
  assert.ok(JSON.parse(read('package.json')).files.includes('docs/reference.md'));
});

// docs/adr/2026-11-15-0130-an-at-kickflip-in-a-slack-dm-is-filed-as-a-routed-ask.md
// docs/adr/2026-12-04-0800-slack-goes-through-claudes-slack-connector-once-a-minute.md
test('the reference says how an @kickflip in a 1:1 Slack DM is filed, and what it needs', () => {
  assert.ok(reference.includes('](adr/2026-11-15-0130-an-at-kickflip-in-a-slack-dm-is-filed-as-a-routed-ask.md)'));
  for (const words of ["Claude's Slack connector", '1:1', 'no backfill', 'group DM']) assert.ok(reference.includes(words), words);
  assert.ok(!reference.includes('search:read'));
});

// docs/adr/2026-11-22-0200-a-card-carries-board-only-tags.md
test('SKILL.md names board-only card tags, links their definition, and says how to set them', () => {
  const line = skill.split('\n').find((l) => l.includes('[tags](CONTEXT.md)'));
  assert.ok(line, 'no line links tags to CONTEXT.md');
  for (const words of ['Board-only', '`item set --tag`', '`--untag`']) assert.ok(line.includes(words), words);
});

test('every Reference bullet in SKILL.md is its own line', () => {
  assert.deepEqual(skill.split('\n').filter((l) => /\S- [A-Z]/.test(l) && /[.)`]- /.test(l)), []);
});
