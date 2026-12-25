// The poll's fetch of each board's branch, and the pushed cards it finds merged (poll-repos.mjs).
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { listBoards, readManifest, readJSON, saveJSON, repoFetchFile } from './boards.mjs';
import { boardRepo, githubFromOrigin } from './board-repo.mjs';
import { ORIGIN_TIMEOUT_MS, originGitBy } from './pull-main.mjs';
import { gitReachFault, remoteFromInput } from './repos.mjs';
import { closeCard, waitForDone } from '../board/close.mjs';
import { hasPR } from '../shared/card-prs.mjs';

const execFileAsync = promisify(execFile);
const gitBy = (run) => async (dir, ...args) => (await run('git', ['-C', dir, ...args], { encoding: 'utf8' })).stdout.trim();

// Fetches the branch of each board that isn't local (board-repo.mjs boardRepo) and writes repo-fetch.json {<route>: {at, ok, error?, hint?}} for the boards it
// fetched, which boards.mjs linksOf reads as each board's repo-fetch link. On a board whose repo is a plain git
// remote, it then moves each pushed card to Done once its branch is merged (settlePushed). routes: only these
// boards, keeping the other boards' records. run: the commands it runs, as try.mjs createTryManager's.
/** @param {{manifest?: any, log?: (...line: any[]) => void, routes?: string[], run?: any}} [options] */
export async function fetchTryBranches({ manifest = readManifest(), log = console.log, routes, run = execFileAsync } = {}) {
  const git = gitBy(run);
  const originGit = originGitBy(run);
  const fetched = routes ? readJSON(repoFetchFile(), {}) : {};
  for (const board of listBoards(manifest)) {
    if (routes && !routes.includes(board.route)) continue;
    try {
      const source = boardRepo(board.route, manifest);
      if (source.local || !source.repo) continue;
      const branch = source.branch || 'main';
      const at = new Date().toISOString();
      const started = Date.now();
      try {
        await originGit(source.repo, 'fetch', '--quiet', '--no-tags', 'origin', `+refs/heads/${branch}:refs/remotes/origin/${branch}`);
        fetched[board.route] = { at, ok: true };
      } catch (e) {
        log(`fetch /${board.route} after ${Date.now() - started} ms: ${e.message}`);
        let github = board.github;
        if (!github && !board.remote) { try { github = githubFromOrigin(await git(source.repo, 'remote', 'get-url', 'origin')); } catch {} }
        fetched[board.route] = { at, ok: false, ...gitReachFault(e.killed ? `git fetch timed out after ${ORIGIN_TIMEOUT_MS / 1000} s` : e.stderr, { github: github || '', remote: board.remote, repo: source.repo }) };
        continue;
      }
      if (board.remote) {
        try { await settlePushed(board, source.repo, branch, log, run); }
        catch (e) { log(`pushed branches /${board.route}: ${e.message}`); }
      }
    } catch (e) { log(`fetch /${board.route} failed: ${e.message}`); }
  }
  saveJSON(repoFetchFile(), fetched);
}

// docs/adr/2026-11-02-1850-a-board-can-work-on-any-git-remote.md: a pushed card (board.mjs item set --pushed) is Done once its
// branch's tip is in the board's branch. One whose branch is gone from the remote with its commits not there waits In
// Review for the owner's Done, once, since a squash merge leaves no trace of the branch (board/close.mjs waitForDone).
async function settlePushed(board, repo, branch, log, run) {
  const git = gitBy(run);
  const originGit = originGitBy(run);
  const open = board.files.flatMap(({ slug, itemFile }) => itemFile.items
    .filter((it) => it.pushed?.branch && !hasPR(it) && it.lane !== 'done')
    .map((it) => ({ key: `${slug}/${it.id}`, branch: it.pushed.branch, waits: Boolean(it.nothing_landed_at) })));
  if (!open.length) return;
  const heads = new Map((await originGit(repo, 'ls-remote', '--heads', 'origin')).split('\n')
    .map((line) => /^([\da-f]+)\trefs\/heads\/(.+)$/.exec(line)).filter(Boolean).map((m) => [m[2], m[1]]));
  const host = remoteFromInput(board.remote)?.host || 'the remote';
  for (const card of open) {
    let tip = heads.get(card.branch);
    if (!tip) { try { tip = await git(repo, 'rev-parse', '--verify', '--quiet', `refs/heads/${card.branch}^{commit}`); } catch {} }
    let merged = false;
    if (tip) { try { await git(repo, 'merge-base', '--is-ancestor', tip, `refs/remotes/origin/${branch}`); merged = true; } catch {} }
    if (!merged && heads.has(card.branch)) continue;
    try {
      if (merged) await closeCard(board.dir, card.key, 'merge', { landed: true, closing: ['branch-merged', { branch: card.branch, into: branch, host }] });
      else if (!card.waits) await waitForDone(board.dir, card.key, ['branch-unmerged', { branch: card.branch, into: branch, host }]);
    } catch (e) { log(`pushed ${card.key}: ${e.message}`); }
  }
}
