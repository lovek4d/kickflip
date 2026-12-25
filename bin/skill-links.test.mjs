// SKILL.md is what any session is offered, and skills/kickflip-orchestrator/SKILL.md what each board's orchestrator starts
// with, kept to what it judges (docs/adr/2026-12-25-1334-two-slim-skills-one-for-any-session-and-one-for-orchestrators.md);
// docs/reference.md holds the hub's and boards' workings they leave out
// (docs/adr/2026-12-05-0115-the-skill-keeps-its-handoffs-and-the-reference-moves-to-a-doc.md).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ORCHESTRATOR_SKILL } from './install.mjs';
import { HUB_MCP_NAME } from '../hub/mcp-hub.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const general = read('SKILL.md');
const orchestrator = read(`skills/${ORCHESTRATOR_SKILL}/SKILL.md`);
const reference = read('docs/reference.md');
const headOf = (text) => /^---\n([^]*?)\n---\n/.exec(text)[1].split('\n');

test('every ADR docs/reference.md links is a file in docs/adr', () => {
  const linked = [...reference.matchAll(/\]\((adr\/[^)#]+\.md)/g)].map((m) => path.join('docs', m[1]));
  assert.ok(linked.length > 0);
  assert.deepEqual([...new Set(linked)].filter((p) => !fs.existsSync(path.join(root, p))), []);
});

test('only the hub runs the orchestrator skill: Claude Code offers it to no session, and offers the general one', () => {
  assert.ok(headOf(orchestrator).includes(`name: ${ORCHESTRATOR_SKILL}`));
  assert.ok(headOf(orchestrator).includes('disable-model-invocation: true'));
  assert.ok(headOf(general).includes('name: kickflip'));
  assert.ok(!general.includes('disable-model-invocation'));
});

// A skill is read through its link in ~/.claude/skills, where a path relative to its folder leads elsewhere.
test('each skill names the files it points at by their installed path, and the package ships them', () => {
  const { files } = JSON.parse(read('package.json'));
  assert.ok(files.includes('skills/'));
  for (const [skill, file] of [[orchestrator, 'CONTEXT.md'], [general, 'docs/reference.md']]) {
    assert.ok(skill.includes(`~/.claude/skills/kickflip/${file}`), file);
    assert.ok(files.includes(file), file);
  }
  for (const skill of [general, orchestrator]) assert.doesNotMatch(skill, /\]\((?!https?:)/);
});

test("the general skill names the hub's MCP server, how to add it, and the commands that work without it", () => {
  for (const words of [`mcp__${HUB_MCP_NAME}__`, '`kickflip mcp add`', '`kickflip handoff <route>', '`kickflip page <route>', '`kickflip board [']) assert.ok(general.includes(words), words);
});

// docs/adr/2026-11-15-0130-an-at-kickflip-in-a-slack-dm-is-filed-as-a-routed-ask.md
// docs/adr/2026-12-04-0800-slack-goes-through-claudes-slack-connector-once-a-minute.md
test('the reference says how an @kickflip in a 1:1 Slack DM is filed, and what it needs', () => {
  assert.ok(reference.includes('](adr/2026-11-15-0130-an-at-kickflip-in-a-slack-dm-is-filed-as-a-routed-ask.md)'));
  for (const words of ["Claude's Slack connector", '1:1', 'no backfill', 'group DM']) assert.ok(reference.includes(words), words);
  assert.ok(!reference.includes('search:read'));
});

test('every bullet in a skill is its own line', () => {
  for (const skill of [general, orchestrator]) assert.deepEqual(skill.split('\n').filter((l) => /\S- [A-Z]/.test(l) && /[.)`]- /.test(l)), []);
});
