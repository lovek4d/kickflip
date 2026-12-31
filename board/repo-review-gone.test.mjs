// [A review is a skill you run in a task](../docs/adr/2026-12-23-0143-a-review-is-a-skill-you-run-in-a-task.md)
// What Repo review left behind: the lines its reviews wrote on their tasks still draw.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { asDrawn, hubLineOf } from './hub-lines.mjs';

test('the lines a past review wrote on its task still draw, with their marks and tones', () => {
  const stored = [
    { kind: 'hub', line: 'arch-review', text: 'Started an architecture review of kickflip; its report becomes the notes' },
    { kind: 'hub', line: 'findings-settled', text: 'Every finding is settled: filed T-622, T-623.' },
  ];
  assert.deepEqual(stored.map((m) => [asDrawn(m).text, hubLineOf(m).tone, Boolean(hubLineOf(m).mark)]),
    [[stored[0].text, 'orange', true], [stored[1].text, 'green', true]]);
});
