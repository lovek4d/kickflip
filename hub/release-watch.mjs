// docs/adr/2026-11-18-0200-a-release-card-waits-in-in-review-until-its-release-is-published.md
// The release watch, run on each of the hub's checks (github.mjs checkGitHub): every landed card holding a release not
// yet published (board/cards.mjs keeps it from the land) gets its release's state read, once however many boards show
// it, and board/cards.mjs markRelease writes each change. Published asks the owner for Done. The board's release script
// says the state while its release-status setting is on
// (docs/adr/2026-12-21-0720-a-release-script-reports-its-releases-state.md); off, the tag's push runs on the board's
// GitHub repo and npm do. A read that can't run leaves the card as it is and says so in failed.
import { wavesDir } from './boards.mjs';
import { execArgv, runCheck } from '../shared/owner-check.mjs';
import { markRelease } from '../board/cards.mjs';
import { releaseStatus, reportsStatus } from '../board/release.mjs';
import { builderRepo } from '../board/worktree.mjs';
import { firstFailingTest, runsVerdict } from '../shared/ci-runs.mjs';

const RUN_FIELDS = 'databaseId,workflowName,status,conclusion,url,createdAt';

// The runs the tag started (../shared/ci-runs.mjs runsVerdict) → markRelease's found: publishing while none shows or one
// runs, or while npm lacks the version of a release that names a package; a failed run's failure is its first failing
// test. A cancelled run fails the release too: no newer push replaces a tag's run.
async function readGitHub(repo, release, exec) {
  const runs = JSON.parse(await exec('gh', ['run', 'list', '--repo', repo, '--branch', release.tag, '--event', 'push', '--limit', '20', '--json', RUN_FIELDS]) || '[]');
  const { state, run } = runsVerdict(runs);
  const publishing = { state: 'publishing', url: run?.url, words: release.state === 'failed' ? 'its run is rerunning' : 'its tag has a run' };
  if (state === 'none' || state === 'running') return publishing;
  if (state === 'cancelled') return { state: 'failed', url: run.url, failure: 'its run was cancelled' };
  if (state === 'failed') {
    // The log is read once per failed run: a card already showing this run's failure keeps it.
    const failure = release.state === 'failed' && release.url === run.url ? release.failure ?? null
      : firstFailingTest(await exec('gh', ['run', 'view', String(run.databaseId), '--repo', repo, '--log-failed']));
    return { state: 'failed', url: run.url, failure };
  }
  if (!release.pkg) return { state: 'published', url: run.url };
  const npm = await runCheck({ name: 'npm', args: [release.pkg, release.version] }, { exec });
  return npm.passed ? { state: 'published', url: run.url, target: 'npm' } : publishing;
}

// → markRelease's found, or null for a release nothing can read: no status and no GitHub repo.
async function readRelease(board, repo, item, exec) {
  const { release } = item;
  const { dir } = builderRepo(board.dir, { id: item.id }).lands;
  const found = reportsStatus(board.dir)
    ? { words: 'its release script says so', ...await releaseStatus(board.dir, dir, release.version, item.landed_sha, { exec }) }
    : repo ? await readGitHub(repo, release, exec) : null;
  if (!found) return null;
  // A release whose land left the tag to the owner (Run release script off) stays untagged until there is a run or link.
  const state = found.state === 'publishing' && release.state === 'untagged' && !found.url ? 'untagged' : found.state;
  return { ...found, state, url: found.url ?? release.url };
}

// boards: boards.mjs listBoards. failed: the check's failure list. exec: execArgv, or a test's stand-in.
export async function runReleaseWatch(boards, failed, { exec = execArgv } = {}) {
  const read = new Set();
  for (const board of boards) {
    for (const { slug, itemFile } of board.files) {
      for (const item of itemFile.items) {
        const release = item.release;
        if (!release || release.state === 'published' || item.lane !== 'done') continue;
        const id = JSON.stringify([board.kind === 'waves' ? wavesDir() : board.dir, slug, item.id, release.version]);
        if (read.has(id)) continue;
        read.add(id);
        const key = `${slug}/${item.id}`;
        let found;
        try { found = await readRelease(board, board.github || itemFile.repo, item, exec); } catch (e) {
          failed.push(`${board.route}: could not read ${key}'s release ${release.version}: ${e.message}`);
          continue;
        }
        if (!found) continue;
        try { await markRelease(board.dir, key, release.version, found); }
        catch (err) { failed.push(`${board.route}: could not mark ${key}'s release ${release.version} ${found.state} (${err.message})`); }
      }
    }
  }
}
