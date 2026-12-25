// docs/adr/2026-11-19-0559-a-landing-cards-live-line-says-what-its-land-waits-on.md
// What a running build's land is doing, as its card's live line reads it (domain.mjs builderOf).
import { HUB, WAIT_LINES, hubLine } from './hub-lines.mjs';
import { retestWords } from './land-state.mjs';
import { pidAlive } from '../shared/process-tree.mjs';
import { withRefs } from '../shared/refs.mjs';

const LAND_WAITS = {
  'test-waiting': (m) => (m.retry ? ['Retrying', `Retrying: waiting to test · ${m.waitFor}`] : ['Waiting to test', `Waiting to test · ${m.waitFor}`]),
  'land-waiting': (m) => ['Waiting to land', `Waiting to land · ${m.waitFor} lands first`],
  'tests-past-limit': (m) => ['Testing', m.text],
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
// lines are the card's thread lines, line the run's newest status line, and land the card's stored land. An open wait for
// a test slot or the land lock (hub-lines.mjs waitsOf), the newest, over every status line, aged from when it began; else,
// when the newest status line is the land's test run (run-lines.mjs testReport), Testing while it runs, naming its try and
// why from the second on (land-state.mjs retestWords), and red Land failed once it failed.
// → {word, the glance's word; words, the live line's (shared/refs.mjs Said); at; failed}, or null
export function landingOf(lines, line, land) {
  const over = waitsOver(lines);
  const open = lines.filter((m) => m.kind === HUB && WAIT_LINES.includes(m.line) && !over.has(m.ts)).sort(byTime).pop();
  if (open) {
    const wait = atLastPlace(open, lines);
    const [word, words] = LAND_WAITS[wait.line](wait);
    // A wait line written before it kept the card it waits on reads its thread words.
    return { word, words: withRefs(wait.waitFor ? words : wait.text, wait.refs), at: wait.ts };
  }
  if (line?.phase !== 'landing' || !line.test) return null;
  if (line.test !== 'end') return { word: 'Testing', words: line.text.replace(/^[^:]*: /, `${retestWords(land) ?? 'Testing'} · `), at: line.ts };
  if (!(line.failed > 0)) return null;
  return { word: 'Land failed', words: `Land failed: ${line.failed} test${line.failed === 1 ? '' : 's'}`, at: line.ts, failed: true };
}
