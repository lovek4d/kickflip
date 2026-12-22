// `builder done` and the PR body a build keeps, apart from the other board commands (commands.mjs), which load this
// when one of them runs.
import fs from 'node:fs';
import path from 'node:path';
import * as store from './store.mjs';
import * as runs from './runs.mjs';
import { BoardError, fail } from './checks.mjs';
import { readJSON, writeJSON } from './files.mjs';
import { launchLives, pidAlive } from './headless.mjs';
import { UsageError } from './command-flags.mjs';
import { LANDER } from './domain.mjs';
import { beside, ownsBuild } from './agent-kinds.mjs';
import { parseKey, setItem } from './cards.mjs';
import { pageFiles } from './affected.mjs';
import { endLand } from './land-moves.mjs';
import { builderRepo } from './worktree.mjs';

const finish = () => import('./finish.mjs');
const readInput = (file) => fs.readFileSync(file === '-' ? 0 : file, 'utf8');

// docs/adr/2026-11-24-0300-a-builder-writes-its-prs-body-by-the-repos-pr-guide.md: --body-file is the draft PR's body,
// kept for the finish that puts it on the card's PR.
export async function keepBody(site, key, file, f) {
  if (!site || f.dir) throw new UsageError('--body-file goes on a board task: pass --site, not --dir');
  if ((f.agent ?? 'main') !== 'main') throw new UsageError("--body-file goes on the build's own done, not a helper's");
  const body = readInput(file);
  if (!body.trim()) throw new BoardError(`--body-file ${file} is empty: write the PR's body there`);
  await store.refuseCites(site, [body]);
  await store.keepPRBody(site, key, body);
}

// A main build's hand-back, for its calls or its page change, runs its own tests and the repo's checks first (finish.mjs
// testHandBack): [A hand-back runs the change's own tests and the repo checks](../docs/adr/2026-12-22-0515-a-hand-back-runs-the-changes-own-tests-and-the-repo-checks.md).
export async function builderDone(site, key, { 'owner-step': ownerStep, check, text, title, risk, summary, 'body-file': bodyFile, ...f }) {
  if (risk !== undefined && (!site || f.dir)) throw new UsageError('--risk goes on a board task: pass --site, not --dir');
  if (risk !== undefined) await store.setItem(site, key, { risk });
  if (ownerStep !== undefined && (!site || f.dir)) throw new UsageError('--owner-step goes on a board task: pass --site, not --dir');
  if (ownerStep === '') throw new UsageError('--owner-step takes the step; item set --owner-step "" takes a step off');
  if (check !== undefined && ownerStep === undefined) throw new UsageError('--check goes with --owner-step: it is the code check that closes the task once the step is done');
  if (ownerStep !== undefined) await store.setItem(site, key, { ownerStep, check });
  const onBoard = site && !f.dir;
  if (onBoard && ownsBuild(f.agent ?? 'main')) await store.refuseNews(site, key);
  if (onBoard) await store.refuseDetached(site, key, f, (await import('./detached.mjs')).detachedIn);
  if (summary !== undefined && !onBoard) throw new UsageError('--summary goes on a board task: pass --site, not --dir');
  if (onBoard) await store.recordSummary(site, key, summary, f);
  if (bodyFile !== undefined) await keepBody(site, key, bodyFile, f);
  const tested = testedThenNews(site, key, f.agent ?? 'main');
  const handed = onBoard && await store.handBackCalls(site, key, f, tested);
  if (handed) return handed;
  if (onBoard && f.next === undefined && await finishesCard(site, key, f)) {
    if (text === undefined) throw new BoardError(`builder done finishes ${key}: pass --text "<what you checked>", or --next "<what happens next>" to stop without finishing`);
    const page = await handBackPage(site, key, f.agent, tested);
    if (page) return page;
    // A rebase or CI fix run pushes to the card's open PR itself: that is no land, and the land pass never sees it.
    if (await pushesToPR(site, key, f.agent)) return (await finish()).finishCard(site, key, { text, ownerStep, title, news: true });
    return (await import('./ready-land.mjs')).readyLand(site, key, { agent: f.agent ?? 'main', text, title });
  }
  return runs.finish(site, key, { ...f, text }, { usage: UsageError });
}

