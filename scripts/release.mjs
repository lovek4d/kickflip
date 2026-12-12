// docs/adr/2026-11-11-1700-commits-are-conventional-and-name-their-card-in-a-refs-trailer.md
// docs/adr/2026-11-12-1251-land-tags-a-release-commit-and-pushes-the-tag.md
// `node scripts/release.mjs patch|minor|major|<x.y.z> --ref <ref>`, run by a release card's builder in its worktree: works
// out x.y.z from the newest v* tag for patch, minor or major (0.29.3 → 0.29.4, 0.30.0 or 1.0.0), refuses when no commit
// landed since that tag, then bumps package.json and package-lock.json to x.y.z and commits them, the message "chore(release): <x.y.z>" with the subjects landed since the
// last v* tag listed below it, oldest first, and the card's Refs trailer. It makes no tag: .kickflip/release ship tags
// the commit once it lands. A fork's checkout refuses (../bin/fork.mjs releaseRefusal), changing nothing.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { releaseMessage } from '../board/commit-message.mjs';
import { releaseRefusal } from '../bin/fork.mjs';

const BUMPS = ['patch', 'minor', 'major'];
const [asked, flag, ref] = process.argv.slice(2);
if (!(BUMPS.includes(asked) || /^\d+\.\d+\.\d+$/.test(asked ?? '')) || flag !== '--ref' || !ref) {
  console.error('usage: node scripts/release.mjs patch|minor|major|<x.y.z> --ref <ref>');
  process.exit(1);
}
const fork = releaseRefusal();
if (fork) {
  console.error(fork);
  process.exit(1);
}
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const last = git('describe', '--tags', '--abbrev=0', '--match', 'v*');
const subjects = git('log', '--reverse', '--no-merges', '--format=%s', `${last}..HEAD`).split('\n').filter(Boolean);
if (!subjects.length) {
  console.error(`no commit since ${last}: nothing to release`);
  process.exit(1);
}
// The tag's version with the asked part raised by one and the parts below it zeroed.
const bumped = (tag, part) => {
  const [major, minor, patch] = tag.slice(1).split('.').map(Number);
  return part === 'major' ? `${major + 1}.0.0` : part === 'minor' ? `${major}.${minor + 1}.0` : `${major}.${minor}.${patch + 1}`;
};
const version = BUMPS.includes(asked) ? bumped(last, asked) : asked;
execFileSync('npm', ['version', version, '--no-git-tag-version'], { stdio: 'inherit' });
git('add', ...['package.json', 'package-lock.json'].filter((f) => fs.existsSync(f)));
execFileSync('git', ['commit', '--quiet', '-F', '-'], { input: releaseMessage(version, subjects, ref) });
