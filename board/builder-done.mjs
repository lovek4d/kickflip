// `builder done` and the PR body a build keeps, apart from the other board commands (commands.mjs), which load this
// when one of them runs.
import fs from 'node:fs';
import path from 'node:path';
import * as store from './store.mjs';
import * as runs from './runs.mjs';
import { BoardError, fail } from './checks.mjs';
import { editJSON, readJSON } from './files.mjs';
import { launchHolds } from './headless.mjs';
import { startedAs } from '../hub/live.mjs';
import { UsageError } from './command-flags.mjs';
import { LANDER } from './domain.mjs';
import { beside, ownsBuild } from './agent-kinds.mjs';
import { buildersCommands } from './brief-commands.mjs';
import { parseKey } from './cards.mjs';
import { cardPR } from './card-pr.mjs';
import { pageFiles } from './affected.mjs';
import { missingHeadings } from './pr-guide.mjs';
import { handOff, pushesToPR, recordSummary } from './hand-back-calls.mjs';
import { handingBack } from './land-marker.mjs';
import { unverifiedCalls } from './land-records.mjs';
import { builderRepo, startRef } from './worktree.mjs';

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
  // docs/adr/2027-01-01-1430-a-prs-body-keeps-every-heading-of-the-repos-template.md
  if ((await store.readBoardSettings(site)).prs) {
    const lacks = missingHeadings((await runs.recordedWorktree(site, key))?.path, body);
    if (lacks) throw new BoardError(`--body-file ${file} lacks ${lacks.missing.map((h) => `\`## ${h}\``).join(', ')} of the repo's PR template, ${lacks.template}: read the template and rewrite the body under every one of its headings`);
  }
  await store.keepPRBody(site, key, body);
}

// A main build's done with no --body-file, refused where the task's new PR would open with --text as its body in place
// of the repo's template. A rebase or fix run pushes to an open PR, and a kept body is the PR's.
async function refuseNoBody(site, key, agent = 'main') {
  if (agent !== 'main' || !(await store.readBoardSettings(site)).prs) return;
  const record = await recordOf(site, key);
  if (!record?.started || record.done || !record.worktree?.path || pushesToPR(record)) return;
  const needed = missingHeadings(record.worktree.path, '');
  if (!needed || await cardPR(site, key) || await store.keptPRBody(site, key) !== null) return;
  const flag = buildersCommands(record.kind).flag('builder done', 'body-file', '<path>');
  throw new BoardError(`the repo's PR guide is its template, ${needed.template}, and a new PR's body would be --text alone: read the template, write the body to a file under every one of its headings and pass ${flag}`);
}

// --split-file is the split agent's answer, checked and kept (split-build.mjs takeSplit) before its record closes.
async function keepSplit(site, key, file, f) {
  if (!site || f.dir) throw new UsageError('--split-file goes on a board task: pass --site, not --dir');
  let given;
  try { given = JSON.parse(readInput(file)); } catch (e) { throw new BoardError(`--split-file ${file} isn't JSON: ${e.message}`); }
  await (await import('./split-build.mjs')).takeSplit(site, key, f.agent ?? 'main', given);
}

// A main build with calls or a page change is handed off here with no test run, and the board checks it: [A builder hands
// off at once, and the board checks the build](../docs/adr/2026-12-22-1130-a-builder-hands-off-at-once-and-the-board-checks-the-build.md).
export async function builderDone(site, key, flags) {
  const run = () => done(site, key, flags);
  // A stop (--next) tests and pushes nothing, so a hand-back under way doesn't refuse it.
  if (!site || flags.dir || flags.next !== undefined || !pushesToPR(await recordOf(site, key, flags.agent))) return run();
  return handingBack(await store.cardName(site, key), run);
}

