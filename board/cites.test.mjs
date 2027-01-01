// docs/adr/2026-11-24-2100-outside-text-cites-only-external-refs-and-a-subject-ends-with-its-ticket.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { citeFault, externalRef, renderCites, shortRefFault } from './cites.mjs';

const tasks = [
  { key: 'hub/T-810', id: 'T-810', ticket: '#1145', cited: 'o/r#1145', prs: [], landed: 'abcdef1234' },
  { key: 'hub/T-830', id: 'T-830', ticket: '#1161', cited: 'o/r#1161', prs: [{ repo: 'o/r', number: 1170 }], landed: null },
  { key: 'hub/T-726', id: 'T-726', ticket: null, cited: null, prs: [{ repo: 'o/r', number: 40 }, { repo: 'x/y', number: 3 }], landed: null },
  { key: 'hub/T-753', id: 'T-753', ticket: null, cited: null, prs: [], landed: '0123456789' },
  { key: 'hub/T-834', id: 'T-834', ticket: null, cited: null, prs: [], landed: null },
  { key: 'lin/ENG-4', id: 'ENG-4', ticket: 'ENG-4', cited: 'ENG-4', prs: [], landed: null },
];

// docs/adr/2026-12-08-0800-the-boards-own-lines-and-commits-name-each-ref-in-full.md
test("a task's external form is its ticket with its PR, else its PR, else its landed commit, else nothing, each ref in full", () => {
  assert.equal(externalRef(tasks[0]), 'o/r#1145');
  assert.equal(externalRef(tasks[1]), 'o/r#1161, PR o/r#1170');
  assert.equal(externalRef(tasks[2]), 'PR o/r#40, x/y#3');
  assert.equal(externalRef(tasks[3]), 'commit 0123456');
  assert.equal(externalRef(tasks[4]), null);
  // A GitHub board with no repo has no full form for its ticket, so it is cited as stored.
  assert.equal(externalRef({ ...tasks[0], cited: '#1145' }), '#1145');
});

test('outside text that names a task key is refused, naming what to cite, or to leave it out when it never left the board', () => {
  assert.equal(citeFault(tasks, ['Follow-up from o/r#1145, as in PR o/r#1170.']), null);
  assert.equal(citeFault(tasks, ['Follow-up from T-810 and hub/T-830; see T-834.']),
    'the text leaves the board, where a task key means nothing: cite T-810 as o/r#1145; cite T-830 as o/r#1161, PR o/r#1170; leave T-834 out, as it never left the board. Outside text cites only tickets, PRs and commits');
  assert.match(citeFault(tasks, [undefined, 'like T-753']), /cite T-753 as commit 0123456\./);
});

// docs/adr/2026-12-08-0800-the-boards-own-lines-and-commits-name-each-ref-in-full.md
test('outside text that names a PR or issue short is refused, naming it in full; a full one, a URL and a board with no repo pass', () => {
  assert.equal(shortRefFault(['Follows #5 and o/r#6; see #5 again and #12.'], 'o/r'),
    'the text leaves the board, where a short #N can read as another repo\'s: write #5 as o/r#5, #12 as o/r#12');
  assert.equal(shortRefFault(['Follows o/r#5, x/y#6 and https://github.com/o/r/pull/7#issuecomment-1.', undefined], 'o/r'), null);
  assert.equal(shortRefFault(['Follows #5.'], null), null);
  assert.equal(shortRefFault(['The line turns #232323.'], 'o/r'), null);
});

test('a task key inside quotes or code is an example, and outside them still refused', () => {
  for (const text of ['Examples: "by orchestrator", "by T-834 lander".', 'the “T-834” row', 'a key such as `T-834`', '```\nrefs T-834\n```', '~~~sh\nT-834\n~~~\n']) {
    assert.equal(citeFault(tasks, [text]), null, text);
  }
  assert.match(citeFault(tasks, ['"quoted" then T-834, then `code`']), /leave T-834 out/);
});

test("a key no card holds, a ticket that is its card's own id, and a key inside a URL or a longer word pass", () => {
  for (const text of ['A quoted example, "T-123", stays.', 'ENG-4 is the Linear issue.', 'https://example.com/T-810', 'see visuals/notes#T-810', 'XT-810 and T-8100']) {
    assert.equal(citeFault(tasks, [text]), null, text);
  }
});

test("a ticket's body made from notes writes each task key as its external form, and one that never left the board as an earlier task", () => {
  assert.equal(renderCites(tasks, "Follow-up from T-834's builder; cites T-810, hub/T-830 and T-123."),
    "Follow-up from an earlier task's builder; cites o/r#1145, o/r#1161, PR o/r#1170 and T-123.");
});
