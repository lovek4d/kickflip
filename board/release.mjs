// docs/adr/2026-11-16-0200-a-repos-kickflip-release-replaces-lands-tag-release.md
// The release step of a land. A landed commit whose subject is "chore(release): <version>" is a release. The board's
// release script is the repo's release: land runs `<release> check <version> <commit>` before landing, refusing on a
// non-zero exit, and `<release> ship <version> <commit>` once main reached origin while the board's Run release script
// box is on. The script is the one kickflip holds for the repo when there is one, else the commit's executable
// `.kickflip/release` (docs/adr/2026-12-04-2345-onboarding-files-a-task-per-script-missing-from-both-homes.md).
// Land has no release of its own: a release on a board with no script is refused.
// On a board whose release-status setting is on, the script also takes `<release> status <version> <commit>`, which the
// hub's release watch runs to learn the landed release's state
// (docs/adr/2026-12-21-0720-a-release-script-reports-its-releases-state.md).
import fs from 'node:fs';
import path from 'node:path';
import { spawnAndWait } from '../shared/waiting-command.mjs';
import { execArgv } from '../shared/owner-check.mjs';
import { BoardError } from './checks.mjs';
import { gitAsync } from './git.mjs';
import { releaseVersion } from './commit-message.mjs';
import { buildScriptError, scriptFileOf, scriptHomeOf, scriptShownOf } from './build-script.mjs';

const RELEASE_SCRIPT = '.kickflip/release';
const SCRIPT_TIME_LIMIT_MS = 10 * 60_000;
const OUTPUT_LINES = 20;

const fail = (msg) => { throw new BoardError(msg); };
function git(cwd, ...args) {
  const r = spawnAndWait('git', ['-C', cwd, ...args], { encoding: 'utf8' });
  return { ok: r.status === 0, out: (r.stdout || '').trim(), err: (r.stderr || '').trim() };
}

// → a promise of whether the board in site has a release script: its kickflip-held one, or one in ref's tree in repo
export const hasReleaseScript = async (repo, ref, site) => scriptHomeOf(site, 'release') === 'kickflip' || (await gitAsync(repo, 'cat-file', '-e', `${ref}:${RELEASE_SCRIPT}`)).ok;
// → how the board's messages name its release script
export const releaseShownOf = (site) => scriptShownOf(site, 'release');

const versionOf = (repo, commit) => {
  const subject = git(repo, 'log', '-1', '--format=%s', commit).out;
  return { subject, version: releaseVersion(subject) };
};

// Runs the board's release script for a run in dir, `<release> <verb> <version> <commit>`, with no shell and dir as
// cwd, checked as a build script is (build-script.mjs buildScriptError). → {ok, output}, output the last lines it
// printed or why it couldn't run.
function runScript(site, dir, verb, version, commit) {
  const file = scriptFileOf(site, 'release', dir);
  const shown = scriptShownOf(site, 'release');
  const invalid = buildScriptError(file);
  if (invalid) return { ok: false, output: invalid.replace(/^Build script/, shown) };
  const r = spawnAndWait(file, [verb, version, commit], { cwd: dir, encoding: 'utf8', timeout: SCRIPT_TIME_LIMIT_MS });
  const printed = `${r.stdout || ''}\n${r.stderr || ''}`.split('\n').map((l) => l.trimEnd()).filter(Boolean).slice(-OUTPUT_LINES).join('\n');
  if (r.error) return { ok: false, output: [`${shown} ${verb} could not run: ${r.error.message}`, printed].filter(Boolean).join('\n') };
  if (r.status !== 0) return { ok: false, output: [`${shown} ${verb} exited ${r.status ?? r.signal}`, printed].filter(Boolean).join('\n') };
  return { ok: true, output: printed };
}

// The states a script reports. A card's fourth, untagged, is the land's to write.
const REPORTED_STATES = ['publishing', 'published', 'failed'];

// Whether the board's release script has a status step: board.json release_status, set by `board.mjs settings set
// release-status on`. Off, the script is never run with status: one whose last branch is ship would ship.
export const reportsStatus = (site) => JSON.parse(fs.readFileSync(path.join(site, 'board.json'), 'utf8')).release_status === true;

