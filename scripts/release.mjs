// docs/adr/2026-11-11-1700-commits-are-conventional-and-name-their-card-in-a-refs-trailer.md
// docs/adr/2026-11-12-1251-land-tags-a-release-commit-and-pushes-the-tag.md
// `node scripts/release.mjs patch|minor|major|<x.y.z> --ref <ref>`, run by a release card's builder in its worktree: works
// out x.y.z from the newest v* tag for patch, minor or major (0.29.3 → 0.29.4, 0.30.0 or 1.0.0), refuses when no commit
// landed since that tag, then bumps package.json and package-lock.json to x.y.z and commits them, the message "chore(release): <x.y.z>" with the subjects landed since the
// last v* tag listed below it, oldest first, and the card's Refs trailer. It makes no tag: .kickflip/release ship tags
// the commit once it lands.
// [A red test run on main is a hub fault, and a release refuses it](../docs/adr/2026-12-17-1153-a-red-test-run-on-main-is-a-hub-fault-and-a-release-refuses-it.md):
// in a checkout whose origin is on GitHub, the commit it releases (HEAD) must have passed GitHub's push runs first. It
// waits while one is still going, up to WAIT_MS, and refuses, changing nothing, when one failed, was cancelled or none
// ran ([A cancelled run is no result](../docs/adr/2026-12-26-1446-a-cancelled-run-is-no-result.md)).
import { execFileAndWait } from '../shared/waiting-command.mjs';
import fs from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { releaseMessage } from '../board/commit-message.mjs';
import { migrationsLeft } from '../board/migrations.mjs';
import { listBoards } from '../hub/boards.mjs';
import { githubFromOrigin } from '../hub/repos.mjs';
import { gh } from '../shared/gh.mjs';
import { RUN_FIELDS, runsVerdict } from '../shared/ci-runs.mjs';

const WAIT_MS = 30 * 60_000;
const POLL_MS = Number(process.env.KICKFLIP_TEST_RELEASE_POLL_MS) || 30_000;

const BUMPS = ['patch', 'minor', 'major'];
const [asked, flag, ref] = process.argv.slice(2);
if (!(BUMPS.includes(asked) || /^\d+\.\d+\.\d+$/.test(asked ?? '')) || flag !== '--ref' || !ref) {
  console.error('usage: node scripts/release.mjs patch|minor|major|<x.y.z> --ref <ref>');
  process.exit(1);
}
const git = (...args) => execFileAndWait('git', args, { encoding: 'utf8' }).trim();
const last = git('describe', '--tags', '--abbrev=0', '--match', 'v*');
const subjects = git('log', '--reverse', '--no-merges', '--format=%s', `${last}..HEAD`).split('\n').filter(Boolean);
if (!subjects.length) {
  console.error(`no commit since ${last}: nothing to release`);
  process.exit(1);
}
const refuse = (why) => {
  console.error(why);
  process.exit(1);
};
// The GitHub repo (owner/name) origin names, else null: with no origin, git answers the word itself.
const github = githubFromOrigin(git('ls-remote', '--get-url', 'origin'));
if (github) {
  const sha = git('rev-parse', 'HEAD');
  const short = sha.slice(0, 8);
  const until = Date.now() + WAIT_MS;
  for (let said = false; ;) {
    const listed = await gh(['run', 'list', '--repo', github, '--commit', sha, '--event', 'push', '--limit', '20', '--json', RUN_FIELDS]);
    if (listed.status !== 0) refuse(`could not read GitHub's runs on ${short}: ${listed.stderr.trim()}`);
    const { state, run } = runsVerdict(JSON.parse(listed.stdout || '[]'));
    if (state === 'passed') break;
    if (state === 'none') refuse(`GitHub has run no tests on ${short}: push main, then release.`);
    if (state === 'failed') refuse(`main is red: ${run.workflowName} failed on ${short} (${run.url}). Fix main, then release.`);
    if (state === 'cancelled') refuse(`${run.workflowName}'s run on ${short} was cancelled (${run.url}): run it again, then release.`);
    if (Date.now() >= until)refuse(`${run.workflowName} is still running on ${short} after ${WAIT_MS / 60_000} minutes (${run.url}): release once it ends.`);
    if (!said) console.log(`waiting on ${run.workflowName} on ${short}: ${run.url}`);
    said = true;
    await sleep(POLL_MS);
  }
}
// [Tests stay lean by counted ceilings](../docs/adr/2026-12-31-1610-tests-stay-lean-by-counted-ceilings.md)
// The migrations the next release can go without. A host with no board has no ledger to ask.
if (listBoards().length) {
  const over = (await migrationsLeft()).filter(({ left }) => !left.length).map(({ id }) => id);
  if (over.length) console.log(`every ledger lists ${over.join(', ')}: retire each in board/migrations.mjs, with its code and tests`);
}
// The tag's version with the asked part raised by one and the parts below it zeroed.
const bumped = (tag, part) => {
  const [major, minor, patch] = tag.slice(1).split('.').map(Number);
  return part === 'major' ? `${major + 1}.0.0` : part === 'minor' ? `${major}.${minor + 1}.0` : `${major}.${minor}.${patch + 1}`;
};
const version = BUMPS.includes(asked) ? bumped(last, asked) : asked;
execFileAndWait('npm', ['version', version, '--no-git-tag-version'], { stdio: 'inherit' });
git('add', ...['package.json', 'package-lock.json'].filter((f) => fs.existsSync(f)));
execFileAndWait('git', ['commit', '--quiet', '-F', '-'], { input: releaseMessage(version, subjects, ref) });
