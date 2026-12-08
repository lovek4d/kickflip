import os from 'node:os';
import path from 'node:path';
import { RETENTION, appendDayLine, readDayLines } from './retention.mjs';

// docs/adr/2026-11-05-0913-the-hub-and-each-board-keep-an-audit-log-of-the-calls-their-code-makes.md
// One JSON line for each call the code makes on its own, {at, call, key?, result, reason, inputs}: a board's beside
// <site>/data/audit.jsonl, the hub's own beside ~/.claude/kickflip/audit.jsonl, one file per local day
// (shared/retention.mjs), kept RETENTION.audit days. inputs is what the call read to decide.
// A call the code retries on every check until something changes, such as a merge GitHub refuses, passes once: true,
// so it is logged when its outcome changes, not on each try.
export const AUDIT_DAYS = RETENTION.audit;
const DAY = 86400_000;
export const boardAudit = (site) => path.join(site, 'data', 'audit.jsonl');
export const hubAudit = (home = os.homedir()) => path.join(home, '.claude', 'kickflip', 'audit.jsonl');

export function audit(file, { call, key, result, reason, inputs }, { now = new Date(), once = false } = {}) {
  if (once) {
    const last = readAudit(file, { key, now }).findLast((e) => e.call === call);
    if (last?.result === result && last.reason === reason) return;
  }
  appendDayLine(file, { at: now.toISOString(), call, ...(key ? { key } : {}), result, reason, inputs }, { now });
}

// The log's entries from the last AUDIT_DAYS days, oldest first, only key's when given. A line a crash cut short is skipped.
export function readAudit(file, { key, now = new Date() } = {}) {
  const cutoff = now.getTime() - AUDIT_DAYS * DAY;
  return readDayLines(file, { days: AUDIT_DAYS, now }).filter((e) => Date.parse(e.at) >= cutoff && (!key || e.key === key));
}

// `board.mjs audit` and `kickflip audit`: each entry as "<at> <call> [<key>]: <result>. <reason>", then its inputs.
export function auditLines(entries) {
  if (!entries.length) return [`No calls in the last ${AUDIT_DAYS} days.`];
  return entries.flatMap((e) => [`${e.at} ${[e.call, e.key].filter(Boolean).join(' ')}: ${e.result}. ${e.reason}`, `  inputs: ${JSON.stringify(e.inputs ?? {})}`]);
}
