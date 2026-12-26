// docs/adr/2026-11-30-1300-a-forks-hub-files-a-merge-upstream-task-for-each-new-release.md
// A fork's side of the hub's npm check (upgrade.mjs): a checkout whose `upstream` remote is lovek4d/kickflip and whose
// origin is another repo (bin/fork.mjs makes one) never pulls from npm. For each newer release npm serves, the hub
// fetches upstream's tag v<x.y.z> into the checkout and files a Merge upstream task (board/cards.mjs
// fileUpstreamMerge) on the board working in it, titled kickflip: ready while the auto update box is on, else in Todo for
// the owner's Start. The board's data/upstream-merges.json, {<version>: {key, at}}, keeps each version's task, so
// a version is filed once, however often the hub checks or restarts.
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { gitAsync } from '../board/git.mjs';
import { listBoards, readState, readManifest, saveJSON, samePath } from './boards.mjs';
import { copyOf } from './base-worktree.mjs';
import { githubFromOrigin } from './repos.mjs';
import { UPSTREAM } from '../bin/fork.mjs';
import { fileUpstreamMerge } from '../board/cards.mjs';

const FETCH_MS = 120_000;
const remote = async (root, name) => {
  const { ok, out } = await gitAsync(root, 'remote', 'get-url', name);
  return ok ? githubFromOrigin(out)?.toLowerCase() ?? null : null;
};
// The tag fetched into root off the hub's event loop, killed past FETCH_MS.
async function fetchTag(root, tag) {
  try {
    await promisify(execFile)('git', ['-C', root, 'fetch', '--quiet', '--no-tags', 'upstream', `+refs/tags/${tag}:refs/tags/${tag}`], { timeout: FETCH_MS });
  } catch (e) {
    throw new Error(`could not fetch ${tag} from upstream: ${(e.stderr || e.message).trim().split('\n').at(-1)}`);
  }
}

// Whether root is a fork's checkout: its upstream remote is lovek4d/kickflip and its origin is not.
export async function forkOf(root) {
  if (!fs.existsSync(path.join(root, '.git'))) return false;
  const [upstream, origin] = await Promise.all([remote(root, 'upstream'), remote(root, 'origin')]);
  return upstream === UPSTREAM && origin !== UPSTREAM;
}

const cardHref = (route, key) => `/${route}/#selectedCard=${encodeURIComponent(key)}`;

// → merge(version) → {version, key, href}: the version's Merge upstream task, filed now or found filed. ready() reads the
// hub's auto update box when the task is filed. Calls for a version still filing share its answer.
export function upstreamMerger({ root, manifest = readManifest, ready }) {
  const filing = new Map();
  async function file(version) {
    const now = manifest();
    const board = listBoards(now).find((b) => { const at = copyOf(now.sites[b.route]); return at && samePath(at, root); });
    if (!board) throw new Error(`no board works in ${root}; run kickflip init --fork`);
    const record = path.join(board.dir, 'data', 'upstream-merges.json');
    const filed = readState(record, {})[version];
    if (filed) return { version, key: filed.key, href: cardHref(board.route, filed.key) };
    const tag = `v${version}`;
    await fetchTag(root, tag);
    const key = await fileUpstreamMerge(board.dir, board.files[0].slug, { version, ready: ready() });
    saveJSON(record, { ...readState(record, {}), [version]: { key, at: new Date().toISOString() } });
    return { version, key, href: cardHref(board.route, key) };
  }
  return (version) => {
    if (!filing.has(version)) filing.set(version, file(version).finally(() => filing.delete(version)));
    return filing.get(version);
  };
}
