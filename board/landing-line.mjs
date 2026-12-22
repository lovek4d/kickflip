// docs/adr/2026-11-19-0559-a-landing-cards-live-line-says-what-its-land-waits-on.md
// What a running build's land is doing, as its card's live line reads it (domain.mjs builderOf).
import { HUB, WAIT_LINES, waitsOver } from './hub-lines.mjs';
import { retestWords } from './land-state.mjs';

const LAND_WAITS = {
  'test-waiting': (m) => (m.retry ? ['Retrying', `Retrying: waiting to test · ${m.waitFor} is testing first`] : ['Waiting to test', `Waiting to test · ${m.waitFor} is testing first`]),
  'land-waiting': (m) => ['Waiting to land', `Waiting to land · ${m.waitFor} lands first`],
  'tests-past-limit': (m) => ['Testing', m.text],
};
// lines are the card's thread lines, line the run's newest status line, and land the card's stored land. An open wait for
// a test slot or the land lock (hub-lines.mjs waitsOf), the newest, over every status line, aged from when it began; else,
// when the newest status line is the land's test run (runs.mjs testReport), Testing while it runs, naming its try and
// why from the second on (land-state.mjs retestWords), and red Land failed once it failed.
// → {word, the glance's word; words, the live line's; at; failed}, or null
export function landingOf(lines, line, land) {
  const over = waitsOver(lines);
  const wait = lines.filter((m) => m.kind === HUB && WAIT_LINES.includes(m.line) && !over.has(m.ts)).sort((a, b) => String(a.ts).localeCompare(String(b.ts))).pop();
  if (wait) {
    const [word, words] = LAND_WAITS[wait.line](wait);
    // A wait line written before it kept the card it waits on reads its thread words.
    return { word, words: wait.waitFor ? words : wait.text, at: wait.ts };
  }
  if (line?.phase !== 'landing' || !line.test) return null;
  if (line.test !== 'end') return { word: 'Testing', words: line.text.replace(/^[^:]*: /, `${retestWords(land) ?? 'Testing'} · `), at: line.ts };
  if (!(line.failed > 0)) return null;
  return { word: 'Land failed', words: `Land failed: ${line.failed} test${line.failed === 1 ? '' : 's'}`, at: line.ts, failed: true };
}
