// The hub's two checks of the one gate (../shared/usage-gate.mjs), which its tick runs: the usage pause and the machine.
// When either turns the gate every board is told, so held work starts or stops, and reads so, at that moment
// (docs/adr/2026-12-25-1130-every-change-the-sidebar-draws-is-sent-as-it-is-made.md).
import { readUsageGate } from '../shared/usage-gate.mjs';
import { checkMachine } from '../shared/machine-gate.mjs';
import { tellBoard } from '../board/files.mjs';
import { sendToBoards } from './boards.mjs';
import { usagePauseChecks } from './usage.mjs';

// What of a gate holds or frees work, the usage limit that pauses the orchestrator and a Claude not signed in yet
// included. Its figures move at every reading and turn nothing.
const holdOf = (gate) => JSON.stringify([gate.state, gate.manual, gate.near && gate.near.going, gate.codex.past, gate.machine.state, Boolean(gate.limit_resets_at), Boolean(gate.neverSignedIn)]);

// boards() → the hub's boards; readMachine() → a machine-gate.mjs reading.
// → {usage(), host(reading)}, each a check that rejects when it fails; reading is readMachine()'s answer, asked for by
// default.
export function gateChecks({ boards, readMachine, log, readGate = () => readUsageGate(), check = checkMachine, tell = tellBoard }) {
  let held = holdOf(readGate());
  const turned = () => {
    const now = holdOf(readGate());
    if (now === held) return;
    held = now;
    for (const board of boards()) tell(board.dir);
  };
  const pauses = usagePauseChecks({ readGate, resume: async (window) => {
    const out = await sendToBoards(boards(), 'usage-resumed', { window });
    for (const failed of out.failed) log(failed);
  } });
  // One machine check at a time: while memory holds the host busy a check reads the memory holder, which takes seconds.
  let checking = null;
  return {
    usage: () => pauses().then(turned),
    host: (reading = readMachine()) => (checking ||= (async () => { await check({ reading: await reading }); turned(); })().finally(() => { checking = null; })),
  };
}
