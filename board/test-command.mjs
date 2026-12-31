// `board.mjs test`, apart from the other board commands (commands.mjs), which load this when it runs.
import fs from 'node:fs';
import path from 'node:path';
import * as store from './store.mjs';
import { ownTests } from './affected.mjs';
import { scriptFileOf } from './build-script.mjs';
import { isForced, rankOn } from './owner-marks.mjs';
import { nodeTests, passTests, repoRun, testTurn, untilHostEases } from './test-runs.mjs';
import { CLOSED, STOPPED, watchTask } from './task-watch.mjs';

// docs/adr/2026-11-14-0600-builders-run-only-their-own-tests-and-the-land-runs-affected-once.md: a builder runs only
// its own tests; the land runs the tests the change affects, once, after its rebase. named, --file's test files, absolute
// or from dir, run in their place, for the ones a failed land names
// ([A hand-back runs the change's own tests and the repo checks](../docs/adr/2026-12-22-0515-a-hand-back-runs-the-changes-own-tests-and-the-repo-checks.md)).
// A repo with a test script runs it whole here too, handed the base, so its failures show in the build
// (docs/adr/2026-11-21-2310-a-land-runs-its-repos-own-test-script.md), and so takes the host's turn; a change's own test
// files run outside the line, once no benchmark holds it
// ([One heavy job runs at a time on the host](../docs/adr/2026-12-24-0130-one-heavy-job-runs-at-a-time-on-the-host.md)).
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
  const first = card ? await rankOn(site, card) : 0;
  const name = card ? await store.cardName(site, card) : path.basename(dir);
  const whose = site ? { site, key: card, name: card ? name : dir } : undefined;
  const task = card ? watchTask(site, card, dir) : null;
  const signal = task?.signal;
  try {
    await testTurn(name, async () => {
      await untilHostEases({ report, forced: card ? () => isForced(site, card) : undefined, signal });
      await passTests(dir, { runTests, outcome: 'fix them and run test again', report, whose, signal });
    }, { report, site, key: card, first, check: true, kind: 'test', outside: !scripted, signal });
  } catch (e) {
    // Asked again, as a run whose worktree went with its task can fail before the watch's next look. The run's start stays
    // on the thread with no end, which reads as stopped.
    if (await task?.closed()) return console.log(`${CLOSED}.`);
    if (!signal?.aborted || e !== signal.reason) throw e;
    await report.end(STOPPED);
    console.log(`${STOPPED}. They print after this command, or on your next builder progress. Make the change, commit it, then run the tests once, on the final commit.`);
  } finally { await task?.end(); }
}
