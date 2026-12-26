// [Linear shows a task's messages, questions and prototypes, each as a comment of its own](../docs/adr/2026-12-26-0544-linear-shows-a-tasks-messages-each-as-a-comment-of-its-own.md)
import test from 'node:test';
import assert from 'node:assert/strict';
import { comment, pageLink, reportWords } from './comment-words.mjs';

test("kickflip's own answer names no agent, and a part with no words leaves no gap", () => {
  assert.equal(comment(undefined, 'Started'), '🛹 **Kickflip**\n\nStarted');
  assert.equal(comment('Reader', 'One.', '', undefined, 'Two.'), '🛹 **Kickflip** · Reader\n\nOne.\n\nTwo.');
});

test("only a page of the board's says that it opens on the owner's network", () => {
  assert.equal(pageLink({ url: 'https://example.com/a', own: false }, 'Love'), '[Open the page](https://example.com/a)');
  assert.equal(pageLink({ url: 'http://hub/a', own: true }, 'Love'), "[Open the page](http://hub/a) (opens only on Love's own network)");
});

test("a report folds from its second heading, or after its first paragraph with none, and a one-paragraph report doesn't fold", () => {
  assert.equal(reportWords('It reads twice.\n\nHere is how.\n\nAnd why.'), 'It reads twice.\n\n+++ The rest of the report\nHere is how.\n\nAnd why.\n+++');
  assert.equal(reportWords('It reads twice,\nonce per board.'), 'It reads twice,\nonce per board.');
  assert.equal(reportWords('Run this:\n```sh\n# a comment\n\nnode a.mjs\n```\nand look.\n\n## How\nIt reads.'), 'Run this:\n```sh\n# a comment\n\nnode a.mjs\n```\nand look.\n\n+++ The rest of the report\n## How\nIt reads.\n+++');
  assert.equal(reportWords('Yes.\n\nA fold:\n+++\nend'), 'Yes.\n\n+++ The rest of the report\nA fold:\n\\+++\nend\n+++');
});
