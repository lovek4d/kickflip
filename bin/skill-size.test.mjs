// Every board's orchestrator loads all of its skill, and any session that uses kickflip all of SKILL.md, so each one's length
// is capped at the size its cut kept (docs/adr/2026-12-05-0958-the-skill-is-capped-at-its-kept-word-count.md,
// docs/adr/2026-12-25-1334-two-slim-skills-one-for-any-session-and-one-for-orchestrators.md).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

// Words as `wc -w` counts them, frontmatter included. Lower one with a cut.
const CAPS = { 'SKILL.md': 353, 'skills/kickflip-orchestrator/SKILL.md': 615 };

for (const [file, cap] of Object.entries(CAPS)) {
  test(`${file} is no longer than its word cap`, () => {
    const words = fs.readFileSync(new URL(`../${file}`, import.meta.url), 'utf8').split(/\s+/).filter(Boolean).length;
    assert.ok(words <= cap, `${file} is ${words} words and its cap is ${cap}: cut as many as you add, or put the words where their moment is (a wait's Next, an event line, a refusal, a command's --help, a brief, or docs/reference.md)`);
  });
}
