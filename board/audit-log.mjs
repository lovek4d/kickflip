// `audit [<file/id>] [--settings]`, the board's audit read back.
import { auditLines, boardAudit, readAudit, settingLines } from '../shared/audit.mjs';
import { readSettingLines } from '../shared/setting-audit.mjs';
import { actorWord } from './actor.mjs';
import { parseKey, readRecords } from './cards.mjs';
import { fail } from './checks.mjs';

// The board's audit log of its board-wide calls (shared/audit.mjs), or, given a card, the records of the calls that named
// it, from its thread (cards.mjs appendRecord), each naming who acted; with settings, every change of the board's
// settings, however old. → {lines}
export async function auditLog(site, key, { settings = false } = {}) {
  if (!site) fail('audit reads a board: pass --site <route>');
  if (settings) {
    if (key !== undefined) fail("a setting is the board's, not a task's: pass --settings without a task");
    return { lines: settingLines(readSettingLines(boardAudit(site))) };
  }
  if (key === undefined) return { lines: auditLines(readAudit(boardAudit(site))) };
  parseKey(key);
  const records = await readRecords(site, key);
  if (!records.length) return { lines: [`No calls recorded on ${key}.`] };
  return { lines: auditLines(records.map((m) => ({ at: m.ts, call: m.call, by: actorWord(m.actor, key), result: m.result, reason: m.reason, inputs: m.inputs }))) };
}
