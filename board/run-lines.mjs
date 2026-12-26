// The status lines an agent's run writes to its card's thread: its progress, a test run's and Claude's login error.
import { byLatestRun, builds, HELPER, ownsBuild, plans, runWord } from './agent-kinds.mjs';
import { modelName } from './agent-names.mjs';
import { appendThreadLine, loadToChange, parseKey, readThreadLog, threadFile } from './cards.mjs';
import { fail } from './checks.mjs';
import { LOGGED_OUT_WORDS } from './domain.mjs';
import { stageOf } from './run-steps.mjs';
import { builderFile, builderFiles, readRecord } from './runs.mjs';
import { placed, spoken } from '../shared/refs.mjs';

// A status line lives only in the item's thread, as {kind: 'status'} (domain.mjs builderOf reads it). A progress line
// keeps its phase and reads its stage (run-steps.mjs stageOf), "Working: <detail>", or "Codex working: <detail>" for an agent
// other than main, named by its kind, or by its name for a helper ("Tests working: <detail>"). A line that repeats the thread's last status line is skipped.
// A planner's line is marked planner and led by its run's word, whichever agent it runs as ("Prototyping: …", or
// "Running /name: …" for one running the owner's skill)
// (docs/adr/2026-11-03-1551-planners-and-implementers-are-two-kinds-of-agent.md,
// docs/adr/2026-11-04-0131-every-new-task-is-grilled-or-prototyped-at-once.md).
// detail may place refs (shared/refs.mjs Said), which the line keeps beside its words.
/** @param {any} site @param {string} key @param {string | undefined} agent @param {any} builder
 *  @param {{phase?: string, detail: any}} words @param {string} ts @param {any} [marks] */
export async function statusToThread(site, key, agent = 'main', builder, { phase, detail }, ts, { live = false, test, failed, waitFor, hostBusy } = {}) {
  const planner = plans(builder);
  const who = planner || ownsBuild(agent) ? '' : builder.kind === HELPER ? agent : modelName(builder) || builder.kind || agent;
  const head = planner ? runWord({ kind: builder.kind, skill: builder.brief?.skill }) : [who, stageOf({ phase, test, live })].filter(Boolean).join(' ');
  const repeat = new RegExp(`^(?:${head}|${phase ?? head})\\s*:?\\s+`, 'i');
  const { text: words, refs } = placed(detail);
  const text = head ? `${head[0].toUpperCase()}${head.slice(1)}: ${words.replace(repeat, '')}` : words;
  const last = (await readThreadLog(threadFile(site, key))).filter((m) => m.kind === 'status').pop();
  if (last && spoken({ text: last.text, refs: last.refs ?? [] }) === spoken({ text, refs })) return;
  await appendThreadLine(site, key, { ts, who: 'claude', kind: 'status', run: builder.started, ...(phase ? { phase } : {}), ...(planner ? { planner: true } : {}), ...(live ? { live: true } : {}), ...(test ? { test } : {}), ...(failed !== undefined ? { failed } : {}), ...(waitFor ? { waitFor } : {}), ...(hostBusy ? { hostBusy } : {}), text, ...(refs.length ? { refs } : {}) });
}

// The thread's status line for a card whose open run ended on Claude's login error: LOGGED_OUT_WORDS, once until another
// status line follows it (statusToThread skips a repeat of the last one).
export async function noteLoggedOut(site, key) {
  const { source } = await loadToChange(site, key);
  const records = await Promise.all((await builderFiles(source.dir, parseKey(key).id)).map((f) => readRecord(f)));
  const run = records.filter((r) => r?.started && !r.done && r.session?.log).sort((a, b) => Number(builds(b)) - Number(builds(a)))[0];
  if (run) await statusToThread(site, key, 'main', run, { detail: LOGGED_OUT_WORDS }, new Date().toISOString());
}

// The card's newest build record, a lander's included: a lander's run folds into the build it lands (sectionOf),
// and after a failed land its record is the card's only live one. A status line written with no run while a record is
// open would draw loose, so that is an error; with no record open there is no run to keep (a card never built).
/** @returns {Promise<any>} */
export async function newestBuild(site, key) {
  const { source } = await loadToChange(site, key);
  const records = (await Promise.all((await builderFiles(source.dir, parseKey(key).id)).map((f) => readRecord(f)))).filter((r) => r?.started);
  const build = records.filter(builds).sort(byLatestRun).at(-1);
  if (!build && records.some((r) => !r.done)) fail(`${key} has an open run but no build to keep a status line's run`);
  return build ?? {};
}

// docs/adr/2026-11-13-2030-a-test-run-reports-live-lines-the-thread-does-not-show.md
// A test run's words for a card, under phase (a builder's building, a land's landing): {start, update, end}, each
// writing words as the card's newest status line, on the run of agent, else its newest build. The
// start and result stay in the thread; an update is a live line, which keeps a running build from reading stale but
// isn't shown there.
/** @param {any} site @param {string} key @param {{phase?: string, agent?: string}} of */
export async function testReport(site, key, { phase, agent }) {
  const record = agent ? await readRecord(await builderFile(site, key, '', agent)) : await newestBuild(site, key);
  // Each line keeps its part of the run (test), the result how many failed and a land's wait its place (waitFor), for
  // the live line (domain.mjs builderOf); a wait's update (busy) is no part of the run, and hostBusy marks the wait for a
  // busy host to ease (board-hold.mjs).
  const say = (test) => async (words, { failed, busy = false, waitFor, hostBusy } = /** @type {any} */ ({})) => {
    await statusToThread(site, key, agent, record, { phase, detail: words }, new Date().toISOString(), { live: test === 'update', test: busy ? undefined : test, failed, waitFor, hostBusy });
  };
  return { start: say('start'), update: say('update'), end: say('end') };
}
