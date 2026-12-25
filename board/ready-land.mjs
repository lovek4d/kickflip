// [Only the board's land pass starts a land](../docs/adr/2026-12-21-2345-only-the-boards-land-pass-starts-a-land.md)
// A finished build made ready to land, and the words its land closes the card with. `builder done` with nothing to
// verify and a typed `land` store the build as finished here, and `builder verified` as verified (runs.mjs verifyCalls);
// the board server's land pass (land-pass.mjs launchLanders) then runs `land run <file/id>` for it (landReady).
import { actorNow, asActor, BOARD } from './actor.mjs';
import { byLatestRun } from './agent-kinds.mjs';
import { BoardError, fail } from './checks.mjs';
import { cardName, messageText, setItem, shownCard } from './cards.mjs';
import { blockWordsOf } from './domain.mjs';
import { readItem } from './done-archive.mjs';
import { editRecord } from './edit-item.mjs';
import { checkReady, finishCard } from './finish.mjs';
import { checkCallsVerified } from './hand-back-calls.mjs';
import { refuseLanding } from './land-marker.mjs';
import { landTo, settledLand } from './land-moves.mjs';
import { isBuild, newestReady } from './land-records.mjs';
import { WAITING } from './land-state.mjs';
import { checkClose } from './questions.mjs';
import { builderFile, builderFiles, readRecord } from './runs.mjs';

// The card's records, each {file, record}.
async function recordsOf(site, key) {
  const { source, item } = await readItem(site, key);
  const files = await builderFiles(source.dir, item.id);
  return (await Promise.all(files.map(async (file) => ({ file, record: await readRecord(file) })))).filter((r) => r.record);
}

// What the command that made the card's build ready prints: the board lands it, and where its outcome shows.
export async function queuedWords(site, key) {
  const blocked = blockWordsOf(await shownCard(site, key));
  return `ready to land; the board lands it ${blocked ? `once nothing blocks it (blocked ${blocked})` : 'next'}, and its outcome comes as its thread line: item thread ${key}`;
}

// Whether the land pass can land the card: its build's record keeps a worktree.
const landsByPass = async (site, key) => (await recordsOf(site, key)).some(({ record }) => isBuild(record) && record.worktree?.path);

// `land` on the board at site: the card's build made ready (readyLand), its owner step and check stored on the card first.
// A build with no worktree on its records, or one in another folder (repo, dir), is no card of the pass's, so it lands here.
/** @param {string} site @param {string} key @param {{text: string, ownerStep?: string, check?: string, repo?: string, dir?: string}} f */
export async function typedLand(site, key, { text, ownerStep, check, repo, dir }) {
  if (repo || dir || !await landsByPass(site, key)) return asActor(BOARD, () => finishCard(site, key, { text, ownerStep, check, repo, dir }));
  await checkClose(site, key, text, ownerStep, check);
  if (ownerStep !== undefined) await setItem(site, key, { ownerStep, check });
  return readyLand(site, key, { text });
}

// The card's finished build, its record agent's or its newest, stored as ready to land with text, the card's closing
// line, and title, the landed commit's subject; every build record on it closes. Refuses first what a land refuses at
// once, so the build's own builder fixes it while its record is open. → {said, lines}
/** @param {string} site @param {string} key @param {{agent?: string, text: string, title?: string}} finish */
export async function readyLand(site, key, { agent, text, title }) {
  messageText(text);
  await checkClose(site, key, text);
  await checkCallsVerified(site, key);
  refuseLanding(await cardName(site, key));
  await checkReady(site, key, { title, text });
  const built = (await recordsOf(site, key)).filter(({ record }) => isBuild(record)).sort((a, b) => byLatestRun(a.record, b.record));
  const file = agent === undefined ? built.at(-1).file : await builderFile(site, key, undefined, agent);
  await editRecord(file, (record) => { record.finished = { at: new Date().toISOString(), text, by: actorNow(), ...(title === undefined ? {} : { title }) }; });
  // The land is stored before the records close, so the closed build never reads as waiting for the orchestrator's check.
  await landTo(site, key, 'verified');
  const { lines } = await setItem(site, key, { handBack: true });
  return { said: await queuedWords(site, key), lines };
}

// `land run <file/id>`, which the land pass alone runs: the land of the card's build that waits, closing the card with
// the words it was made ready with. A refusal resumes the build's own builder with it (finish.mjs finishCard's resume).
// On a build its builder handed off it runs the build's check instead (build-check.mjs checkBuild). Both write their
// lines as the board's, but an agent's closing words stay that agent's
// ([A land's lines are the board's](../docs/adr/2026-12-24-0140-a-lands-lines-are-the-boards.md)).
export const landReady = (site, key) => asActor(BOARD, () => landWaiting(site, key));
async function landWaiting(site, key) {
  const land = await settledLand(site, key);
  if (land?.state === 'checking') return (await import('./build-check.mjs')).checkBuild(site, key, land);
  if (!WAITING.includes(land?.state)) fail(`${await cardName(site, key)} has no build waiting to land`);
  const { record, mark } = newestReady((await recordsOf(site, key)).map((r) => r.record));
  const { text, note, title = record.title, by } = record[mark];
  try {
    return await finishCard(site, key, { text: text ?? note ?? 'Judgment calls verified.', title, resume: true, closedBy: by?.run && by });
  } catch (e) {
    if (e.resumes) throw new BoardError(`${e.message}\nThe board resumes its builder with that.`);
    throw e;
  }
}

// The card's build waits to land afresh, so the land after what holds it now is a first launch (land-records.mjs
// landRound). text is the running land's, for a build held for the owner's Merge since before finishes were kept.
export async function restampReady(site, key, text) {
  const records = await recordsOf(site, key);
  const { record, mark } = newestReady(records.map((r) => r.record)) ?? { record: records.find((r) => isBuild(r.record)).record, mark: 'finished' };
  const { file } = records.find((r) => r.record === record);
  await editRecord(file, (now) => { now[mark] = { text, ...now[mark], at: new Date().toISOString() }; });
}
