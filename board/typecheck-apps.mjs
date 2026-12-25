// The typecheck a rebase run's tests start with (finish.mjs).
// [A rebase run typechecks the apps it touched](../docs/adr/2026-12-21-2240-a-rebase-run-typechecks-the-apps-it-touched.md)
import fs from 'node:fs';
import path from 'node:path';
import { lacksDependencies } from './affected.mjs';
import { commandTests, onCheckout } from './test-runs.mjs';
import { git } from './git.mjs';

// The apps of the worktree at dir touched since the commit since: for each file its HEAD differs in, the nearest folder
// above it whose package.json has a typecheck script. → their folders, repo-relative and sorted.
export function typecheckedApps(dir, since) {
  const changed = git(dir, 'diff', '--name-only', '--no-renames', '-z', since, 'HEAD').out.split('\0').filter(Boolean);
  const apps = new Set();
  for (const file of changed) {
    let folder = path.posix.dirname(file);
    while (folder !== '.' && !typechecks(dir, folder)) folder = path.posix.dirname(folder);
    if (typechecks(dir, folder)) apps.add(folder);
  }
  return [...apps].sort();
}

// Whether folder, in the checkout at dir, has a package.json with a typecheck script.
function typechecks(dir, folder) {
  const manifest = path.join(dir, folder, 'package.json');
  return fs.existsSync(manifest) && Boolean(JSON.parse(fs.readFileSync(manifest, 'utf8')).scripts?.typecheck);
}

// The shell's exits for a command it can't run: not executable, and not found.
const CANT_RUN = [126, 127];

const typecheck = (dir, app, { shown, report, watch }) => commandTests(path.join(dir, app), { argv: ['npm', 'run', 'typecheck'], shown, report, watch });

// Whether app's typecheck fails on the commit at of the repo at dir too, in a checkout of its own: it runs there and
// exits with an error. false when it can't be run there: no such script, its dependencies aren't there, the command
// isn't found, or it was killed or cut off.
const failsOn = (dir, at, app, opts) => onCheckout(dir, at, `to typecheck ${app} on the base`, async (base) => {
  if (!typechecks(base, app) || lacksDependencies(base, app)) return false;
  const { status } = await typecheck(base, app, opts);
  return status > 0 && !CANT_RUN.includes(status);
});

// runTests (passTests'), run only once `npm run typecheck` passes in each app touched since the commit since; a failing
// one answers as the failed run, unless it fails on the commit on (the base's, under the branch) too, which it says.
// An app in a nested package whose dependencies the worktree lacks is left out, saying so.
export const typecheckedRun = (runTests, { since, on, say = console.log }) => async (dir, opts = {}) => {
  const { report, watch } = opts;
  for (const app of typecheckedApps(dir, since)) {
    if (app !== '.' && lacksDependencies(dir, app)) {
      say(`not typechecking ${app}: its dependencies aren't installed in the worktree`);
      continue;
    }
    const shown = app === '.' ? 'typecheck' : `typecheck in ${app}`;
    const checked = await typecheck(dir, app, { shown, report, watch });
    if (checked.ok) say(checked.passed);
    else if (!checked.hung && await failsOn(dir, git(dir, 'merge-base', 'HEAD', on).out, app, { shown: `${shown} on the base`, report, watch })) {
      say(`${shown} fails on the base too, so it doesn't block the rebase; CI still shows it`);
    } else return checked;
  }
  return runTests(dir, opts);
};
