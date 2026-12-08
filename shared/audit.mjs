import os from 'node:os';
import path from 'node:path';
import { RETENTION, appendDayLine, readDayLines } from './retention.mjs';

// docs/adr/2026-11-05-0913-the-hub-and-each-board-keep-an-audit-log-of-the-calls-their-code-makes.md
// One JSON line for each board- or hub-wide call the code makes on its own, {at, call, result, reason, inputs}: a
// board's beside <site>/data/audit.jsonl, the hub's own beside ~/.claude/kickflip/audit.jsonl, one file per local day
// (shared/retention.mjs), kept RETENTION.audit days. inputs is what the call read to decide.
// docs/adr/2026-12-07-1758-a-call-that-names-a-task-is-a-record-on-its-thread.md: a call that names a task is a record
// on the task's thread (board/cards.mjs appendRecord), never a line here.
// A call the code retries on every check until something changes passes once: true, so it is logged when its outcome
// changes, not on each try.
export const AUDIT_DAYS = RETENTION.audit;
const DAY = 86400_000;
export const boardAudit = (site) => path.join(site, 'data', 'audit.jsonl');
export const hubAudit = (home = os.homedir()) => path.join(home, '.claude', 'kickflip', 'audit.jsonl');

export function audit(file, { call, key, result, reason, inputs }, { now = new Date(), once = false } = {}) {
  if (key) throw new Error(`the ${call} call names task ${key}: a task's calls are records on its thread (board/cards.mjs appendRecord)`);
  if (once) {
    const last = readAudit(file, { now }).findLast((e) => e.call === call);
    if (last?.result === result && last.reason === reason) return;
  }
  appendDayLine(file, { at: now.toISOString(), call, result, reason, inputs }, { now });
}

// The log's entries from the last AUDIT_DAYS days, oldest first. A line a crash cut short is skipped.
export function readAudit(file, { now = new Date() } = {}) {
  const cutoff = now.getTime() - AUDIT_DAYS * DAY;
  return readDayLines(file, { days: AUDIT_DAYS, now }).filter((e) => Date.parse(e.at) >= cutoff);
}

// `board.mjs audit` and `kickflip audit`: each entry as "<at> <call> [<key>] [by <by>]: <result>. <reason>", then its
// inputs. key is on a line the log kept from before tasks' calls moved to their threads; by is a task record's actor
// (board/runs.mjs auditLog).
export function auditLines(entries) {
  if (!entries.length) return [`No calls in the last ${AUDIT_DAYS} days.`];
  return entries.flatMap((e) => [`${e.at} ${[e.call, e.key, e.by && `by ${e.by}`].filter(Boolean).join(' ')}: ${e.result}. ${e.reason}`, `  inputs: ${JSON.stringify(e.inputs ?? {})}`]);
}
