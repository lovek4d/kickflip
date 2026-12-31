// What a test needs a copy of in each case, such as a git repo with a base commit, made once per test file and copied.
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { tempDir } from '../shared/temp-dir.mjs';

// make(dir) fills a new folder the first time a copy is asked for. → a function that copies it to the folder to, made if
// it isn't there. An absolute path that make writes still names the first folder.
/** @param {(dir: string) => any} make */
export function madeOnce(make) {
  let made;
  return (to) => {
    if (!made) {
      const dir = tempDir('made-once-');
      make(dir);
      made = dir;
    }
    fs.cpSync(made, to, { recursive: true });
  };
}

// A repo on main at dir with files, {name: text}, committed as base, that starts no background git maintenance
// (docs/adr/2026-11-16-1930-test-repos-run-no-background-git-maintenance.md).
/** @param {string} dir @param {Record<string, string>} files */
export function baseRepo(dir, files) {
  const git = (...args) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' });
  fs.mkdirSync(dir, { recursive: true });
  git('init', '--quiet', '-b', 'main');
  for (const [name, value] of [['user.name', 'Test'], ['user.email', 'test@example.com'], ['maintenance.auto', 'false']]) git('config', name, value);
  for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), text);
  git('add', '-A');
  git('commit', '--quiet', '-m', 'base');
  return git;
}
