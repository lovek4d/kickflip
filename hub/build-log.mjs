// What a board's build script printed, read for the try manager (try.mjs). A build script runs tools of the board's own
// choosing, codesign and dev servers among them, which say these two things only in words, so matching them here is an
// exception to the rule that no logic reads printed text
// (docs/adr/2026-12-21-0140-a-commands-result-is-read-from-its-exit-code-and-json.md).
import fs from 'node:fs';
import { createInterface } from 'node:readline';

// codesign's error, or a tool's own words, when the host's login keychain is locked.
const KEYCHAIN = /errSecInternalComponent|keychain[^\n]*\blocked\b|\blocked\b[^\n]*keychain/i;
const keychainLocked = (line) => KEYCHAIN.test(line);

// How many of a failed build's last log lines its thread line folds.
const TAIL = 20;
// Why the build that logged to logFile failed: a locked keychain, the hub's own error, the signal that stopped it, else
// only its script's exit code.
// → {reason: the hub's words for it; logged: whether the log ends with them; why: what its thread line says, undefined
// where only the script's exit says it failed; whole: the log's last lines, over the hub's error where they lack it}
/** @param {string} logFile @param {{code: number | null, signal?: string | null, error?: Error & {whole?: string} | null}} end */
export async function buildFailure(logFile, { code, signal, error }) {
  let tail = [];
  let keychain = false;
  try {
    for await (const line of createInterface({ input: fs.createReadStream(logFile), crlfDelay: Infinity })) {
      keychain ||= keychainLocked(line);
      if (line.trim()) tail = [...tail.slice(1 - TAIL), line];
    }
  } catch (e) { tail = [`could not read the build log: ${e.message}`]; }
  const known = keychain ? 'Unlock the login keychain on the host.' : error?.message || (signal ? `The build script was stopped by ${signal}.` : undefined);
  const reason = known ?? `The build script exited with code ${code}.`;
  const log = tail.join('\n');
  const said = error && (error.whole ?? error.message).trim();
  return { reason, logged: tail.at(-1) === reason, why: known, whole: said && !log.includes(said) ? `${log}\n${said}` : log };
}

// Whether the log in logFile names old's worktree, as a dev server does when it refuses to run beside the one serving
// there (next dev prints the other server's Dir). A serve that exits for its own reasons names none, so old serves on.
export const refusedByOld = (old, logFile) => Boolean(old) && fs.readFileSync(logFile, 'utf8').includes(old.worktree);
