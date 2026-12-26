// [One line runs from an agent's brief to its merge](../docs/adr/2026-12-26-0430-one-line-runs-from-an-agents-brief-to-its-merge.md)
// The step a handed-off build is verified at, as the task's live line and its run's row read it (land-step.mjs
// shownLand), and a running build's land as its live line reads it (domain.mjs builderOf).
import { HUB, WAIT_LINES, hubLine } from './hub-lines.mjs';
import { retestWords } from './land-state.mjs';
import { pidAlive } from '../shared/process-tree.mjs';
import { saying, withRefs } from '../shared/refs.mjs';

/** @type {Record<string, (at: string, retry?: boolean) => string>} */
const WAITS = {
  'test-waiting': (at, retry) => `waiting to test${retry ? ' again' : ''} · ${at}`,
  'land-waiting': (at) => `waiting to merge · ${at} merges first`,
};
export const byTime =(a, b) => String(a.ts).localeCompare(String(b.ts));
// thread is a card's lines as cards.mjs readThreadLog reads them, a wait line whose land recorded its end marked over.
// → the ts of the wait lines whose wait is over, by that mark or by the land's process gone.
export const waitsOver = (thread) => new Set(thread.filter((m) => m.kind === HUB && WAIT_LINES.includes(m.line) && (m.over || !pidAlive(m.pid))).map((m) => m.ts));
// Whether a land's test wait on thread, a card's stored lines, is a retry: the newest test result there
// (run-lines.mjs testReport's {test: 'end', failed}) is a land's, and it failed.
export function landRetry(thread) {
  const end = thread.filter((m) => m.kind === 'status' && m.test === 'end').sort(byTime).pop();
  return end?.phase === 'landing' && end.failed > 0;
}
// Whether m is a move of a land's test wait: a live status line holding its new place (finish.mjs waitLines). It counts
// only while that wait is open, through atLastPlace.
export const isMove = (m) => Boolean(m.live && m.waitFor);
// The open wait line wait as it stands now, at the last place lines moved it to.
export function atLastPlace(wait, lines) {
  const move = lines.filter((m) => isMove(m) && String(m.ts) > String(wait.ts)).sort(byTime).pop();
  if (!move) return wait;
  const { refs: _, ...line } = wait;
  const { text, refs } = hubLine(wait.line, { place: { text: move.waitFor, refs: move.refs ?? [] }, retry: wait.retry });
  return { ...line, waitFor: move.waitFor, text, ...(refs.length ? { refs } : {}) };
}
// The newest open wait of lines, for a test turn, the land lock or an answer on a run past its limit: {words, at}, or
// null. One written before a wait kept what it waits on reads its thread words.
function openWait(lines) {
  const over = waitsOver(lines);
  const open = lines.filter((m) => m.kind === HUB && WAIT_LINES.includes(m.line) && !over.has(m.ts)).sort(byTime).pop();
  if (!open) return null;
  const wait = atLastPlace(open, lines);
  return { words: withRefs(wait.waitFor && WAITS[wait.line] ? WAITS[wait.line](wait.waitFor, wait.retry) : wait.text, wait.refs), at: wait.ts };
}
/** @param {any} words */
export const VERIFYING = (words) => saying(words, (step) => `Verifying · ${step}`);
// A test run's step: its name, then what its status line says after its stage ("Verifying: 40 tests run, 0 failing").
const testStep = (name, line) => saying(withRefs(line.text.replace(/^[^:]*: /, ''), line.refs), (detail) => `${name} · ${detail}`);
const fullTests = (land) => retestWords(land) ?? 'full tests';

// The step of land, a checking, verified or landing one, by lines, the task's thread lines, their live ones included.
// → {words (a Said), at: since when, or null for since the land's own move}
/** @param {import('./stored.d.ts').Land} land @param {any[]} lines @returns {{words: any, at: string | null}} */
export function verifyStep(land, lines) {
  if (land.state === 'verified') return { words: 'waiting to test', at: null };
  const checking = land.state === 'checking';
  const own = lines.filter((m) => String(m.ts) >= String(land.since));
  const wait = openWait(own);
  if (wait) return wait;
  const name = checking ? 'quick check' : fullTests(land);
  const line = own.filter((m) => m.kind === 'status' && m.phase === (checking ? 'checking' : 'landing') && !isMove(m) && (m.test || m.live)).sort(byTime).pop();
  if (!line) return { words: name, at: null };
  if (line.test === 'end') return { words: checking || line.failed ? name : 'merging', at: line.ts };
  return { words: testStep(name, line), at: null };
}

// lines are the card's thread lines, line the run's newest status line, and land the card's stored land. An open wait
// over every status line, aged from when it began; else, when the newest status line is the land's test run
// (run-lines.mjs testReport), the full tests while they run, and red Not merged once they failed.
// → {word, the glance's word; words, the live line's (shared/refs.mjs Said); at; failed}, or null
export function landingOf(lines, line, land) {
  const wait = openWait(lines);
  if (wait) return { word: 'Verifying', words: VERIFYING(wait.words), at: wait.at };
  if (line?.phase !== 'landing' || !line.test) return null;
  if (line.test !== 'end') return { word: 'Verifying', words: VERIFYING(testStep(fullTests(land), line)), at: line.ts };
  if (!(line.failed > 0)) return null;
  return { word: 'Not merged', words: `Not merged: ${line.failed} test${line.failed === 1 ? '' : 's'} failed`, at: line.ts, failed: true };
}