async function done(site, key, { 'owner-step': ownerStep, check, text, title, risk, summary, calls, 'body-file': bodyFile, 'split-file': splitFile, ...f }) {
  if (risk !== undefined && (!site || f.dir)) throw new UsageError('--risk goes on a board task: pass --site, not --dir');
  if (risk !== undefined) await store.setItem(site, key, { risk });
  if (ownerStep !== undefined && (!site || f.dir)) throw new UsageError('--owner-step goes on a board task: pass --site, not --dir');
  if (ownerStep === '') throw new UsageError('--owner-step takes the step; item set --owner-step "" takes a step off');
  if (check !== undefined && ownerStep === undefined) throw new UsageError('--check goes with --owner-step: it is the code check that closes the task once the step is done');
  if (ownerStep !== undefined) await store.setItem(site, key, { ownerStep, check });
  const onBoard = site && !f.dir;
  if (onBoard && ownsBuild(f.agent ?? 'main')) await store.refuseNews(site, key);
  if (onBoard) await store.refuseDetached(site, key, f, (await import('./detached.mjs')).detachedIn);
  if ((summary !== undefined || calls !== undefined) && !onBoard) throw new UsageError(`${summary !== undefined ? '--summary' : '--calls'} goes on a board task: pass --site, not --dir`);
  if (onBoard) await recordSummary(site, key, { summary, calls, title }, f);
  if (bodyFile !== undefined) await keepBody(site, key, bodyFile, f);
  else if (onBoard && f.next === undefined) await refuseNoBody(site, key, f.agent);
  if (onBoard && f.next === undefined) await testPushRun(site, key, f.agent);
  const handed = onBoard && await store.handBackCalls(site, key, f);
  if (handed) return handed;
  if (onBoard && f.next === undefined && await finishesCard(site, key, f)) {
    if (text === undefined) {
      const c = buildersCommands((await recordOf(site, key, f.agent)).kind);
      throw new BoardError(`${c.named('builder done')} finishes ${key}: pass ${c.flag('builder done', 'text', '<what you checked>')}, or ${c.flag('builder done', 'next', '<what happens next>')} to stop without finishing`);
    }
    store.agentMessage(text);
    const page = await handOffPage(site, key, f.agent);
    if (page) return page;
    // A rebase or CI fix run pushes to the card's open PR itself: that is no land, and the land pass never sees it.
    if (pushesToPR(await recordOf(site, key, f.agent))) return (await finish()).finishCard(site, key, { text, ownerStep, title, news: true });
    return (await import('./ready-land.mjs')).readyLand(site, key, { agent: f.agent ?? 'main', text, title });
  }
  if (splitFile !== undefined) await keepSplit(site, key, splitFile, f);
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
    if (ownsBuild(name) && ((pid && await startedAs(r.session) !== false) || await launchHolds(site, key, name))) {
      fail(`builder done would finish ${key} while its ${r.label ?? 'Builder'} (agent ${name}${Number.isInteger(pid) ? `, pid ${pid}` : ''}) still runs on it; one run holds a card at a time, so stop with builder done ${key} --next "<what happens next>" and leave the card to that run`);
    }
    fail(`builder done would finish ${key} while agent ${name} is still open; run builder done ${key} --agent ${name} first`);
  }
  return true;
}

// The tests of a rebase or CI fix run (pushesToPR) that hands back calls, run in its own command before its record is
// read for the hand-back; then the news that reached the run meanwhile refuses it, delivering it, so words the
// orchestrator passed to the running builder never close unread with it.
async function testPushRun(site, key, agent) {
  const record = await recordOf(site, key, agent);
  if (record?.done || !pushesToPR(record) || !unverifiedCalls(record).length) return;
  await (await finish()).testHandBack(site, key);
  await store.refuseNews(site, key);
}
const recordOf = async (site, key, agent = 'main') => runs.readRecord(await runs.builderFile(site, key, undefined, agent));

// docs/adr/2026-12-01-2240-a-page-change-waits-for-its-final-visual-before-it-lands.md
// `builder done`'s hand-off, with no calls, for a build that changes the page (affected.mjs pageFiles): the board checks
// it (hand-back-calls.mjs handOff), then the orchestrator, and `builder verified` lands it. A lander's, rebase run's or
// CI fix's done, and a build verified once already, land what the verification let through. → {lines}, or null when the
// build touches no page file or is verified already.
async function handOffPage(site, key, agent) {
  const file = await runs.builderFile(site, key, undefined, agent);
  const record = await runs.readRecord(file);
  if (record.verified || record.label === LANDER || pushesToPR(record)) return null;
  const tree = await runs.recordedWorktree(site, key);
  const files = pageFiles(tree.path, startRef(builderRepo(site, { repo: tree.repo, dir: tree.path, id: parseKey(key).id })));
  if (!files.length) return null;
  // A finish from before the build changed the page no longer stands for it.
  await editJSON(file, (current) => { delete current.finished; });
  const { lines } = await handOff(site, key, `Check the build, then run builder verified ${key}`);
  return { lines: [`it changes the page, so the orchestrator checks it before it lands: ${files.join(', ')}`, ...lines] };
}