// docs/adr/2026-11-04-1611-finishing-a-build-is-one-step.md
// Whether `builder done` from agent finishes the card (ready-land.mjs readyLand): the main build's or lander's open record
// that keeps a worktree. Refuses while another agent's record on the card is open, other than an install build or a
// planner beside the build (agent-kinds.mjs beside), since
// finishing closes every record: the other build's (main or lander) whose run still lives (its process, or its launch
// claim) holds the card, and this run stops ([One run holds a card at a time](../docs/adr/2026-12-15-2245-one-run-holds-a-card-at-a-time.md));
// any other is closed with its own builder done.
async function finishesCard(site, key, { agent = 'main' }) {
  if (!ownsBuild(agent)) return false;
  const file = await runs.builderFile(site, key, undefined, agent);
  const record = await runs.readRecord(file);
  if (!record?.started || record.done || !record.worktree?.path) return false;
  const { id } = parseKey(key);
  for (const other of await runs.builderFiles(path.dirname(path.dirname(file)), id)) {
    const r = other === file ? null : await readJSON(other, null);
    if (!r?.started || r.done || r.kind === 'install' || beside(r)) continue;
    const name = path.basename(other, '.json').slice(String(id).length + 1) || 'main';
    const pid = r.session?.pid;
    if (ownsBuild(name) && (pidAlive(pid) || launchLives(site, key, name))) {
      fail(`builder done would finish ${key} while its ${r.label ?? 'Builder'} (agent ${name}${Number.isInteger(pid) ? `, pid ${pid}` : ''}) still runs on it; one run holds a card at a time, so stop with builder done ${key} --next "<what happens next>" and leave the card to that run`);
    }
    fail(`builder done would finish ${key} while agent ${name} is still open; run builder done ${key} --agent ${name} first`);
  }
  return true;
}

// The card's own build's hand-back step before its records close, its builder's or lander's: run (its tests, finish.mjs testHandBack),
// then refuse, delivering it, the news that reached the build while they ran, as builder done's start refuses what
// came before, so words the orchestrator passed to the running builder never close unread with the build.
// [A resume marked on a lander's record is the card's run](../docs/adr/2026-12-14-1928-a-resume-marked-on-a-landers-record-is-the-cards-run.md)
export const testedThenNews = (site, key, agent, run = async () => (await finish()).testHandBack(site, key)) => async () => {
  if (!ownsBuild(agent)) return;
  await run();
  await store.refuseNews(site, key);
};

const PUSHES = [runs.REBASE_LABEL, runs.FIX_LABEL];
const pushesToPR = async (site, key, agent) => PUSHES.includes((await runs.readRecord(await runs.builderFile(site, key, undefined, agent))).label);

// docs/adr/2026-12-01-2240-a-page-change-waits-for-its-final-visual-before-it-lands.md
// `builder done`'s hand-back, with no calls, for a build that changes the page (affected.mjs pageFiles): once tested
// passes, its records close as handed back with the Next the orchestrator's check asks for, and `builder verified`
// lands it. A lander's, rebase run's or CI fix's done, and a build verified once already, land what the verification
// let through. → {lines}, or null when the build touches no page file or is verified already.
async function handBackPage(site, key, agent, tested) {
  const file = await runs.builderFile(site, key, undefined, agent);
  const record = await runs.readRecord(file);
  if (record.verified || [LANDER, ...PUSHES].includes(record.label)) return null;
  const tree = await runs.recordedWorktree(site, key);
  const { base, remote } = builderRepo(site, { repo: tree.repo, id: parseKey(key).id });
  const files = pageFiles(tree.path, remote ? `refs/remotes/origin/${base}` : `refs/heads/${base}`);
  if (!files.length) return null;
  await tested();
  // A finish from before the build changed the page no longer stands for it.
  const { finished: _, ...unfinished } = await runs.readRecord(file);
  await writeJSON(file, unfinished);
  const next = `Check the build, then run builder verified ${key}`;
  const set = await setItem(site, key, { handBack: true, next });
  await endLand(site, key);
  return { lines: [`handed back for the orchestrator's check: ${files.join(', ')}; Next "${next}"`, ...set.lines] };
}
