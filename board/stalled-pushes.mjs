// docs/adr/2026-12-05-0250-a-stalled-card-and-an-idle-board-push-and-needs-you-pushes-go.md
// docs/adr/2026-12-07-2204-a-wait-is-timed-from-when-the-orchestrator-owes-it.md
// docs/adr/2026-12-12-2318-every-wait-on-the-orchestrator-pushes-the-owner-once-stalled.md
import path from 'node:path';
import { owedSince, stalledStep } from './domain.mjs';
import { readJSON, writeJSON } from './files.mjs';
import { deafPushed } from '../hub/boards.mjs';
import { withdraw } from '../hub/push.mjs';
import { readPushMinutes } from '../shared/hub-settings.mjs';

// One check at now (a Date) of the orchestrator's waits, every kind, with data/stalled-pushes.json {<key>: owed} under
// the board's data dir the waits stalled at the last check (domain.mjs stalledStep). A card, or a wait no card holds,
// turning stalled pushes "<ref> stalled for N minutes", N Hub settings' Push after N minutes, with its title, tagged
// stalled-<key>, --now, and not while the hub's not-listening push covers the board (hub/boards.mjs deafPushed). It
// opens the wait's link (eventWaits), else its card among items, the built board's, else the board. One no longer
// stalled drops its queued push, or closes the one sent (hub/push.mjs withdraw). send is the server's sendOwnPush.
export async function pushStalled(waits, { data, home, route, now, items, send }) {
  const file = path.join(data, 'stalled-pushes.json');
  const previous = await readJSON(file, null);
  const minutes = readPushMinutes(home);
  const step = stalledStep(previous, waits, now, { minutes, covered: deafPushed(route) });
  for (const w of step.push) {
    const hash = w.link ?? (items.some((i) => i.key === w.key) ? `#selectedCard=${encodeURIComponent(w.key)}` : '');
    await send({ kind: 'reminder', title: `${w.ref} stalled for ${minutes} minutes`, body: w.title, url: `/${route}/${hash}`, tag: `stalled-${w.key}`, now: true },
      { key: w.key, reason: `Its ${w.kind} wait has waited on the orchestrator ${minutes} minutes.`, inputs: { kind: w.kind, since: w.since, owed: owedSince(w), minutes } });
  }
  if (step.close.length) await withdraw(step.close.map((key) => `stalled-${key}`), route);
  if (JSON.stringify(step.state) !== JSON.stringify(previous)) await writeJSON(file, step.state, { told: false });
}
