import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tempDir } from '../shared/temp-dir.mjs';
import { missingHeadings } from './pr-guide.mjs';

const TEMPLATE = '.github/PULL_REQUEST_TEMPLATE.md';
const repo = (files) => {
  const dir = tempDir('pr-headings-');
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), text);
  }
  return dir;
};

// docs/adr/2027-01-01-1430-a-prs-body-keeps-every-heading-of-the-repos-template.md
test("a PR body lacks each `## ` heading of the repo's template that it has no line for, letter case and outer spaces aside", () => {
  const dir = repo({ [TEMPLATE]: '## What changed <!-- one line -->\r\n\r\n## Screenshots  \r\n### Optional\r\n## Testing\r\n' });
  assert.deepEqual(missingHeadings(dir, '## what CHANGED\n\nA button. ## Screenshots\n\n### Testing\n'), { template: TEMPLATE, missing: ['Screenshots', 'Testing'] });
  assert.equal(missingHeadings(dir, '  ## What changed\n## Screenshots\nNone.\n## Testing\n## Extra\n'), null);
});

test('a heading in an HTML comment or a code fence is none, in the template or the body', () => {
  const template = '<!--\n## Hint\n-->\n```md\n## Sample\n```\n~~~~\n~~~\n## Nested\n~~~~\n## Summary\n';
  const dir = repo({ [TEMPLATE]: template });
  assert.equal(missingHeadings(dir, '## Summary\n'), null);
  for (const body of ['<!--\n## Summary\n-->\n', '```\n## Summary\n```\n']) assert.deepEqual(missingHeadings(dir, body).missing, ['Summary'], body);
  // `<!--` inside a line is the line's own text, so it hides nothing after it.
  assert.equal(missingHeadings(dir, 'Reads headings outside `<!--` comments.\n## Summary\n'), null);
});

test("headings are checked only where the template is the repo's guide", () => {
  const body = 'Just words.\n';
  assert.equal(missingHeadings(repo({}), body), null);
  assert.equal(missingHeadings(null, body), null);
  assert.equal(missingHeadings(repo({ [TEMPLATE]: 'Say what changed.\n' }), ''), null);
  const guided = { [TEMPLATE]: '## Summary\n', 'docs/prs.md': '# PRs\n', 'AGENTS.md': 'A PR description follows [our guide](docs/prs.md).\n' };
  assert.equal(missingHeadings(repo(guided), body), null);
  assert.deepEqual(missingHeadings(repo({ '.github/pull_request_template.md': '## Summary\n' }), body).missing, ['Summary']);
});
