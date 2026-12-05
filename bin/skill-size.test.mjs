// Every board's orchestrator loads all of SKILL.md, so its length is capped at the size the cut kept
// (docs/adr/2026-12-05-0958-the-skill-is-capped-at-its-kept-word-count.md).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

// Words as `wc -w` counts them, frontmatter included. Lower it with a cut.
const CAP = 1071;

test('SKILL.md is no longer than its word cap', () => {
  const words = fs.readFileSync(new URL('../SKILL.md', import.meta.url), 'utf8').split(/\s+/).filter(Boolean).length;
  assert.ok(words <= CAP, `SKILL.md is ${words} words and its cap is ${CAP}: cut as many as you add, or put the words where their moment is (a wait's Next, an event line, a refusal, a command's --help, a brief, or docs/reference.md)`);
});
