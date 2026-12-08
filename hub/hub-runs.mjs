// docs/adr/2026-12-08-0230-hub-restarts-and-updates-are-written-to-the-hubs-audit.md
// The hub's own runs in its audit (shared/audit.mjs hubAudit): a hub-stop line as it stops, with why, a hub-start line as
// it starts, saying how the run before ended, and a hub-update line for each kickflip update, with its versions and
// outcome. kickflip restart and kickflip update reach the hub as a bare SIGTERM through its service, so they leave their
// why in run/hub-stop-why first (askStop), which the hub's SIGTERM reads (askedStop).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { audit, hubAudit, readAudit } from '../shared/audit.mjs';

const askFile = (home) => path.join(home, '.claude', 'kickflip', 'run', 'hub-stop-why');

// kickflip's why for the SIGTERM it is about to send the hub.
export function askStop(why, { home = os.homedir() } = {}) {
  fs.mkdirSync(path.dirname(askFile(home)), { recursive: true });
  fs.writeFileSync(askFile(home), why);
}

// The why a signal that failed to reach the hub left, gone so the hub's next stop doesn't read it.
export const dropStopAsk = ({ home = os.homedir() } = {}) => fs.rmSync(askFile(home), { force: true });

// The why kickflip left for this SIGTERM, read once, or null when nobody did.
export function askedStop({ home = os.homedir() } = {}) {
  let why;
  try { why = fs.readFileSync(askFile(home), 'utf8'); } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
  dropStopAsk({ home });
  return why;
}

export function auditStop(why, { home = os.homedir(), now = new Date(), pid = process.pid, version }) {
  audit(hubAudit(home), { call: 'hub-stop', result: 'stopping', reason: why, inputs: { pid, version } }, { now });
}

// An uncaught exception or rejection: a stop whose why is the error's first line.
export function crashed(error, options) {
  auditStop(`crashed: ${String(error instanceof Error ? `${error.name}: ${error.message}` : error).split('\n')[0]}`, options);
}

// The start's line names how the run before ended: its stop's why, or none, when it crashed past the handler or was
// killed. A why kickflip left for a hub that wasn't running goes.
export function auditStart({ home = os.homedir(), now = new Date(), pid = process.pid, version, commit }) {
  dropStopAsk({ home });
  const file = hubAudit(home);
  const last = readAudit(file, { now }).findLast((e) => e.call === 'hub-start' || e.call === 'hub-stop');
  const reason = !last ? 'No run before it in the audit.'
    : last.call === 'hub-stop' ? `The run before stopped: ${last.reason}` : 'The run before ended without a stop: crashed or killed.';
  audit(file, { call: 'hub-start', result: 'started', reason, inputs: { pid, version, commit, ...(last ? { before: last.inputs.pid } : {}) } }, { now });
}

// outcome: installed, failed, left the old version, killed after 10 minutes. to is null when the update failed before
// it knew the version npm had; log the pull's own log file, null for a hand-run update, which prints to its terminal.
export function auditUpdate({ from, to, outcome, error, log = null }, { home = os.homedir(), now = new Date() } = {}) {
  audit(hubAudit(home), { call: 'hub-update', result: outcome, reason: `From ${from} to ${to ?? 'npm latest'}.${error ? ` ${error}` : ''}`, inputs: { from, to, log } }, { now });
}