// Runs `<release> status <version> <commit>` in dir. exec: execArgv, or a test's stand-in.
// → {state, url?, failure?}, the one JSON line it printed; throws when the script can't run, exits non-zero or prints
// anything else.
export async function releaseStatus(site, dir, version, commit, { exec = execArgv } = {}) {
  const file = scriptFileOf(site, 'release', dir);
  const shown = scriptShownOf(site, 'release');
  const invalid = buildScriptError(file);
  if (invalid) fail(invalid.replace(/^Build script/, shown));
  const printed = (await exec(file, ['status', version, commit], { cwd: dir })).trim();
  if (!printed) fail(`${shown} status printed nothing`);
  let said;
  try { said = JSON.parse(printed); } catch { fail(`${shown} status printed no JSON line: ${printed.slice(0, 200)}`); }
  if (!REPORTED_STATES.includes(said?.state)) fail(`${shown} status printed no state of ${REPORTED_STATES.join(', ')}: ${printed.slice(0, 200)}`);
  const { state, url, failure } = said;
  if (url != null && !(typeof url === 'string' && /^https?:\/\//.test(url))) fail(`${shown} status printed a url that isn't a web address: ${url}`);
  if (failure != null && typeof failure !== 'string') fail(`${shown} status printed a failure that isn't text: ${JSON.stringify(failure)}`);
  return { state, ...(url ? { url } : {}), ...(state === 'failed' && failure ? { failure } : {}) };
}

// Before landing commit, checked out in dir: refuses a release on a board with no script, or one its script refuses.
export async function checkRelease(repo, dir, commit, site) {
  const { subject, version } = versionOf(repo, commit);
  if (!version) return;
  const shown = scriptShownOf(site, 'release');
  if (!await hasReleaseScript(repo, commit, site)) {
    fail(`land: "${subject}" is a release. This board has no ${shown} in the repo and none in kickflip, so land can't ship it. Offer the owner a task that writes one (board.mjs script set release), block this task on it, and land again`);
  }
  const checked = runScript(site, dir, 'check', version, commit);
  if (!checked.ok) fail(`land: "${subject}" is a release, and ${shown} check refused it:\n${checked.output}`);
}

// Under the land lock, once base was fast-forwarded to commit, which checkRelease passed. → {version, commit, pkg} for
// shipRelease and the card's release (finish.mjs), or null when commit isn't a release. pkg is the name in commit's
// package.json, which the hub's release watch looks for on npm (hub/release-watch.mjs), or null with none.
export function landRelease(repo, commit) {
  const { version } = versionOf(repo, commit);
  if (!version) return null;
  let pkg = null;
  try { pkg = JSON.parse(git(repo, 'show', `${commit}:package.json`).out).name || null; } catch {}
  return { version, commit, pkg };
}

// The Run card a release waiting on the box offers: the thread line's words and the script that tags the landed commit.
// docs/adr/2026-11-21-2349-a-failed-ticket-move-is-retried-on-the-hubs-poll-and-an-untagged-release-offers-its-tag.md
function tagOffer(repo, release, shown) {
  const quote = (word) => `'${word.replaceAll("'", `'\\''`)}'`;
  const verb = (v) => `${quote(shown)} ${v} ${release.version} ${release.commit}`;
  return {
    text: `${release.version} merged but isn't tagged: Run release script is off, so the merge stopped short of the tag. Run this to tag it and push the tag, which sends ${release.version} out to npm.`,
    body: `cd ${quote(repo)} && git fetch -q origin && ${verb('check')} && ${verb('ship')}\n`,
  };
}

// After base reached origin: ships release, landRelease's. runRelease is the board's Run release script box
// (permissions.mjs). The script runs from repo's checkout of base, which the fast-forward left at release.commit; a
// repo's script must be the landed commit's, a kickflip-held one is the repo's one copy.
// → {line} for the land's output, and failed, what went wrong, when the release didn't ship.
export function shipRelease(repo, release, { runRelease }, site) {
  const shown = scriptShownOf(site, 'release');
  const how = `run ${shown} ship ${release.version} ${release.commit} in ${repo}`;
  if (!runRelease) return { line: `release ${release.version} waits while Run release script is off; turn it on in Board Settings, then ${how}`, offer: tagOffer(repo, release, shown) };
  if (scriptHomeOf(site, 'release') === 'repo' && !git(repo, 'diff', '--quiet', release.commit, '--', RELEASE_SCRIPT).ok) {
    const why = `${scriptFileOf(site, 'release', repo)} isn't the landed commit's`;
    return { line: `landed, but release ${release.version} didn't ship: ${why}; ${how}`, failed: why };
  }
  const shipped = runScript(site, repo, 'ship', release.version, release.commit);
  if (shipped.ok) return { line: [`shipped release ${release.version} with ${shown}`, shipped.output].filter(Boolean).join('\n') };
  return { line: `landed, but release ${release.version} didn't ship: ${shipped.output}\n${how}`, failed: shipped.output };
}
