// `board.mjs test`, apart from the other board commands (commands.mjs), which load this when it runs.
import fs from 'node:fs';
import path from 'node:path';
import * as store from './store.mjs';
import { ownTests } from './affected.mjs';
import { scriptFileOf } from './build-script.mjs';
import { landFirst } from './runs.mjs';
import { nodeTests, passTests, repoRun, untilHostEases } from './test-runs.mjs';

// docs/adr/2026-11-14-0600-builders-run-only-their-own-tests-and-the-land-runs-affected-once.md: a builder runs only
// its own tests; the land runs the tests the change affects, once, after its rebase. named, --file's test files, absolute
// or from dir, run in their place, for the ones a failed land names
// ([A hand-back runs the change's own tests and the repo checks](../docs/adr/2026-12-22-0515-a-hand-back-runs-the-changes-own-tests-and-the-repo-checks.md)).
// A repo with a test script runs it whole here too, handed the base, so its failures show in the build
// (docs/adr/2026-11-21-2310-a-land-runs-its-repos-own-test-script.md). A bumped card's run doesn't wait for a busy
// host (docs/adr/2026-12-02-2210-a-bump-passes-only-a-busy-host-on-every-start.md).
/** @param {any} site @param {{dir?: string, base?: string, file?: string[]}} flags */
export async function testBuild(site, { dir: at = '.', base = 'main', file: named }) {
  const dir = path.resolve(at);
  const scripted = fs.existsSync(scriptFileOf(site, 'test', dir));
  const files = scripted ? [] : named?.map((f) => path.relative(dir, path.resolve(dir, f))) ?? ownTests(dir, base);
  if (!scripted && !files.length) return console.log('the change adds or edits no test file; the land runs the tests it affects');
  if (!scripted) console.log(`testing the ${files.length} test file${files.length === 1 ? '' : 's'} ${named ? 'named' : 'the change adds or edits'}; the land runs the tests it affects`);
  const card = site ? await store.cardOfWorktree(site, dir) : null;
  const report = card ? await store.testReport(site, card, { phase: 'building' }) : undefined;
  const runTests = scripted ? repoRun({ site, base }) : (tree, opts) => nodeTests(tree, { ...opts, files });
  await untilHostEases({ report, bumped: Boolean(card && await landFirst(site, card)) });
  const whose = site ? { site, key: card, name: card ? await store.cardName(site, card) : dir } : undefined;
  await passTests(dir, { runTests, outcome: 'fix them and run board.mjs test again', report, whose });
}
