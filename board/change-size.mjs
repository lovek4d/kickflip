// [A big build becomes a stack of PRs after it's built](../docs/adr/2026-12-31-2130-a-big-build-becomes-a-stack-of-prs-after-its-built.md)
// How many lines of a change cost a reviewer something: those it adds and removes, without the tests, the lock and
// generated files, and the lines git reads as moved.
import { gitAsync } from './git.mjs';
import { fail } from './checks.mjs';

const TEST = /(^|\/)(tests?|__tests__|__mocks__|__snapshots__|fixtures|specs?|e2e|cypress)\/|[._-](test|spec)s?\.[^/]+$|(^|\/)test_[^/]+\.py$|Tests?\.(java|kt|swift|cs)$|\.snap$/;
const LOCK = /(^|\/)(package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|deno\.lock|Cargo\.lock|Gemfile\.lock|composer\.lock|poetry\.lock|uv\.lock|Pipfile\.lock|go\.sum|Podfile\.lock|Package\.resolved|flake\.lock|gradle\.lockfile)$/;
const GENERATED = /(^|\/)(node_modules|vendor|dist|generated|__generated__)\/|\.min\.(js|css)$|\.(js|css)\.map$|\.generated\.[^/]+$|[._]pb\.(go|js|ts)$|_pb2(_grpc)?\.py$|\.g\.dart$/;
// Whether the file at path in the repo counts, by its name alone.
export const countsByName = (path) => ![TEST, LOCK, GENERATED].some((kind) => kind.test(path));

// A line of each kind in git's diff by the colour given to it: only an added or removed line that didn't move has COUNTED.
const COUNTED = '\x1b[32m', MOVED = '\x1b[34m';
const MOVED_COLORS = ['oldMoved', 'newMoved'].flatMap((name) => ['-c', `color.diff.${name}=blue`]);
const COLORS = ['-c', 'color.diff.old=green', '-c', 'color.diff.new=green', ...MOVED_COLORS, '-c', 'color.diff.meta=normal', '-c', 'color.diff.frag=normal', '-c', 'color.diff.func=normal', '-c', 'color.diff.context=normal', '-c', 'color.diff.whitespace=normal'];

async function read(dir, ...args) {
  const r = await gitAsync(dir, ...args);
  if (!r.ok) fail(`can't measure the change in ${dir}: ${r.err}`);
  return r.out;
}

// The counted lines of the change from the commit base to the commit head in the repo at dir. A file its repo marks
// linguist-generated is left out with the others.
/** @param {string} dir @param {string} base @param {string} head */
export async function countedLines(dir, base, head) {
  const files = (await read(dir, 'diff', '--name-only', '--no-renames', '-z', base, head)).split('\0').filter(Boolean);
  const named = files.filter(countsByName);
  if (!named.length) return 0;
  const marked = (await read(dir, 'check-attr', '-z', 'linguist-generated', '--', ...named)).split('\0');
  const generated = new Set(named.filter((_, i) => ['set', 'true'].includes(marked[i * 3 + 2])));
  const counted = named.filter((file) => !generated.has(file));
  if (!counted.length) return 0;
  const diff = await read(dir, '--literal-pathspecs', ...COLORS, 'diff', '--color=always', '--color-moved=blocks', '--no-ext-diff', '--no-textconv', '-M', '--unified=0', base, head, '--', ...counted);
  return diff.split('\n').filter((line) => line.startsWith(COUNTED) && !line.startsWith(MOVED)).length;
}
