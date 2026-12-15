// The agent seam (docs/adr/2026-12-14-1700-every-claude-or-codex-branch-lives-in-the-agent-adapters.md): what differs
// between a Claude and a Codex agent lives in its adapter, board/agents.mjs AGENTS (the launch and the Claude hook
// settings) or shared/run-log.mjs ADAPTERS (the facts the board reads about a run), and no other module checks which.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SEAM = ['board/agents.mjs', 'shared/run-log.mjs'];
const sources = () => ['board', 'shared', 'hub', 'bin'].flatMap((dir) => fs.readdirSync(path.join(root, dir))
  .filter((name) => name.endsWith('.mjs') && !name.endsWith('.test.mjs')).map((name) => `${dir}/${name}`))
  .filter((file) => !SEAM.includes(file));
const hits = (pattern) => sources().flatMap((file) => fs.readFileSync(path.join(root, file), 'utf8').split('\n')
  .flatMap((line, i) => (pattern.test(line) ? [`${file}:${i + 1}: ${line.trim()}`] : [])));

test("no module outside the adapters checks whether an agent's kind is Claude or Codex, or names both kinds", () => {
  // A comparison of a kind (or a legacy model-named kind) with a provider's name, and a list or map naming both, which
  // each spell out the adapters a new kind would have to be added to.
  const KIND_CHECK = /\b(kind|k|given|provider)\)?\s*[!=]==\s*'(claude|codex|opus|sonnet)'|\['(claude|codex)', '(claude|codex)'\]|\{ claude: [^}]*codex: /;
  assert.deepEqual(hits(KIND_CHECK), []);
});

// The install's own write of the host's settings.json (bin/install.mjs), like the plugin's hooks.json, is the host's
// setup for every Claude session, not the settings a launch passes.
test("no module outside the Claude adapter builds the hook settings a launched session runs with", () => {
  assert.deepEqual(hits(/\b(PermissionRequest|PermissionDenied|PreToolUse|SubagentStop|Stop): (\[|\w+\()/).filter((hit) => !hit.startsWith('bin/install.mjs:')), []);
});
