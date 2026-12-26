import { BoardError } from './checks.mjs';
import { appendStatus, recordOwnerTap } from './cards.mjs';
import { stopAgents } from './headless.mjs';
import { openRuns } from './runs.mjs';
import { isFailedRead, sureRead } from '../shared/sure-read.mjs';

// docs/adr/2026-11-17-2330-a-pure-tap-plan-decides-what-an-owner-tap-does.md
// The tap written to the board's card item file (here: the board's folder); with stops, the agents the write closed are
// stopped, read before it closes them (a held build runs on to its stopping point, its record left open). One that
// couldn't be written, or had nothing to write, refuses with why, naming the card by its current ref.
// → {stopping: a promise of the stop's end, when it stops any}
/** @returns {Promise<{stopping?: Promise<void>}>} */
export async function recordTap(here, key, ref, kind, body, { nothing, stops }) {
  const refuse = (status, words) => { throw Object.assign(new BoardError(words), { status }); };
  let agents = [], written;
  try {
    if (stops) agents = await openRuns(here, key);
    written = await sureRead('nothing was written', () => recordOwnerTap(here, kind, body));
  } catch (e) { refuse(e instanceof BoardError && !isFailedRead(e) ? 400 : 500, `Couldn’t write ${ref} to its item file: ${e.message}`); }
  if (!written) refuse(400, nothing);
  if (!agents.length) return {};
  const open = await openRuns(here, key);
  agents = agents.filter((a) => !open.some((o) => o.pid === a.pid));
  if (!agents.length) return {};
  const stopping = stopAgents(here, agents);
  await appendStatus(here, key, 'builder-stopped');
  return { stopping };
}
